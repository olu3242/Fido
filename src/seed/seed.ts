// Loads the synthetic workspaces (fixtures/workspaces.ts). Deterministic IDs; idempotent per
// FIXTURE_VERSION. Runs on the privileged connection (it is setup, not a user action) but
// still writes every document through encrypted storage and records an audit trail.
import { partyHash } from '../workflow/commands.ts';
import type { Db, Q } from '../db/client.ts';
import type { BlobStore } from '../storage/blob.ts';
import { actionHash, evidenceHash, seedId, type EvidenceRef } from '../core/ids.ts';
import * as F from '../../fixtures/workspaces.ts';

export const SEED_AGENT = 'seed (synthetic fixtures)';
const fid = (firm: string) => seedId('firm:' + firm);
const pid = (person: string) => seedId('person:' + person);

export type SeedResult = { seeded: boolean; firms: number; matters: number };

export async function seed(db: Db, blobs: BlobStore, opts: { now?: Date } = {}): Promise<SeedResult> {
  const q = db.admin;
  const marker = await q.query(`select 1 from firms where id = $1`, [fid('juniper')]);
  if (marker.length) return { seeded: false, firms: F.firms.length, matters: F.matters.length };

  const now = opts.now ?? new Date();
  const at = (day: number, hour = 10) => {
    const d = new Date(now); d.setUTCDate(d.getUTCDate() + day); d.setUTCHours(hour, 0, 0, 0); return d.toISOString();
  };
  const date = (day: number) => at(day).slice(0, 10);

  await q.query('begin');
  try {
    for (const f of F.firms) await q.query('insert into firms(id,name,timezone,environment) values ($1,$2,$3,$4)', [fid(f.key), f.name, f.timezone, 'demo']);
    for (const p of F.persons) {
      await q.query('insert into persons(id,display_name,email) values ($1,$2,$3)', [pid(p.key), p.name, p.email]);
      for (const [firm, m] of Object.entries(p.firms)) {
        await q.query('insert into memberships(firm_id,person_id,status) values ($1,$2,$3)', [fid(firm), pid(p.key), 'active']);
        await q.query(`insert into profiles(firm_id,person_id,title,bar_number,timezone,routine_notifications) values ($1,$2,$3,$4,$5,$6)`,
          [fid(firm), pid(p.key), m.title, m.bar ?? null, m.timezone ?? null, m.notifications ?? 'digest']);
        for (const role of m.roles) {
          await q.query('insert into role_grants(id,firm_id,person_id,role,granted_at) values ($1,$2,$3,$4,$5)',
            [seedId(`role:${firm}:${p.key}:${role}`), fid(firm), pid(p.key), role, at(-365)]);
          await audit(q, fid(firm), null, 'role.granted', 'person', pid(p.key), null, { role }, at(-365));
        }
      }
    }
    // Platform administrator (synthetic): manages the early-access pipeline; no firm membership,
    // so no matter access anywhere.
    await q.query('insert into persons(id,display_name,email) values ($1,$2,$3)', [pid('morgan'), 'Morgan Ellery', 'morgan@fido-platform.example']);
    await q.query(`insert into platform_staff(person_id, role) values ($1, 'platform_admin')`, [pid('morgan')]);
    for (const g of F.groups) {
      await q.query('insert into practice_groups(id,firm_id,name) values ($1,$2,$3)', [seedId('group:' + g.key), fid(g.firm), g.name]);
      for (const m of g.members) await q.query('insert into practice_group_members(firm_id,group_id,person_id) values ($1,$2,$3)', [fid(g.firm), seedId('group:' + g.key), pid(m)]);
    }
    for (const f of F.firms) for (const t of F.templates) {
      await q.query('insert into practice_templates(firm_id,key,version,name,status,definition) values ($1,$2,$3,$4,$5,$6)',
        [fid(f.key), t.key, t.version, t.name, t.status, JSON.stringify(t.definition)]);
    }
    for (const c of F.clients) await q.query('insert into clients(id,firm_id,name,email) values ($1,$2,$3,$4)', [seedId('client:' + c.key), fid(c.firm), c.name, c.email]);

    for (const m of F.matters) await seedMatter(q, blobs, m, { at, date });
    // Seeded history is not a stream of new events: agents start from what happens next.
    await q.query(`update outbox set dispatched_at = now() where dispatched_at is null`);
    await q.query('commit');
  } catch (e) { await q.query('rollback'); throw e; }
  return { seeded: true, firms: F.firms.length, matters: F.matters.length };
}

