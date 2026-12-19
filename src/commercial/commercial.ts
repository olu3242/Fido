// B08 commercial readiness: subscription state, seats, usage, firm data export (portability),
// and platform tenant lifecycle. SaaS billing is mock-only and never touches client funds.
import { randomUUID } from 'node:crypto';
import type { Db, Q } from '../db/client.ts';
import type { BlobStore } from '../storage/blob.ts';
import { canonical, sha256 } from '../core/ids.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { Invalid, audit } from '../workflow/commands.ts';

const has = (a: Actor, ...r: string[]) => r.some(x => a.roles.includes(x as any));
const platformErr = (e: unknown) => {
  const m = /platform: (.*)/.exec((e as Error).message);
  return m ? Object.assign(new Error(m[1]), { status: 409 }) : e;
};

export async function subscriptionState(q: Q, a: Actor) {
  if (!has(a, 'owner', 'manager')) throw new Forbidden('Owners and managers see the subscription.');
  const [p] = await q.query(`select fp.*, pl.name, pl.monthly_price_cents, pl.status plan_status, seats_used(app_firm()) seats from firm_plan(app_firm()) fp join plans pl on pl.key = fp.plan_key`);
  return {
    plan: p, billingMode: 'mock' as const,
    usage: await q.query(`select metric, quantity, period::text period from usage_events where firm_id = app_firm() order by period desc, metric limit 20`),
    exports: await q.query(`select id, created_at, sha256, manifest->'counts' counts, manifest->'excluded' excluded from firm_exports order by created_at desc limit 10`),
    events: await q.query(`select kind, data, at from subscription_events order by at desc limit 10`),
  };
}

/**
 * Owner export for portability or offboarding. Everything the owner can see, as JSON, with
 * document revisions included (base64) and a manifest of counts and section hashes. Never
 * includes identities, MFA factors, sessions, tokens or secrets. Restricted matters the owner is
 * not on are excluded and counted; a member of that wall exports them.
 */
export async function exportFirm(q: Q, blobs: BlobStore, a: Actor) {
  if (!has(a, 'owner')) throw new Forbidden('Owners export firm data.');
  const sections: Record<string, any[]> = {
    firm: await q.query(`select id, name, environment, status, timezone, jurisdiction, created_at from firms where id = app_firm()`),
    offices: await q.query(`select * from offices`),
    people: await q.query(`select p.id, p.display_name, p.email, m.status, array(select r.role from role_grants r where r.person_id = p.id and r.firm_id = m.firm_id and r.revoked_at is null) roles
      from memberships m join persons p on p.id = m.person_id where m.firm_id = app_firm()`),
    clients: await q.query(`select c.* from clients c where exists (select 1 from matters m where m.client_id = c.id)`),
    matters: await q.query(`select * from matters order by number`),
    practice_catalog: await q.query(`select * from practice_catalog order by key`),
    workflow_templates: await q.query(`select * from workflow_templates order by key,version`),
    matter_practice_data: await q.query(`select * from matter_practice_data`),
    practice_records: await q.query(`select * from practice_records`),
    practice_field_values: await q.query(`select * from practice_field_values`),
    practice_relationships: await q.query(`select * from practice_relationships`),
    assignments: await q.query(`select x.* from matter_assignments x join matters m on m.id = x.matter_id`),
    tasks: await q.query(`select * from tasks`),
    deadlines: await q.query(`select * from deadlines`),
    notes: await q.query(`select * from matter_notes`),
    documents: await q.query(`select d.* from documents d`),
    invoices: await q.query(`select * from invoices`),
    invoice_lines: await q.query(`select * from invoice_lines`),
    payments: await q.query(`select * from payments`),
    time_entries: await q.query(`select * from time_entries`),
    expenses: await q.query(`select * from expenses`),
    portal_accounts: await q.query(`select id, client_id, email, display_name, status, created_at from portal_accounts`),
    portal_uploads: await q.query(`select id, matter_id, account_id, filename, content_type, size_bytes, sha256, status, reason, document_id, revision, created_at, decided_at from portal_uploads`),
    audit: await q.query(`select id, actor_person, actor_agent, action, subject_type, subject_id, matter_id, data, at from audit_events order by id`),
  };
  const revisions = await q.query(`select r.document_id, r.revision, r.storage_key, r.sha256, r.content_type from document_revisions r join documents d on d.id = r.document_id where d.purged_at is null`);
  sections.document_revisions = [];
  for (const r of revisions) {
    const bytes = await blobs.get(a.firmId, r.storage_key);
    if (sha256(bytes) !== r.sha256) throw Object.assign(new Error(`Stored revision ${r.document_id}#${r.revision} failed its integrity check.`), { status: 409 });
    sections.document_revisions.push({ document_id: r.document_id, revision: r.revision, content_type: r.content_type, sha256: r.sha256, base64: bytes.toString('base64') });
  }
  const [{ hidden }] = await q.query(`select hidden_matter_count() hidden`);
  const manifest = {
    format: 'fido-export/1', created_at: new Date().toISOString(), firm: a.firmId, by: a.id, synthetic: true,
    counts: Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, v.length])),
    hashes: Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, sha256(canonical(v))])),
    excluded: { restricted_matters_not_visible: hidden, never_exported: ['identities', 'mfa factors', 'sessions', 'tokens', 'secrets'] },
    note: 'Trust ledgers are exported from Trust accounting (CSV) by a trust approver.',
  };
  const body = JSON.stringify({ manifest, sections });
  const id = randomUUID();
  const digest = sha256(body);
  await q.query(`insert into firm_exports(id, firm_id, requested_by, manifest, sha256) values ($1, app_firm(), $2, $3, $4)`, [id, a.id, JSON.stringify(manifest), digest]);
  await audit(q, a, 'firm.exported', 'firm', a.firmId, null, { export: id, sha256: digest, counts: manifest.counts, excluded: manifest.excluded.restricted_matters_not_visible });
  return { id, body, sha256: digest, manifest };
}

// ---------- platform (no firm membership; metadata only) ----------
const pctx = (personId: string) => ({ firmId: null, personId });
export const tenants = (db: Db, personId: string) => db.tx(pctx(personId), q => q.query(`select * from platform_tenants()`));
export async function setTenantStatus(db: Db, personId: string, firmId: string, status: string, reason: string) {
  try { await db.tx(pctx(personId), q => q.query(`select platform_set_firm_status($1, $2, $3)`, [firmId, status, reason.trim()])); }
  catch (e) { throw platformErr(e); }
}
export async function setPlan(db: Db, personId: string, firmId: string, plan: string, status: string, trialDays: number) {
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 120) throw new Invalid('Trial length is 0–120 days.');
  try { await db.tx(pctx(personId), q => q.query(`select platform_set_plan($1, $2, $3, $4)`, [firmId, plan, status, trialDays])); }
  catch (e) { throw platformErr(e); }
}
/** Daily usage snapshot (worker). Counts only. */
export const recordUsage = (db: Db, period: string) => db.admin.query(`select record_usage($1) n`, [period]);
