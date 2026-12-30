// B12 routes: public intake (G04), intake queue, policies + escalations (G19/G26/G29), reports (G20),
// clause library + assembly (G21). Every command re-checks roles; RLS scopes every read.
import type { Q } from '../db/client.ts';
import * as R from '../workspaces/read.ts';
import * as W from '../workflow/commands.ts';
import * as F from '../admin/firm.ts';
import * as PI from '../workflow/public_intake.ts';
import * as ESC from '../ops/escalations.ts';
import * as REP from '../ops/reports.ts';
import * as O from '../workflow/ops.ts';
import * as VG from './views_gaps.ts';
import { send } from './server.ts';
import { dollars } from './routes.ts';
import { html, type Html } from './html.ts';
import * as Practice from '../practice/data.ts';
import { parsePracticeFields } from './practice_routes.ts';

type View = (title: string, body: Html, active?: string, status?: number) => void;
type Back = (to: string, e?: unknown, ok?: string) => void;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const staff = (roles: string[]) => roles.some(r => r === 'owner' || r === 'manager');
const defFrom = (p: URLSearchParams): REP.ReportDef => ({ dataset: p.get('dataset') ?? '', columns: p.getAll('col'), filters: Object.fromEntries([...p.entries()].filter(([k]) => k.startsWith('f_')).map(([k, v]) => [k.slice(2), v])) });
const forbidden = (view: View, text: string) => view('Not available', html`<header class="ph"><h1>Not available</h1><p>${text}</p></header>`, undefined, 403);

