// B12 (G19): firm escalation policies. The sweep (run_escalations) runs in the worker; it notifies only
// people who can see the matter, once per (policy, subject, recipient).
import type { Db, Q } from '../db/client.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { Invalid, audit } from '../admin/firm.ts';

export const TRIGGERS = ['approval_pending', 'deadline_unverified', 'task_overdue', 'client_waiting'] as const;
export const NOTIFY = ['owner', 'manager', 'responsible_lawyer'] as const;
const admin = (a: Actor) => { if (!a.roles.some(r => r === 'owner' || r === 'manager')) throw new Forbidden('Owners and practice managers set escalation policies.'); };

export const list = (q: Q) => q.query(`select id, trigger, after_hours, notify_role, active, created_at from escalation_policies order by active desc, trigger, after_hours`);
export async function add(q: Q, a: Actor, v: { trigger: string; afterHours: number; notify: string }) {
  admin(a);
  if (!(TRIGGERS as readonly string[]).includes(v.trigger) || !(NOTIFY as readonly string[]).includes(v.notify)) throw new Invalid('Unknown trigger or recipient.');
  if (!Number.isInteger(v.afterHours) || v.afterHours < 1 || v.afterHours > 720) throw new Invalid('Escalate after 1–720 hours.');
  const [r] = await q.query(`insert into escalation_policies(firm_id, trigger, after_hours, notify_role, created_by) values (app_firm(), $1, $2, $3, $4) returning id`, [v.trigger, v.afterHours, v.notify, a.id]);
  await audit(q, a, 'escalation_policy.added', 'escalation_policy', r.id, v);
  return r.id as string;
}
export async function setActive(q: Q, a: Actor, id: string, active: boolean) {
  admin(a);
  const r = await q.query(`update escalation_policies set active = $2 where id = $1 returning id`, [id, active]);
  if (!r.length) throw new Forbidden('Policy not available.');
  await audit(q, a, 'escalation_policy.' + (active ? 'enabled' : 'disabled'), 'escalation_policy', id);
}
/** Worker sweep across firms. */
export async function sweep(db: Db) { const [r] = await db.admin.query<{ n: number }>(`select run_escalations() n`); return Number(r.n); }
