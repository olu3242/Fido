// B02/B04 routes: inquiry intake and matter lifecycle commands (POST → command → redirect).
import * as WT from '../workflow/templates.ts';
import * as A from '../admin/firm.ts';
import { taskControls } from '../workflow/command_tasks.ts';
import * as Practice from '../practice/data.ts';
import type { Q } from '../db/client.ts';
import * as R from '../workspaces/read.ts';
import * as VIEWS from './views.ts';
import * as W from '../workflow/commands.ts';
import * as VW from './views_workflow.ts';
import * as T from '../trust/ledger.ts';
import * as TF from '../trust/feeds.ts';
import { trustView, reconView, matterLedgerView } from './views_trust.ts';
import * as M from '../migrate/service.ts';
import { migrateView } from './views_migrate.ts';
import { demoOpen, send } from './server.ts';
import * as O from '../workflow/ops.ts';
import type { OpsCtx } from './views_ops.ts';
import { deadlineConfirmers, eligibleReviewers } from '../domain/policy.ts';
import type { Html } from './html.ts';
import * as B from '../billing/billing.ts';
import { billingView, mockCheckout } from './views_billing.ts';
import { mockPayments, paymentProvider, signWebhook } from '../billing/provider.ts';
import { deliver } from '../platform/email.ts';
import * as P from '../portal/portal.ts';
import * as VP from './views_portal.ts';
import * as AR from '../agents/runtime.ts';
import { agentsView } from './views_agents.ts';
import { taskOverview, canUse as canUseOverview } from '../workspaces/tasks.ts';
import { canUseCommand, commandWork } from '../workspaces/command.ts';
import { commandActivity } from '../workspaces/command_activity.ts';
import { commandOptions, performCommand } from './command_actions.ts';
import { coordinator, type Coordinator } from '../agents/coordinator.ts';
import { commandView, commandError } from './views_command.ts';
import { taskOverviewView } from './views_tasks.ts';

type Back = (to: string, e?: unknown, ok?: string) => void;
type View = (title: string, body: Html, active?: string, status?: number) => void;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** "1,234.56" → 123456 cents; anything else is refused, never rounded. */
export function dollars(s: string | null): number {
  const t = (s ?? '').replace(/,/g, '').trim();
  if (!/^\d{1,9}(\.\d{2})?$/.test(t)) throw Object.assign(new Error('Enter an amount like 1,000.00'), { status: 400 });
  const [d, c = '00'] = t.split('.');
  return Number(d) * 100 + Number(c);
}
/** Like dollars(), but a statement balance may be negative ("-12.00"); still exact cents or refused. */
function signedDollars(s: string | null): number { const t = (s ?? '').trim(); return t.startsWith('-') ? -dollars(t.slice(1)) : dollars(t); }
const list = (s: string | null) => (s ?? '').split(/[,\n]/).map(x => x.trim()).filter(Boolean);

/** Data for the matter's command panel (RLS-scoped; the commands re-check everything). */
export async function workflowContext(q: Q, actor: R.Actor, matterId: string, ws: any): Promise<VW.WorkflowCtx> {
  const m = ws.matter;
  const lawyers = await q.query(`select p.id, p.display_name name from persons p join role_grants r on r.person_id = p.id and r.role = 'lawyer' and r.revoked_at is null
    join memberships ms on ms.person_id = p.id and ms.status = 'active' order by p.display_name`);
  const members = await q.query(`select p.id, p.display_name name from persons p join memberships ms on ms.person_id = p.id and ms.status = 'active' where ms.firm_id = app_firm() order by p.display_name`);
  const [check] = await q.query(`select * from conflict_checks where matter_id = $1 order by created_at desc limit 1`, [matterId]);
  const [agreement] = await q.query(`select id, current_revision from documents where matter_id = $1 and kind = 'engagement_agreement'`, [matterId]);
  const envelopes = await q.query(`select id, revision, signers, status, mode from signing_envelopes where matter_id = $1 order by created_at`, [matterId]);
  const action = ws.actions.filter((a: any) => a.kind === 'open_matter' && ['proposed', 'approved'].includes(a.status)).at(-1) ?? null;
  const asg = await q.query(`select person_id, kind, ended_at from matter_assignments where matter_id = $1`, [matterId]);
  const roles = new Map<string, any[]>();
  for (const r of await q.query(`select person_id, role from role_grants where revoked_at is null`)) roles.set(r.person_id, [...(roles.get(r.person_id) ?? []), r.role]);
  const eligible = action ? eligibleReviewers(action, asg as any, roles).includes(actor.id) : false;
  const deadlineEligible = deadlineConfirmers(asg as any, roles).includes(actor.id);
  const responsible = asg.find((a: any) => a.kind === 'responsible' && !a.ended_at)?.person_id ?? null;
  const blockers = m.stage === 'closing' ? await W.closeoutBlockers(q, matterId) : [];
  const wf = await WT.templateOfMatter(q, matterId);
  const canHandoff = (actor.roles.includes('lawyer') && responsible === actor.id) || actor.roles.includes('manager');
  const preparation = wf && ['active','closing'].includes(m.stage) ? {
    staff: await A.preparationStaffingOptions(q,actor,matterId),
    handoffs: canHandoff ? (await taskControls(q,actor,ws.tasks.filter((t:any)=>t.status==='open').map((t:any)=>t.id)))
      .filter(t=>t.paralegalPreparation).map(t=>({...t,title:ws.tasks.find((item:any)=>item.id===t.id)?.title ?? 'Preparation task'})) : [],
  } : undefined;
  return { preparation, workflow: wf ? { key: wf.key, version: wf.version, exceptions: wf.definition.exceptions ?? [] } : null, matterId, stage: m.stage, roles: actor.roles, me: actor.id, lawyers: lawyers as any, members: members as any, parties: m.parties, adverse: m.adverse_parties,
    check: check ?? null, agreement: agreement ?? null, envelopes, action, eligible, deadlineEligible, tasks: ws.tasks, deadlines: ws.deadlines, blockers, environment: ws.summary.environment ?? m.environment, responsible };
}

