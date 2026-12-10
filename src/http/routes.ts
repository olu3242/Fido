// B02/B04 routes: inquiry intake and matter lifecycle commands (POST → command → redirect).
import type { Q } from '../db/client.ts';
import * as R from '../workspaces/read.ts';
import * as W from '../workflow/commands.ts';
import * as VW from './views_workflow.ts';
import { eligibleReviewers } from '../domain/policy.ts';
import type { Html } from './html.ts';

type Back = (to: string, e?: unknown, ok?: string) => void;
type View = (title: string, body: Html, active?: string, status?: number) => void;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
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
  const responsible = asg.find((a: any) => a.kind === 'responsible' && !a.ended_at)?.person_id ?? null;
  const blockers = m.stage === 'closing' ? await W.closeoutBlockers(q, matterId) : [];
  return { matterId, stage: m.stage, roles: actor.roles, me: actor.id, lawyers: lawyers as any, members: members as any, parties: m.parties, adverse: m.adverse_parties,
    check: check ?? null, agreement: agreement ?? null, envelopes, action, eligible, tasks: ws.tasks, deadlines: ws.deadlines, blockers, environment: ws.summary.environment ?? m.environment, responsible };
}

export const extraRoutes = {
  async get(c: any, auth: any, view: View): Promise<boolean> {
    const path: string = c.url.pathname;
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
      case 'task/complete': return run(to, 'Task done.', 'task.complete', q => W.completeTask(q, actor, f.get('task') ?? ''));
      case 'deadline': return run(to, 'Deadline decision recorded.', 'deadline', q => W.confirmDeadline(q, actor, f.get('deadline') ?? '', f.get('decision') as any, Number(f.get('revision'))));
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