async function audit(q: Q, firm: string, actor: string | null, action: string, subjectType: string, subjectId: string, matter: string | null, data: object, at: string, agent?: string) {
  await q.query(`insert into audit_events(firm_id,actor_person,actor_agent,action,subject_type,subject_id,matter_id,data,at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [firm, actor, actor ? null : (agent ?? SEED_AGENT), action, subjectType, subjectId, matter, JSON.stringify(data), at]);
}

async function seedMatter(q: Q, blobs: BlobStore, m: F.MatterFixture, t: { at: (d: number, h?: number) => string; date: (d: number) => string }) {
  const firm = fid(m.firm), mid = seedId('matter:' + m.key);
  const k = (s: string) => seedId(`${m.key}:${s}`);
  await q.query(`insert into matters(id,firm_id,number,client_id,title,template_key,template_version,parties,adverse_parties,stage,billing_state,restricted,hold,created_at,opened_at,closed_at)
                 values ($1,$2,$3,$4,$5,$6,1,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [mid, firm, m.number, seedId('client:' + m.client), m.title, m.template, m.parties, m.adverse ?? [], m.stage, m.billing ?? 'none',
     !!m.restricted, m.hold ?? null, t.at(m.createdDay, 9), m.openedDay != null ? t.at(m.openedDay) : null, m.closedDay != null ? t.at(m.closedDay) : null]);
  await audit(q, firm, null, 'matter.created', 'matter', mid, mid, { number: m.number, template: `${m.template}@1`, restricted: !!m.restricted }, t.at(m.createdDay, 9));
  if (m.intakeKey) {
    await q.query('insert into intake_requests(id,firm_id,request_key,payload,matter_id,created_at) values ($1,$2,$3,$4,$5,$6)',
      [k('intake'), firm, m.intakeKey, JSON.stringify({ source: 'sample web form', parties: m.parties }), mid, t.at(m.createdDay, 9)]);
  }
  for (const [i, a] of m.assignments.entries()) {
    const id = k('assign:' + i);
    await q.query(`insert into matter_assignments(id,firm_id,matter_id,person_id,kind,assigned_by,assigned_at,ended_at,ended_reason) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, firm, mid, pid(a.person), a.kind, a.by ? pid(a.by) : null, t.at(a.day, 11), a.ended ? t.at(a.ended.day, 11) : null, a.ended?.reason ?? null]);
    await audit(q, firm, a.by ? pid(a.by) : null, 'assignment.added', 'person', pid(a.person), mid, { kind: a.kind }, t.at(a.day, 11));
    if (a.ended) await audit(q, firm, a.by ? pid(a.by) : null, 'assignment.ended', 'person', pid(a.person), mid, { kind: a.kind, reason: a.ended.reason }, t.at(a.ended.day, 11));
  }
  for (const [i, tk] of m.tasks.entries()) {
    await q.query(`insert into tasks(id,firm_id,matter_id,title,assignee_id,due_on,status,is_next,created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [k('task:' + i), firm, mid, tk.title, pid(tk.assignee), tk.dueDay != null ? t.date(tk.dueDay) : null, tk.status ?? 'open', !!tk.next && (tk.status ?? 'open') === 'open', t.at(m.createdDay, 12)]);
  }
  const docIds: Record<string, string> = {};
  for (const d of m.documents) {
    const did = docIds[d.key] = k('doc:' + d.key);
    await q.query('insert into documents(id,firm_id,matter_id,kind,title,current_revision,created_at) values ($1,$2,$3,$4,$5,$6,$7)',
      [did, firm, mid, d.kind, d.title, d.revisions.length, t.at(d.revisions[0].day, 13)]);
    for (const [i, r] of d.revisions.entries()) {
      const rev = i + 1;
      const stored = await blobs.put(firm, `doc/${did}/r${rev}`, Buffer.from(r.text, 'utf8'));
      await q.query(`insert into document_revisions(firm_id,document_id,revision,storage_key,sha256,size_bytes,content_type,note,created_by,created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [firm, did, rev, stored.storageKey, stored.sha256, stored.size, 'text/plain; charset=utf-8', r.note, pid(r.by), t.at(r.day, 13)]);
      await audit(q, firm, pid(r.by), 'document.revision_added', 'document', did, mid, { title: d.title, revision: rev, note: r.note }, t.at(r.day, 13));
    }
  }
  if (m.conflict) {
    const c = m.conflict;
    const hits = c.hits.map(h => ({ ...h, matter_id: seedId('matter:' + F.matters.find(x => x.number === h.matter)!.key) }));
    await q.query(`insert into conflict_checks(id,firm_id,matter_id,party_list,hits,status,decided_by,decided_at,decision_note,party_hash,created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [k('conflict'), firm, mid, c.parties, JSON.stringify(hits), c.status, c.decidedBy ? pid(c.decidedBy) : null, c.decidedBy ? t.at(c.day, 16) : null,
       c.decidedBy ? 'No hits on the current party list (sample).' : null, partyHash(m.parties, m.adverse ?? []), t.at(c.day, 14)]);
    await audit(q, firm, null, 'conflict.search_completed', 'conflict_check', k('conflict'), mid, { parties: c.parties.length, hits: c.hits.length }, t.at(c.day, 14), 'conflict-search (mock)');
  }
  for (const [i, d] of (m.deadlines ?? []).entries()) {
    const due = typeof d.due === 'string' ? d.due : t.date(d.due);
    await q.query(`insert into deadlines(id,firm_id,matter_id,title,due_on,timezone,status,source,source_document_id,source_revision,source_location,evidence_excerpt,verified_by,verified_at)
                   values ($1,$2,$3,$4,$5,(select timezone from firms where id=$2),$6,$7,$8,$9,$10,$11,$12,$13)`,
      [k('deadline:' + i), firm, mid, d.title, due, d.status, d.source, d.doc ? docIds[d.doc] : null, d.rev ?? null, d.location ?? null, d.excerpt ?? null,
       d.verifiedBy ? pid(d.verifiedBy) : null, d.verifiedBy ? t.at(-3) : null]);
    await audit(q, firm, d.source === 'manual' && d.verifiedBy ? pid(d.verifiedBy) : null, d.status === 'candidate' ? 'deadline.candidate_proposed' : 'deadline.verified',
      'deadline', k('deadline:' + i), mid, { title: d.title, due_on: due, source_location: d.location ?? null }, t.at(-2, 15), d.source === 'agent' ? 'deadline-agent (mock)' : undefined);
  }
  for (const a of m.actions ?? []) {
    const evidence: EvidenceRef[] = a.evidence.map(([doc, rev]) => ({ document_id: docIds[doc], revision: rev }));
    const ah = actionHash(a.kind, mid, a.payload), eh = evidenceHash(evidence);
    const aid = k('action:' + a.key);
    await q.query(`insert into actions(id,firm_id,matter_id,kind,payload,action_hash,evidence,evidence_hash,trig,rule_version,submitted_by,proposed_by_agent,rationale,status,status_reason,created_at,updated_at)
                   values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pilot-rules@1',$10,$11,$12,$13,$14,$15,$15)`,
      [aid, firm, mid, a.kind, JSON.stringify(a.payload), ah, JSON.stringify(evidence), eh, a.trig, a.submittedBy ? pid(a.submittedBy) : null, a.agent ?? null,
       a.rationale, a.status, a.statusReason ?? null, t.at(a.day, 15)]);
    await audit(q, firm, a.submittedBy ? pid(a.submittedBy) : null, 'action.proposed', 'action', aid, mid, { kind: a.kind, evidence }, t.at(a.day, 15), a.agent);
    for (const [j, ap] of (a.approvals ?? []).entries()) {
      const apid = k(`approval:${a.key}:${j}`);
      await q.query(`insert into approvals(id,firm_id,action_id,approver_id,decision,action_hash,evidence_hash,evidence,note,created_at,superseded_at,superseded_reason)
                     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [apid, firm, aid, pid(ap.by), ap.decision, ah, eh, JSON.stringify(evidence), ap.note ?? null, t.at(ap.day, 16), ap.superseded ? t.at(ap.superseded.day, 16) : null, ap.superseded?.reason ?? null]);
      await audit(q, firm, pid(ap.by), `approval.${ap.decision}`, 'action', aid, mid, { evidence }, t.at(ap.day, 16));
      if (ap.superseded) await audit(q, firm, null, 'approval.superseded', 'approval', apid, mid, { reason: ap.superseded.reason }, t.at(ap.superseded.day, 16), 'invalidation-rule');
    }
    if (a.status === 'invalidated') await audit(q, firm, null, 'action.invalidated', 'action', aid, mid, { reason: a.statusReason }, t.at(a.day + 3, 16), 'invalidation-rule');
  }
  for (const inv of m.invoices ?? []) {
    const iid = k('invoice:' + inv.number);
    await q.query(`insert into invoices(id,firm_id,matter_id,number,amount_cents,currency,description,status,created_at) values ($1,$2,$3,$4,$5,'USD',$6,$7,$8)`,
      [iid, firm, mid, inv.number, inv.amount, inv.description, inv.status, t.at(inv.day)]);
    await audit(q, firm, null, 'invoice.sent', 'invoice', iid, mid, { number: inv.number, amount_cents: inv.amount }, t.at(inv.day));
    if (inv.payment) {
      const p = inv.payment;
      await q.query(`insert into payments(id,firm_id,invoice_id,provider,mode,external_ref,amount_cents,currency,status,verified_by,verified_at,created_at)
                     values ($1,$2,$3,'payments',$4,$5,$6,'USD',$7,$8,$9,$10)`,
        [k('payment:' + p.ref), firm, iid, p.mode, p.ref, inv.amount, p.status, p.verifiedBy ? pid(p.verifiedBy) : null, p.verifiedBy ? t.at(p.day) : null, t.at(p.day)]);
      await audit(q, firm, p.verifiedBy ? pid(p.verifiedBy) : null, p.status === 'reported' ? 'payment.reported' : 'payment.simulated_verification', 'payment', k('payment:' + p.ref), mid,
        { mode: p.mode, note: 'mock provider; not confirmation' }, t.at(p.day), p.verifiedBy ? undefined : 'payments-provider (mock)');
    }
  }
  for (const [i, e] of (m.envelopes ?? []).entries()) {
    await q.query(`insert into signing_envelopes(id,firm_id,matter_id,document_id,revision,provider,mode,provider_ref,signers,status,evidence,sent_by,created_at,completed_at)
                   values ($1,$2,$3,$4,$5,'signing','mock',$6,$7,$8,$9,$10,$11,$11)`,
      [k('envelope:' + i), firm, mid, docIds[e.doc], e.rev, `mock-env-seed-${m.key}-${i}`, e.signers, e.status,
       JSON.stringify({ signers: e.signers, simulated: true, note: 'mock signing provider: not provider confirmation' }), pid('ava'), t.at(e.day, 14)]);
  }
  for (const [i, tr] of (m.trust ?? []).entries()) {
    await q.query('insert into trust_snapshots(id,firm_id,matter_id,authority,balance_cents,as_of,mode) values ($1,$2,$3,$4,$5,$6,$7)',
      [k('trust:' + i), firm, mid, tr.authority, tr.balance, t.at(tr.day), 'mock']);
  }
  if (m.closedDay != null) await audit(q, firm, null, 'matter.closed', 'matter', mid, mid, {}, t.at(m.closedDay));
}

export const ids = { firm: fid, person: pid, matter: (key: string) => seedId('matter:' + key) };