export async function opsContext(q: Q, matterId: string): Promise<OpsCtx> {
  const [m] = await q.query(`select stage, retention_until::text retention_until from matters where id = $1`, [matterId]);
  return { matterId, stage: m.stage, retentionUntil: m.retention_until,
    documents: await q.query(`select id, title, kind, current_revision, purged_at from documents where matter_id = $1 order by title`, [matterId]),
    tasks: await q.query(`select id, title, status from tasks where matter_id = $1 order by created_at`, [matterId]),
    notes: await q.query(`select n.body, n.created_at, p.display_name author from matter_notes n join persons p on p.id = n.created_by where n.matter_id = $1 order by n.created_at desc`, [matterId]),
    hold: (await q.query(`select reason, placed_at from legal_holds where matter_id = $1 and released_at is null`, [matterId]))[0] ?? null,
    templates: await q.query(`select key, title, version from document_templates where status = 'active' order by title`) };
}

export const extraRoutes = {
  async get(c: any, auth: any, view: View): Promise<boolean> {
    const path: string = c.url.pathname;
    if (path === '/app/command') {
      const { session, actor, csrf } = auth;
      if (!canUseCommand(actor)) {
        view('Not available', VIEWS.forbiddenView('Active staff access is required.'), undefined, 403);
        return true;
      }
      const params: URLSearchParams = c.url.searchParams;
      try {
        const data = await R.inSession(c.db, session, async q => {
          const current = await R.loadActor(q, actor.id);
          if (!current || current.firmId !== actor.firmId) throw new R.Forbidden('Active staff access is required.');
          const work = await commandWork(q, current, Number(params.get('days')));
          const options = await commandOptions(q, current, work.priorities);
          const feed = await commandActivity(q, current);
          const analytics = canUseOverview(current) ? await taskOverview(q, current) : null;
          return { work, options, feed, analytics };
        });
        // A coordinator failure must leave manual work available, even after a SQL error.
        const ai = await R.inSession(c.db, session, q => coordinator(q, actor))
          .catch((): Coordinator => ({ mode: 'unavailable', recommendations: [] }));
        view('Command Center', commandView({ ...data, ai, csrf, params }), 'command');
      } catch (e) {
        if (e instanceof R.Forbidden) view('Not available', VIEWS.forbiddenView('Active staff access is required.'), undefined, 403);
        else {
          console.error('Command Center read failed', (e as Error).name);
          view('Command Center', commandError(), 'command', 503);
        }
      }
      return true;
    }
    if (path === '/app/notifications') {
      const items = await R.inSession(c.db, auth.session, q => R.inbox(q, auth.actor));
      view('Notifications', VIEWS.inboxView(items, auth.csrf, c.url.searchParams.get('ok') ?? undefined), 'notifications');
      return true;
    }
    if (path === '/app/portal') {
      try { view('Client portal', VP.firmPortalView({ ...(await R.inSession(c.db, auth.session, q => P.firmPortal(q, auth.actor))), demo: demoOpen(auth) }, auth.csrf, c.url.searchParams.get('ok'), c.url.searchParams.get('err')), 'portal'); }
      catch (e) { if ((e as any).status !== 403) throw e; view('Not available', html`<header class="ph"><h1>Not available</h1><p>Client portal access is managed by the matter team.</p></header>`, undefined, 403); }
      return true;
    }
    if (path === '/app/trust') {
      try {
        const st = await R.inSession(c.db, auth.session, async q => ({ ...(await T.trustState(q, auth.actor)), feeds: await TF.feedState(q, auth.actor) }));
        view('Trust accounting', trustView(st, auth.actor, auth.csrf, c.url.searchParams.get('ok'), c.url.searchParams.get('err')), 'trust');
      } catch (e) { if ((e as any).status !== 403) throw e; view('Not available', html`<header class="ph"><h1>Not available</h1><p>Trust accounting is limited to the firm's trust approvers.</p></header>`, undefined, 403); }
      return true;
    }
    const tr = path.match(/^\/app\/trust\/(recon|matter)\/([0-9a-f-]{36})$/);
    if (tr && UUID.test(tr[2])) {
      const ok = c.url.searchParams.get('ok'), err = c.url.searchParams.get('err');
      try {
        if (tr[1] === 'recon') {
          const d = await R.inSession(c.db, auth.session, q => T.reconciliationDetail(q, auth.actor, tr[2]));
          view('Reconciliation', reconView(d, auth.csrf, ok, err), 'trust');
        } else {
          const d = await R.inSession(c.db, auth.session, q => T.matterLedger(q, auth.actor, tr[2]));
          view(`Trust ledger · ${d.matter.number}`, matterLedgerView(d, auth.csrf, ok, err), d.trustStaff ? 'trust' : undefined);
        }
      } catch (e) { if ((e as any).status !== 403) throw e; view('Not available', html`<header class="ph"><h1>Not available</h1><p>This trust record is not available to you.</p></header>`, undefined, 403); }
      return true;
    }
    if (path === '/app/billing' || path === '/app/billing/mock-checkout') {
      if (!auth.actor.roles.some((r: string) => ['owner', 'finance', 'lawyer', 'paralegal', 'manager'].includes(r))) { view('Not available', html`<header class="ph"><h1>Not available</h1><p>Billing is for lawyers, paralegals, finance and owners.</p></header>`, undefined, 403); return true; }
      if (path === '/app/billing') {
        const st = await R.inSession(c.db, auth.session, q => B.billingState(q, auth.actor));
        view('Billing', billingView(st, auth.actor, auth.csrf, c.url.searchParams.get('ok'), c.url.searchParams.get('err')), 'billing');
      } else {
        const i = await R.inSession(c.db, auth.session, q => B.intentByRef(q, c.url.searchParams.get('ref') ?? ''));
        view('Simulated checkout', mockCheckout(i, auth.csrf), 'billing');
      }
      return true;
    }
    if (path === '/app/agents') {
      const st = await R.inSession(c.db, auth.session, async q => ({ queue: await AR.reviewQueue(q, auth.actor), o: await AR.overview(q), paused: !!(await q.query(`select agents_paused_at from firms where id = app_firm()`))[0].agents_paused_at }));
      view('Agents', agentsView(st, auth.actor, auth.csrf, c.url.searchParams.get('ok'), c.url.searchParams.get('err')), 'agents');
      return true;
    }
    if (path === '/app/migrate') {
      if (!auth.actor.roles.some((r: string) => r === 'owner' || r === 'manager')) { view('Not available', html`<header class="ph"><h1>Not available</h1><p>Migration is for firm owners and practice managers.</p></header>`, undefined, 403); return true; }
      const st = await R.inSession(c.db, auth.session, async q => ({ ...await M.overview(q, auth.actor), practiceChoices: await Practice.catalog(q, auth.actor) }));
      view('Migration', migrateView(st, auth.actor, auth.csrf, c.url.searchParams.get('ok'), c.url.searchParams.get('err')), 'migrate');
      return true;
    }
    if (path === '/app/trust/export.csv') {
      const account = c.url.searchParams.get('account') ?? '';
      if (!UUID.test(account)) { send(c.res, 400, 'Bad request', 'text/plain; charset=utf-8'); return true; }
      try {
        const csv = await R.inSession(c.db, auth.session, q => T.exportLedgerCsv(q, auth.actor, account));
        send(c.res, 200, csv, 'text/csv; charset=utf-8', { 'content-disposition': 'attachment; filename="trust-ledger-synthetic.csv"' });
      } catch (e) { if ((e as any).status !== 403) throw e; send(c.res, 403, 'Not available', 'text/plain; charset=utf-8'); }
      return true;
    }
    if (path === '/app/tasks') {
      const sp = c.url.searchParams;
      try { const d = await R.inSession(c.db, auth.session, q => taskOverview(q, auth.actor, { scope: sp.get('scope') ?? undefined, bucket: sp.get('bucket') ?? undefined, assignee: sp.get('assignee') ?? undefined }));
        view('Task overview', taskOverviewView(d), 'tasks');
      } catch (e) { if ((e as any).status !== 403) throw e; view('Not available', html`<header class="ph"><h1>Not available</h1><p>The task overview is for owners, practice managers and lawyers.</p></header>`, undefined, 403); }
      return true;
    }
    if (path === '/app/workload') {
      try { const rows = await R.inSession(c.db, auth.session, q => O.workload(q, auth.actor));
        view('Workload', html`<header class="ph"><h1>Workload</h1><p class="hint">Open tasks per person on matters you can see.</p></header><section class="card"><table class="tbl"><thead><tr><th>Person</th><th class="num">Open tasks</th><th class="num">Overdue</th><th class="num">Responsible matters</th></tr></thead><tbody>${rows.map((r: any) => html`<tr><td>${r.name}</td><td class="num">${r.open_tasks}</td><td class="num">${r.overdue}</td><td class="num">${r.responsible_matters}</td></tr>`)}</tbody></table></section>`, 'workload');
      } catch (e) { if ((e as any).status !== 403) throw e; view('Not available', html`<header class="ph"><h1>Not available</h1></header>`, undefined, 403); }
      return true;
    }
    if (path === '/app/calendar.ics') {
      const ics = await R.inSession(c.db, auth.session, q => O.calendarIcs(q, auth.actor));
      send(c.res, 200, ics, 'text/calendar; charset=utf-8', { 'content-disposition': 'attachment; filename="fido-deadlines.ics"' });
      return true;
    }
    if (path === '/app/documents') {
      const term = c.url.searchParams.get('q') ?? '';
      const rows = await R.inSession(c.db, auth.session, q => O.searchDocuments(q, term));
      view('Documents', html`<header class="ph"><h1>Documents</h1></header><section class="card"><form method="get" action="/app/documents" class="row"><label>Search titles <input name="q" value="${term}" minlength="2"></label><button class="btn">Search</button></form>
        <ul class="plain">${rows.map((d: any) => html`<li><a href="/app/matters/${d.matter_id}">${d.number}</a> · ${d.title} <span class="hint">${d.kind} · r${d.current_revision}</span></li>`)}</ul></section>`, 'documents');
      return true;
    }
    if (path === '/app/intake/new') {
      if (!auth.actor.roles.some((r: string) => ['intake', 'manager', 'owner'].includes(r))) { view('Not available', html403(), undefined, 403); return true; }
      view('New inquiry', VW.inquiryForm(auth.csrf, c.url.searchParams.get('err')), 'intake-new');
      return true;
    }
    return false;
  },
  async post(c: any, auth: any, f: URLSearchParams, back: Back): Promise<boolean> {
    const path: string = c.url.pathname;
    const { session, actor } = auth;
    const idem = f.get('_idem');
    if (path === '/app/command/action') {
      try {
        const ok = await W.inCommand(c.db, session, q => performCommand(q, actor, f));
        back('/app/command', undefined, ok);
      } catch (e) { back('/app/command', e); }
      return true;
    }
    const run = async (to: string, ok: string, cmd: string, fn: (q: Q) => Promise<unknown>) => {
      try { await W.inCommand(c.db, session, q => W.once(q, idem ? `${cmd}:${idem}` : null, cmd, actor.id, () => fn(q))); back(to, undefined, ok); }
      catch (e) { back(to, e); }
      return true;
    };
    if (path === '/app/intake') {
      try {
        const r = await W.inCommand(c.db, session, q => W.createInquiry(q, c.blobs, actor, { requestKey: f.get('request_key') ?? '', clientName: f.get('client') ?? '',
          clientEmail: f.get('email'), parties: list(f.get('parties')), adverse: list(f.get('adverse')), notes: f.get('notes') ?? '', title: f.get('title') ?? '' }));
        back(`/app/matters/${r.matterId}`, undefined, r.duplicate ? 'This request was already recorded: same matter.' : 'Inquiry recorded.');
      } catch (e) { back('/app/intake/new', e); }
      return true;
    }
    if (path.startsWith('/app/migrate/')) {
      const to = '/app/migrate', pj = f.get('project') ?? '';
      const go = async (ok: string, cmd: string, fn: (q: Q) => Promise<unknown>) => {
        try { await W.inCommand(c.db, session, q => W.once(q, idem ? `${cmd}:${idem}` : null, cmd, actor.id, () => fn(q))); back(to, undefined, ok); }
        catch (e) { back(to, e); }
        return true;
      };
      switch (path) {
        case '/app/migrate/practice': return go('Practice selected. Run a new dry run and obtain independent approval.', 'migrate.practice', q => {
          let values: unknown;
          try { const raw = f.get('practice_values') ?? '{}'; if (raw.length > 64000) throw new Error(); values = JSON.parse(raw); }
          catch { throw Object.assign(new Error('Practice values must be a JSON object, up to 64 KB.'), { status: 400 }); }
          if (!values || typeof values !== 'object' || Array.isArray(values)) throw Object.assign(new Error('Practice values must be a JSON object.'), { status: 400 });
          return M.selectPractice(q, actor, pj, f.get('workflow_template_id') ?? '', f.get('template_hash') ?? '', values as Record<string, unknown>);
        });
        case '/app/migrate/create': return go('Project created.', 'migrate.create', q => M.createProject(q, actor, f.get('name') ?? '', f.get('source') ?? ''));
        case '/app/migrate/stage': return go('File staged. Run a dry run to see the plan.', 'migrate.stage', q => M.stage(q, actor, pj, f.get('entity') as any, f.get('csv') ?? ''));
        case '/app/migrate/quarantine-mode': return go('Quarantine mode changed. Run the dry run again.', 'migrate.quarantine_mode', q => M.setQuarantine(q, actor, pj, f.get('on') === '1'));
        case '/app/migrate/discard': return go('Row discarded.', 'migrate.discard', q => M.discardQuarantined(q, actor, f.get('row') ?? '', f.get('reason') ?? ''));
        case '/app/migrate/dry-run': return go('Dry run complete. No live records changed.', 'migrate.dry_run', q => M.dryRun(q, actor, pj));
        case '/app/migrate/approve': return go('Plan approved.', 'migrate.approve', q => M.approve(q, actor, pj, f.get('hash') ?? ''));
        case '/app/migrate/import': return go('Imported.', 'migrate.import', q => M.runImport(q, actor, pj));
        case '/app/migrate/reconcile': return go('Reconciliation recorded.', 'migrate.reconcile', q => M.reconcile(q, actor, pj));
        case '/app/migrate/rollback': return go('Rolled back.', 'migrate.rollback', q => M.rollback(q, actor, pj));
        case '/app/migrate/cutover': return go('Cut over. Rollback is closed.', 'migrate.cutover', q => M.cutover(q, actor, pj));
      }
      return false;
    }
    if (path.startsWith('/app/agents/')) {
      const to = '/app/agents';
      switch (path) {
        case '/app/agents/decide': {
          try {
            let m: any = null;
            await W.inCommand(c.db, session, q => W.once(q, idem ? `agents.decide:${idem}` : null, 'agents.decide', actor.id, async () => { const r = await AR.decide(q, actor, c.blobs, f.get('proposal') ?? '', f.get('decision') === 'reject' ? 'reject' : 'approve', f.get('hash') ?? '', f.get('note') ?? ''); m = r.message; return r.receipt; }));
            if (m) await deliver(c.db, m);
            back(to, undefined, f.get('decision') === 'reject' ? 'Rejected.' : 'Accepted and executed. The receipt is below.');
          } catch (e) { back(to, e); }
          return true;
        }
        case '/app/agents/pause': return run(to, f.get('paused') === '1' ? 'Agents paused.' : 'Agents resumed.', 'agents.pause', q => AR.setPaused(q, actor, f.get('paused') === '1'));
        case '/app/agents/revoke': return run(to, f.get('revoke') === '1' ? 'Agent revoked. Its queued work and open proposals were withdrawn.' : 'Agent restored.', 'agents.revoke', q => AR.revokeAgent(q, actor, f.get('agent') ?? '', f.get('revoke') === '1'));
        case '/app/agents/requeue': return run(to, 'Queued for retry.', 'agents.requeue', q => AR.requeue(q, actor, f.get('job') ?? ''));
      }
      return false;
    }
    if (path.startsWith('/app/billing/')) {
      const to = '/app/billing';
      const go = (ok: string, cmd: string, fn: (q: Q) => Promise<unknown>) => run(to, ok, cmd, fn);
      switch (path) {
        case '/app/billing/rate': return go('Rate added.', 'billing.rate', q => B.setRate(q, actor, { personId: f.get('person') || null, matterId: f.get('matter') || null, rateCents: dollars(f.get('rate')), effectiveFrom: f.get('from') ?? '' }));
        case '/app/billing/time': return go('Time recorded.', 'billing.time', q => B.recordTime(q, actor, f.get('matter') ?? '', { workDate: f.get('date') ?? '', minutes: Number(f.get('minutes')), description: f.get('description') ?? '', billable: f.get('nonbillable') !== '1' }));
        case '/app/billing/time/include-flat': return go('Time accounted for in the existing flat fee. No additional charge.', 'billing.time.include_flat', q => B.includeFlatFeeTime(q, actor, f.get('time') ?? '', f.get('invoice') ?? '', f.get('hash') ?? '', f.get('reason') ?? ''));
        case '/app/billing/expense': return go('Expense added.', 'billing.expense', q => B.addExpense(q, actor, f.get('matter') ?? '', { incurredOn: f.get('date') ?? '', amountCents: dollars(f.get('amount')), description: f.get('description') ?? '' }));
        case '/app/billing/draft': return go('Draft created. It needs approval of this exact version.', 'billing.draft', q => {const type=f.get('type');if(type&&!['workflow','flat','hourly'].includes(type))throw new W.Invalid('Choose a supported fee model.');return B.draftInvoice(q, actor, f.get('matter') ?? '', { type: type === 'flat' ? 'flat' : type === 'hourly' ? 'hourly' : undefined, flatCents: f.get('flat') ? dollars(f.get('flat')) : undefined, description: f.get('description') || undefined });});
        case '/app/billing/invoice/revise': return go('New version saved. Any approval was cleared.', 'billing.revise', q => B.reviseInvoice(q, actor, f.get('invoice') ?? '', dollars(f.get('flat'))));
        case '/app/billing/invoice/approve': return go('Invoice approved.', 'billing.approve', q => B.approveInvoice(q, actor, f.get('invoice') ?? '', f.get('hash') ?? ''));
        case '/app/billing/invoice/send': {
          try {
            const m = await W.inCommand(c.db, session, q => W.once(q, idem ? `billing.send:${idem}` : null, 'billing.send', actor.id, () => B.sendInvoice(q, actor, f.get('invoice') ?? '', f.get('due') ?? '')));
            const r = m ? await deliver(c.db, m) : 'none';
            back(to, undefined, r === 'sent' || r === 'duplicate' ? 'Invoice sent (mock email).' : r === 'none' ? 'Invoice marked sent. The client has no email on file.' : 'Invoice marked sent; email delivery failed and is recorded.');
          } catch (e) { back(to, e); }
          return true;
        }
        case '/app/billing/intent': {
          try {
            const i = await W.inCommand(c.db, session, q => B.createIntent(q, actor, f.get('invoice') ?? '', dollars(f.get('amount')), `ui:${idem ?? ''}`));
            c.res.writeHead(303, { location: i.checkoutUrl }); c.res.end();
          } catch (e) { back(to, e); }
          return true;
        }
        case '/app/billing/mock-checkout/complete': {
          // Simulates the provider: in mock mode only, it signs and delivers the webhook the provider would send.
          try {
            if (paymentProvider().mode !== 'mock') throw Object.assign(new Error('Mock checkout is available in mock mode only.'), { status: 409 });
            const i = await R.inSession(c.db, session, q => B.intentByRef(q, f.get('ref') ?? ''));
            if (!i) throw Object.assign(new Error('Unknown payment intent.'), { status: 404 });
            const body = JSON.stringify({ id: 'evt_mock_' + crypto.randomUUID(), type: f.get('outcome') === 'failed' ? 'payment.failed' : 'payment.succeeded',
              data: { intent_ref: i.provider_ref, payment_ref: 'mock_py_' + crypto.randomUUID().slice(0, 18), amount_cents: Number(i.amount_cents), currency: i.currency } });
            await B.handleWebhook(c.db, body, signWebhook(body), mockPayments);
            back(to, undefined, f.get('outcome') === 'failed' ? 'Simulated decline recorded.' : 'Mock provider reported a payment. Finance must verify it; it will be recorded as simulated.');
          } catch (e) { back(to, e); }
          return true;
        }
        case '/app/billing/payment/verify': return go('Payment checked against the invoice. Mock payments are recorded as simulated.', 'billing.verify', q => B.verifyPayment(q, actor, f.get('payment') ?? ''));
        case '/app/billing/credit': return go('Credit requested. Someone else approves it.', 'billing.credit', q => B.requestCredit(q, actor, f.get('invoice') ?? '', dollars(f.get('amount')), f.get('reason') ?? ''));
        case '/app/billing/credit/approve': return go('Credit approved.', 'billing.credit.approve', q => B.approveCredit(q, actor, f.get('credit') ?? ''));
        case '/app/billing/refund': return go('Refund requested. Someone else approves it.', 'billing.refund', q => B.requestRefund(q, actor, f.get('payment') ?? '', dollars(f.get('amount')), f.get('reason') ?? ''));
        case '/app/billing/refund/approve': return go('Refund submitted to the provider (mock). It completes when the provider confirms.', 'billing.refund.approve', q => B.approveRefund(q, actor, f.get('refund') ?? ''));
      }
      return false;
    }
    if (path === '/app/notifications/read') {
      return run('/app/notifications', 'Marked read.', 'notifications.read', q => R.markInboxRead(q, actor, f.get('id') || undefined));
    }
    if (path === '/app/portal/account') {
      const acct = f.get('account') ?? '';
      return f.get('action') === 'enable'
        ? run('/app/portal', 'Account re-enabled. Its grants apply again; the client signs in with a new link.', 'portal.enable', q => P.enableAccount(q, actor, acct))
        : run('/app/portal', 'Account disabled. Its sessions ended and every grant stops working.', 'portal.disable', q => P.disableAccount(q, actor, acct));
    }
    if (path.startsWith('/app/trust/')) {
      const to = '/app/trust';
      // `dest` picks where to land from the command's result (e.g. the new reconciliation); errors land on `errTo`.
      const tx = async (ok: string, cmd: string, fn: (q: Q) => Promise<unknown>, dest?: (r: any) => string, errTo = to) => {
        try { const r = await R.inSession(c.db, session, q => W.once(q, idem ? `${cmd}:${idem}` : null, cmd, actor.id, () => fn(q))); back(dest ? dest(r) : to, undefined, ok); }
        catch (e) { back(errTo, e); }
        return true;
      };
      const upload = () => { const file = ((c as any).files ?? []).find((x: any) => x.field === 'file' && x.bytes.length); return file ? file.bytes.toString('utf8') : (f.get('csv') ?? ''); };
      switch (path) {
        case '/app/trust/configure': return tx('Trust accounting configured on synthetic funds.', 'trust.configure', async q => {
          await T.configureTrust(q, actor, { jurisdiction: (f.get('jurisdiction') ?? '').trim().slice(0, 120) });
          return T.openBankAccount(q, actor, { name: (f.get('name') ?? '').trim().slice(0, 120), institutionRef: (f.get('ref') ?? '').trim().slice(0, 40), authority: 'native' });
        });
        case '/app/trust/propose': return tx('Proposed. It needs approval before posting where policy requires.', 'trust.propose', q => T.propose(q, { person: actor }, {
          bankAccountId: f.get('account') ?? '', kind: f.get('kind') as T.TxKind, matterId: f.get('matter') ?? '', amountCents: dollars(f.get('amount')),
          effectiveOn: f.get('effective_on') ?? '', memo: (f.get('memo') ?? '').trim().slice(0, 200), payee: f.get('payee')?.trim() || undefined,
          invoiceId: f.get('invoice') || undefined, reference: f.get('reference')?.trim() || undefined, clearsOn: f.get('clears_on') || undefined, idempotencyKey: `ui:${idem ?? ''}` }));
        case '/app/trust/opening': return tx('Opening balance proposed. A different trust approver approves it, then it posts.', 'trust.opening', q => T.propose(q, { person: actor }, {
          bankAccountId: f.get('account') ?? '', kind: 'opening_balance', matterId: f.get('matter') ?? '', amountCents: dollars(f.get('amount')),
          effectiveOn: f.get('effective_on') ?? '', memo: (f.get('memo') ?? '').trim().slice(0, 200) || 'Opening balance carried over from the previous system',
          reference: f.get('reference')?.trim().slice(0, 200) || undefined, idempotencyKey: `ui:${idem ?? ''}` }), () => `${to}#openings`, `${to}#openings`);
        case '/app/trust/opening/migration': return tx('Opening balances prefilled from the migration. Each one needs a different approver.', 'trust.opening.migration',
          q => T.proposeOpeningsFromMigration(q, actor, { projectId: f.get('project') ?? '', bankAccountId: f.get('account') ?? '' }), () => `${to}#openings`, `${to}#openings`);
        case '/app/trust/feed/connect': return tx('Bank feed connected in mock mode. Its lines are synthetic, not bank data.', 'trust.feed.connect', q => TF.connectFeed(q, actor, f.get('account') ?? ''), () => `${to}#feeds`, `${to}#feeds`);
        case '/app/trust/feed/sync': {
          const feed = f.get('feed') ?? '';
          // A failed run is recorded (and shown on the feed) rather than thrown, so its record is not rolled back.
          return tx('Sync run recorded. Its result is shown on the feed.', 'trust.feed.sync', q => TF.syncFeed(q, actor, feed, `ui:${idem ?? ''}`), () => `${to}#feeds`, `${to}#feeds`);
        }
        case '/app/trust/feed/pause': return tx(f.get('paused') === '1' ? 'Feed paused.' : 'Feed resumed.', 'trust.feed.pause', q => TF.setFeedPaused(q, actor, f.get('feed') ?? '', f.get('paused') === '1'), () => `${to}#feeds`, `${to}#feeds`);
        case '/app/trust/hold': return tx('Deposit hold updated.', 'trust.hold', q => T.setDepositHold(q, actor, /^\d{1,2}$/.test(f.get('days') ?? '') ? Number(f.get('days')) : -1));
        case '/app/trust/decide': return tx('Decision recorded.', 'trust.decide', q => T.decide(q, actor, f.get('tx') ?? '', { decision: f.get('decision') as any, expectedHash: f.get('hash') ?? '' }));
        case '/app/trust/post': return tx('Posted one balanced entry.', 'trust.post', q => T.post(q, actor, f.get('tx') ?? ''));
        case '/app/trust/period/close': return tx('Period closed.', 'trust.period.close', q => T.closePeriod(q, actor, f.get('period') ?? '', f.get('recon') ?? ''));
        case '/app/trust/period/reopen': return tx('Reopening requested. A different owner must approve.', 'trust.period.reopen', q => T.requestReopen(q, actor, f.get('period') ?? '', f.get('reason') ?? ''));
        case '/app/trust/period/decide': return tx('Reopening decision recorded.', 'trust.period.decide', q => T.decideReopen(q, actor, f.get('reopening') ?? '', f.get('decision') as any, f.get('note') ?? ''));
        case '/app/trust/period/apply': return tx('Period reopened.', 'trust.period.apply', q => T.applyReopen(q, actor, f.get('reopening') ?? ''));
        case '/app/trust/period/open': return tx('Period opened.', 'trust.period.open', q => T.openPeriod(q, actor, { bankAccountId: f.get('account') ?? '', startsOn: f.get('starts_on') ?? '', endsOn: f.get('ends_on') ?? '' }), () => `${to}#periods`);
        case '/app/trust/statement': return tx('Statement imported. Reconcile it next.', 'trust.statement', q => T.importStatementCsv(q, actor, {
          bankAccountId: f.get('account') ?? '', periodEnd: f.get('period_end') ?? '', closingBalanceCents: signedDollars(f.get('closing')), csv: upload() }), () => `${to}#statements`, `${to}#statements`);
        case '/app/trust/reconcile': {
          const stmt = f.get('statement') ?? '';
          return tx('Reconciled.', 'trust.reconcile', q => T.reconcile(q, actor, stmt), r => `/app/trust/recon/${r.id}`, `${to}#statements`);
        }
        case '/app/trust/exception': {
          const recon = f.get('recon') ?? '';
          const back2 = UUID.test(recon) ? `/app/trust/recon/${recon}` : to;
          return tx('Explained as a bank error.', 'trust.exception', q => T.resolveException(q, actor, f.get('exception') ?? '', (f.get('note') ?? '').slice(0, 300)), () => back2, back2);
        }
        case '/app/trust/reverse': {
          const m = f.get('matter') ?? '';
          const back2 = UUID.test(m) ? `/app/trust/matter/${m}` : to;
          return tx('Reversal proposed. A trust approver approves and posts it.', 'trust.reverse', q => T.proposeReversal(q, { person: actor }, f.get('entry') ?? '', f.get('memo') ?? '', `ui:${idem ?? ''}`), () => back2, back2);
        }
      }
      return false;
    }
    const pt = path.match(/^\/app\/matters\/([0-9a-f-]{36})\/portal\/([a-z]+(?:-[a-z]+)?)$/);
    if (pt && UUID.test(pt[1])) {
      const id = pt[1], to = `/app/matters/${id}#portal`;
      const mail = async (ok: string, cmd: string, fn: (q: Q) => Promise<any>) => {
        try {
          // The message (an invitation carries a raw token) is never written to the idempotency log; a replay sends nothing.
          let m: any = null;
          await W.inCommand(c.db, session, q => W.once(q, idem ? `${cmd}:${idem}` : null, cmd, actor.id, async () => { const r = await fn(q); m = r?.message ?? (r?.kind ? r : null); return { ok: true }; }));
          if (m) await deliver(c.db, m);
          back(to, undefined, ok);
        } catch (e) { back(to, e); }
        return true;
      };
      const base = process.env.FIDO_PUBLIC_URL ?? `${c.req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${c.req.headers.host}`;
      switch (pt[2]) {
        case 'invite': return mail('Access granted. Invitation sent (mock email).', 'portal.invite', q => P.inviteClient(q, actor, id, { email: f.get('email') ?? '', scopes: f.getAll('scope') }, base));
        case 'revoke': return run(to, 'Access revoked. It ends on the client’s next request.', 'portal.revoke', q => P.revokeGrant(q, actor, f.get('grant') ?? ''));
        case 'share': return run(to, 'Revision shared.', 'portal.share', q => P.shareDocument(q, actor, id, f.get('account') ?? '', f.get('document') ?? ''));
        case 'unshare': return run(to, 'Unshared.', 'portal.unshare', q => P.unshareDocument(q, actor, f.get('share') ?? ''));
        case 'message': return mail('Message sent.', 'portal.message', q => P.messageClient(q, actor, id, f.get('account') ?? '', f.get('body') ?? ''));
        case 'task': return run(to, 'To-do added.', 'portal.task', q => P.addClientTask(q, actor, id, f.get('account') ?? '', f.get('title') ?? '', f.get('due') || null));
        case 'appointment': return run(to, 'Recorded.', 'portal.appointment', q => P.decideAppointment(q, actor, f.get('appointment') ?? '', f.get('decision') as any));
        case 'accept': return run(to, 'Added to the matter documents. The client sees it as added.', 'portal.accept', q => P.acceptUpload(q, c.blobs, actor, f.get('upload') ?? '', f.get('title') ?? ''));
        case 'reject': return run(to, 'Returned to the client with your reason.', 'portal.reject', q => P.rejectUpload(q, actor, f.get('upload') ?? '', f.get('reason') ?? ''));
        case 'read': return run(to, 'Client messages marked read.', 'portal.read', q => P.markClientRead(q, actor, id));
        case 'demo-open': {
          // Demo only (see P.demoOpenAsClient). The one-time link goes straight to this browser and is never stored.
          try {
            const t = await W.inCommand(c.db, session, q => P.demoOpenAsClient(q, actor, auth.method, id, f.get('account') ?? ''));
            c.res.writeHead(303, { location: `/portal/accept?token=${encodeURIComponent(t)}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
            c.res.end();
          } catch (e) { back(to, e); }
          return true;
        }
      }
      return false;
    }
    const op = path.match(/^\/app\/matters\/([0-9a-f-]{36})\/ops\/([a-z/]+)$/);
    if (op && UUID.test(op[1])) {
      const id = op[1], to = `/app/matters/${id}#ops`;
      switch (op[2]) {
        case 'upload': {
          const file = (c.files ?? []).find((x: any) => x.field === 'file');
          if (!file) { back(to, Object.assign(new Error('Choose a file.'), { status: 400 })); return true; }
          return run(to, 'Uploaded.', 'ops.upload', q => O.uploadDocument(q, c.blobs, actor, id, file, { documentId: f.get('document') || null, title: f.get('title') || undefined, note: f.get('note') || undefined }));
        }
        case 'template': return run(to, 'Document created from template.', 'ops.template', q => O.instantiateTemplate(q, c.blobs, actor, id, f.get('key') ?? ''));
        case 'task': return run(to, 'Task added.', 'ops.task', async q => {
          const t = await W.createTask(q, actor, id, f.get('title') ?? '', actor.id, f.get('due') || null, false);
          if (f.get('recurrence')) await O.setRecurrence(q, actor, t, f.get('recurrence'));
          if (f.get('after')) await O.addDependency(q, actor, t, f.get('after')!);
          return t;
        });
        case 'note': return run(to, 'Note added.', 'ops.note', q => O.addNote(q, actor, id, f.get('body') ?? ''));
        case 'deadline': return run(to, 'Candidate deadline recorded. A lawyer must verify it.', 'ops.deadline', async q => {
          const [d] = await q.query(`select current_revision from documents where id = $1`, [f.get('document')]);
          return O.proposeDeadline(q, actor, id, { title: f.get('title') ?? '', dueOn: f.get('due') ?? '', documentId: f.get('document') ?? '', revision: d?.current_revision ?? -1, location: f.get('location') ?? '', excerpt: f.get('excerpt') ?? '' });
        });
        case 'hold': return run(to, 'Legal hold placed.', 'ops.hold', q => O.placeHold(q, actor, id, f.get('reason') ?? ''));
        case 'hold/release': return run(to, 'Legal hold released.', 'ops.hold.release', q => O.releaseHold(q, actor, id, f.get('reason') ?? ''));
        case 'purge': {
          try { const keys = await W.inCommand(c.db, session, q => O.purgeMatter(q, c.blobs, actor, id)); await O.removeBlobs(c.blobs, actor.firmId, keys); back(to, undefined, `Purged ${keys.length} stored revision(s).`); }
          catch (e) { back(to, e); }
          return true;
        }
      }
      return false;
    }
    const m = path.match(/^\/app\/matters\/([0-9a-f-]{36})\/([a-z/]+)$/);
    if (!m || !UUID.test(m[1])) return false;
    const id = m[1], to = `/app/matters/${id}`;
    switch (m[2]) {
      case 'route': return run(to, 'Routed. Conflict search recorded.', 'route', q => W.routeInquiry(q, actor, id, f.get('responsible') ?? '', f.get('reviewing') || null));
      case 'conflict': return run(to, 'Conflict decision recorded.', 'conflict', q => W.decideConflict(q, actor, f.get('check') ?? '', f.get('decision') as any, f.get('note') ?? '', f.get('party_hash') ?? ''));
      case 'parties': return run(to, 'Parties saved.', 'parties', q => W.updateParties(q, actor, id, list(f.get('parties')), list(f.get('adverse'))));
      case 'engagement': return run(to, 'Agreement revision saved.', 'engagement', q => W.reviseEngagement(q, c.blobs, actor, id, f.get('text') ?? '', f.get('note') ?? ''));
      case 'envelope': return run(to, 'Sent for signature (mock provider).', 'envelope', q => W.sendForSignature(q, actor, id, list(f.get('signers'))));
      case 'envelope/complete': return run(to, 'Signing simulated (mock provider; not confirmation outside demo firms).', 'envelope.complete', q => W.completeEnvelopeMock(q, actor, f.get('envelope') ?? ''));
      case 'opening/submit': return run(to, 'Submitted for review.', 'opening.submit', q => W.submitOpening(q, actor, id));
      case 'opening/decide': return run(to, 'Review recorded.', 'opening.decide', q => W.decideAction(q, actor, f.get('action') ?? '', f.get('decision') as any, f.get('evidence_hash') ?? '', f.get('note') ?? ''));
      case 'opening/execute': return run(to, 'Matter opened.', 'opening.execute', q => W.executeOpening(q, actor, f.get('action') ?? ''));
      case 'task': return run(to, 'Task added.', 'task', q => W.createTask(q, actor, id, f.get('title') ?? '', f.get('assignee') || null, f.get('due') || null, f.get('next') === '1'));
      case 'team/paralegal': {
        try {
          const personId = f.get('person') ?? '';
          if (!UUID.test(personId) || !idem || !UUID.test(idem) || f.get('confirm_access') !== 'yes')
            throw new W.Invalid('Select a paralegal and confirm matter access.');
          await W.inCommand(c.db,session,async q => {
            const current = await R.loadActor(q,actor.id);
            if (!current || current.firmId !== actor.firmId) throw new R.Forbidden('Active staff access is required.');
            A.requireStaffer(current);
            const key = `staff.preparation:${current.id}:${idem}`;
            await q.query(`select pg_advisory_xact_lock(hashtextextended(app_firm()::text || $1,0))`,[key]);
            await W.once(q,key,`staff.preparation:${id}:${personId}`,current.id,()=>A.staffPreparationParalegal(q,current,id,personId));
          });
          back(to,undefined,'Paralegal added to the matter team.');
        } catch(e) { back(to,e); }
        return true;
      }
      case 'task/handoff': {
        try {
          const result = await W.inCommand(c.db,session,async q => {
            const task = f.get('id') ?? '';
            if (!UUID.test(task) || !(await q.query(`select id from tasks where id=$1 and matter_id=$2 and can_see_matter(matter_id)`,[task,id])).length)
              throw new R.Forbidden('Preparation task not available on this matter.');
            const [control] = await taskControls(q,actor,[task]);
            if (!control?.paralegalPreparation) throw new R.Forbidden('Only role-bound paralegal preparation can be handed off here.');
            const fields = new URLSearchParams(f); fields.set('intent','assign');
            return performCommand(q,actor,fields);
          });
          back(to,undefined,result);
        } catch(e) { back(to,e); }
        return true;
      }
      case 'task/complete': return run(to, 'Task done.', 'task.complete', q => W.completeTask(q, actor, f.get('task') ?? ''));
      case 'task/waive': return run(to, 'Exception recorded; the required task is waived.', 'task.waive', q => WT.waiveTask(q, actor, f.get('task') ?? '', f.get('exception') ?? '', f.get('reason') ?? ''));
      case 'deadline': return run(to, 'Deadline decision recorded.', 'deadline', q => W.confirmDeadline(q, actor, f.get('deadline') ?? '', f.get('decision') as any, Number(f.get('revision'))));
      case 'deadline/complete': return run(to, 'Deadline completed. Scheduled reminders cancelled.', `deadline.complete:${id}`, async q => {
        const deadline = f.get('deadline') ?? '';
        if (!UUID.test(deadline) || !(await q.query(`select id from deadlines where id = $1 and matter_id = $2`, [deadline, id])).length)
          throw new R.Forbidden('Deadline not available on this matter.');
        return W.completeDeadline(q, actor, deadline, Number(f.get('revision')), f.get('note') ?? '');
      });
      case 'closing': return run(to, 'Moved to closing.', 'closing', q => W.beginClosing(q, actor, id));
      case 'close': return run(to, 'Matter closed.', 'close', q => W.closeMatter(q, actor, id, f.get('note') ?? ''));
      case 'reopen': return run(to, 'Matter reopened.', 'reopen', q => W.reopenMatter(q, actor, id, f.get('reason') ?? ''));
      case 'retention': return run(to, 'Moved to retention.', 'retention', q => W.toRetention(q, actor, id));
    }
    return false;
  },
};
import { html } from './html.ts';
const html403 = () => html`<header class="ph"><h1>Not available</h1><p>Recording inquiries is for intake staff, practice managers and owners.</p></header>`;