export const gapRoutes = {
  async get(c: any, auth: any, view: View): Promise<boolean> {
    const path: string = c.url.pathname, sp: URLSearchParams = c.url.searchParams, a: R.Actor = auth.actor;
    const msg = sp.get('ok'), err = sp.get('err');
    if (path === '/app/intake/public') {
      if (!a.roles.some(r => ['intake', 'manager', 'owner'].includes(r))) { forbidden(view, 'Public intake is reviewed by intake staff, practice managers and owners.'); return true; }
      view('Public intake', VG.intakeQueueView(await R.inSession(c.db, auth.session, q => PI.queue(q, a)), auth.csrf, msg, err), 'intake-public');
      return true;
    }
    if (path === '/app/admin/policies') {
      if (!staff(a.roles)) { forbidden(view, 'Policies are for owners and practice managers.'); return true; }
      const o = await R.inSession(c.db, auth.session, async q => {
        const ov = await F.overview(q, a);
        return { owner: a.roles.includes('owner'), approvals: ov.policy, access: ov.access, intake: ov.intake, history: ov.history, escalations: await ESC.list(q), offices: ov.offices,
          matters: await q.query(`select id, number, title from matters where stage not in ('closed','declined') order by number limit 200`) };
      });
      const link = sp.get('link');
      view('Policies', VG.policiesView({ ...o, intakeLink: link && /^[\w-]{16,64}$/.test(link) ? `${process.env.FIDO_PUBLIC_URL ?? ''}/intake/${link}` : null }, auth.csrf, msg, err), 'policies');
      return true;
    }
    if (path === '/app/reports' || path === '/app/reports/export.csv') {
      if (!a.roles.length) { forbidden(view, 'Reports need a firm role.'); return true; }
      const def = defFrom(sp);
      if (path.endsWith('.csv')) {
        try { const body = await R.inSession(c.db, auth.session, q => REP.csv(q, a, def)); send(c.res, 200, body, 'text/csv; charset=utf-8', { 'content-disposition': `attachment; filename="fido-report-${def.dataset}.csv"`, 'cache-control': 'no-store' }); }
        catch (e) { if (!(e as any).status) throw e; send(c.res, (e as any).status, (e as Error).message, 'text/plain'); }
        return true;
      }
      let result: any, error = err;
      if (def.dataset && def.columns.length) { try { result = await R.inSession(c.db, auth.session, q => REP.run(q, a, def)); } catch (e) { if (!(e as any).status) throw e; error = (e as Error).message; } }
      const saved = await R.inSession(c.db, auth.session, q => REP.saved(q));
      view('Reports', VG.reportsView({ roles: a.roles, saved, result, def: def.dataset ? def : undefined, canSave: a.roles.some(r => ['owner', 'manager', 'finance'].includes(r)) }, auth.csrf, msg, error), 'reports');
      return true;
    }
    if (path === '/app/admin/clauses') {
      if (!a.roles.some(r => ['owner', 'manager', 'lawyer', 'paralegal'].includes(r))) { forbidden(view, 'The clause library is for legal staff.'); return true; }
      view('Clause library', VG.clausesView(await R.inSession(c.db, auth.session, q => O.clauses(q,a)), a, auth.csrf, msg, err,sp.get('status'),sp.get('practice')), 'clauses');
      return true;
    }
    const m = path.match(/^\/app\/matters\/([0-9a-f-]{36})\/assemble$/);
    if (m && UUID.test(m[1])) {
      try {
        const d=await R.inSession(c.db,auth.session,q=>O.applicableClauses(q,a,m[1]));
        view('Assemble a draft',VG.assembleView(d.matter,d.rows,auth.csrf,err),'matters');
      }catch(e){if(!(e as any).status)throw e;view('Draft assembly unavailable',html`<header class="ph"><h1>Draft assembly unavailable</h1><p>${(e as Error).message}</p></header>`,'matters',(e as any).status);}
      return true;
    }
    return false;
  },

  async post(c: any, auth: any, f: URLSearchParams, back: Back): Promise<boolean> {
    const path: string = c.url.pathname, a: R.Actor = auth.actor, idem = f.get('_idem');
    const go = async (to: string, ok: string, cmd: string, fn: (q: Q) => Promise<unknown>) => {
      try { await W.inCommand(c.db, auth.session, q => W.once(q, idem ? `${cmd}:${idem}` : null, cmd, a.id, () => fn(q))); back(to, undefined, ok); }
      catch (e) { back(to, e); }
      return true;
    };
    const P = '/app/admin/policies', Q_ = '/app/intake/public';
    switch (path) {
      case '/app/intake/public/accept': return go(Q_, 'Accepted as an inquiry.', 'public_intake.accept', async q => {
        const chosen=await Practice.selected(q,a,f.get('workflow_template_id')??'',f.get('template_hash')??'');
        return PI.accept(q,c.blobs,a,f.get('id')??'',{workflowTemplateId:chosen.id,expectedTemplateHash:chosen.hash,practiceValues:parsePracticeFields(f,chosen.definition.practice?.fields??[])});
      });
      case '/app/intake/public/decline': return go(Q_, 'Recorded.', 'public_intake.decline', q => PI.decline(q, a, f.get('id') ?? '', f.get('status') as any, f.get('note') ?? ''));
      case '/app/admin/policies/threshold': return go(P, 'Saved as a new version.', 'policy.threshold', async q => {
        const cur = (await F.overview(q, a)).policy?.value ?? {};
        const amt = (f.get('amount') ?? '').trim();
        return F.setApprovalPolicy(q, a, cur.independent_review ?? ['open_matter'], { invoiceOwnerOverCents: amt ? dollars(amt) : null });
      });
      case '/app/admin/policies/access': return go(P, 'Saved as a new version.', 'policy.access', q => F.setAccessPolicy(q, a, f.get('on') === '1'));
      case '/app/admin/policies/matter-office': return go(P, 'Matter office set.', 'matter.office', q => F.setMatterOffice(q, a, f.get('matter') ?? '', f.get('office') || null));
      case '/app/admin/policies/intake': {
        let t: string | null = null;
        try { t = await W.inCommand(c.db, auth.session, q => F.setIntakePolicy(q, a, f.get('on') === '1')); }
        catch (e) { back(P, e); return true; }
        back(t ? `${P}?link=${t}` : P, undefined, t ? 'Public intake is on.' : 'Public intake is off.');
        return true;
      }
      case '/app/admin/policies/escalation': return go(P, 'Escalation policy added.', 'escalation.add', q => ESC.add(q, a, { trigger: f.get('trigger') ?? '', afterHours: Number(f.get('hours')), notify: f.get('notify') ?? '' }));
      case '/app/admin/policies/escalation-toggle': return go(P, 'Saved.', 'escalation.toggle', q => ESC.setActive(q, a, f.get('id') ?? '', f.get('on') === '1'));
      case '/app/reports/save': return go('/app/reports', 'Report saved.', 'report.save', q => REP.save(q, a, f.get('name') ?? '', defFrom(f)));
      case '/app/admin/clauses/save': return go('/app/admin/clauses', 'Draft version saved. Independent attorney review is required.', 'clause.save', q => {
        const cond: Record<string, unknown> = {};
        if (f.get('practice_area')) cond.practice_area = f.get('practice_area');
        if(f.get('jurisdiction'))cond.jurisdiction=f.get('jurisdiction');
        if(f.get('adverse')){if(!['true','false'].includes(f.get('adverse')!))throw new W.Invalid('Choose a valid adverse party condition.');cond.has_adverse_parties=f.get('adverse')==='true';}
        return O.saveClause(q, a, { key: f.get('key') ?? '', title: f.get('title') ?? '', body: f.get('body') ?? '', condition: cond });
      });
      case '/app/admin/clauses/review':return go('/app/admin/clauses','Attorney review recorded for the exact version.','clause.review',q=>{if(f.get('confirm')!=='1')throw new W.Invalid('Confirm independent review of this exact text.');return O.reviewClause(q,a,f.get('key')??'',Number(f.get('version')),f.get('hash')??'');});
      case '/app/admin/clauses/publish':return go('/app/admin/clauses','Reviewed clause published. Prior published version retired.','clause.publish',q=>O.publishClause(q,a,f.get('key')??'',Number(f.get('version')),f.get('hash')??''));
      case '/app/admin/clauses/retire':return go('/app/admin/clauses','Clause version retired. Existing documents unchanged.','clause.retire',q=>O.retireClause(q,a,f.get('key')??'',Number(f.get('version')),f.get('hash')??''));
    }
    const m = path.match(/^\/app\/matters\/([0-9a-f-]{36})\/assemble$/);
    if (m && UUID.test(m[1])) {
      try {
        const r = await W.inCommand(c.db, auth.session, q => O.assembleDocument(q, c.blobs, a, m[1], { title: f.get('title') ?? '', selections: f.getAll('clause') }));
        back(`/app/matters/${m[1]}`, undefined, `Draft assembled: ${r.included.length} clause(s)${r.skipped.length ? `, ${r.skipped.length} not applicable` : ''}.`);
      } catch (e) { back(`/app/matters/${m[1]}/assemble`, e); }
      return true;
    }
    return false;
  },
};
