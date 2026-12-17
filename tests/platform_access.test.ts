import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { migrate, type Db } from '../src/db/client.ts';
import { freshDb } from './helpers.ts';
import { canSignUp, bindPlatformIdentity, platformSessionValid } from '../src/auth/platform_access.ts';
import type { VerifiedIdentity } from '../src/auth/provider.ts';

let db: Db;
const provider = 'supabase:https://access-test.supabase.example';
before(async () => { db = await freshDb(); await migrate(db); });
after(async () => { await db?.close(); });
function identity(email: string, overrides: Partial<VerifiedIdentity> = {}): VerifiedIdentity {
  return { provider, subject: randomUUID(), email, emailVerified: true, name: 'Untrusted account name', ...overrides };
}
async function approve(email: string, source = provider) {
  const [row] = await db.admin.query<{ id: string }>(`insert into platform_access_approvals(provider, email_norm, display_name, expires_at)
    values ($1, $2, 'Approved Platform Operator', now() + interval '7 days') returning id`, [source, email]);
  return row.id;
}
const count = async (table: string) => Number((await db.admin.query(`select count(*) n from ${table}`))[0].n);

test('signup requires an exact provider and email with a pending unexpired owner approval', async () => {
  const email = 'pending@access.example';
  assert.equal(await canSignUp(db, provider, email), false);
  const approval = await approve(email);
  assert.equal(await canSignUp(db, provider, ' Pending@Access.Example '), true);
  assert.equal(await canSignUp(db, 'supabase:https://other.supabase.example', email), false);
  assert.equal(await canSignUp(db, provider, 'other@access.example'), false);
  assert.equal(await canSignUp(db, 'mock', email), false);
  assert.equal(await canSignUp(db, provider, 'not-an-email'), false);
  await db.admin.query(`update platform_access_approvals set expires_at = now() - interval '1 second' where id = $1`, [approval]);
  assert.equal(await canSignUp(db, provider, email), false);
  await db.admin.query(`update platform_access_approvals set expires_at = now() + interval '1 day', revoked_at = now() where id = $1`, [approval]);
  assert.equal(await canSignUp(db, provider, email), false);
});

test('verified subject binds once, uses the owner name and creates no MFA factor or session', async () => {
  const email = 'verified@access.example', id = identity(email);
  const approval = await approve(email);
  const pid = await bindPlatformIdentity(db, id);
  assert.ok(pid);
  assert.equal(await bindPlatformIdentity(db, id), pid);
  assert.equal(await platformSessionValid(db, pid, provider), true);
  assert.equal(await platformSessionValid(db, pid, 'supabase:https://other.supabase.example'), false);
  assert.equal(await canSignUp(db, provider, email), false, 'consumed approval cannot authorize another signup');
  const [person] = await db.admin.query('select display_name from persons where id = $1', [pid]);
  assert.equal(person.display_name, 'Approved Platform Operator');
  const [bound] = await db.admin.query('select bound_person, bound_subject, bound_at from platform_access_approvals where id = $1', [approval]);
  assert.equal(bound.bound_person, pid);
  assert.equal(bound.bound_subject, id.subject);
  assert.ok(bound.bound_at);
  assert.equal(await count('auth_sessions'), 0);
  assert.equal(await count('mfa_factors'), 0);
  await db.admin.query(`update platform_access_approvals set expires_at = now() - interval '1 day' where id = $1`, [approval]);
  assert.equal(await bindPlatformIdentity(db, id), pid, 'signup expiry does not expire an already authorized identity');
});

test('unverified accounts, user metadata, a new subject and another provider cannot claim an approval', async () => {
  const email = 'guarded@access.example', id = identity(email);
  await approve(email);
  const forged = { ...id, emailVerified: false, user_metadata: { role: 'platform_admin' }, app_metadata: { role: 'platform_admin' } };
  const before = await count('persons');
  assert.equal(await bindPlatformIdentity(db, forged), null);
  assert.equal(await bindPlatformIdentity(db, { ...id, provider: 'mock' }), null);
  assert.equal(await bindPlatformIdentity(db, { ...id, provider: 'supabase:https://other.supabase.example' }), null);
  assert.equal(await bindPlatformIdentity(db, { ...id, subject: '' }), null);
  assert.equal(await bindPlatformIdentity(db, { ...id, email: 'unapproved@access.example' }), null);
  assert.equal(await count('persons'), before);
  const pid = await bindPlatformIdentity(db, id);
  assert.ok(pid);
  assert.equal(await bindPlatformIdentity(db, identity(email)), null, 'same verified email cannot replace the bound subject');
});

test('an existing person with a different identity is not linked by matching email', async () => {
  const email = 'existing@access.example', pid = randomUUID(), id = identity(email);
  await db.admin.query('insert into persons(id, display_name, email) values ($1, $2, $3)', [pid, 'Existing Person', email]);
  await db.admin.query(`insert into identities(id, person_id, provider, subject, email) values ($1, $2, 'mock', 'existing-subject', $3)`, [randomUUID(), pid, email]);
  await approve(email);
  assert.equal(await bindPlatformIdentity(db, id), null);
  assert.equal(await platformSessionValid(db, pid), false);
  assert.equal((await db.admin.query('select * from platform_staff where person_id = $1', [pid])).length, 0);
  assert.equal((await db.admin.query('select * from identities where provider = $1 and subject = $2', [provider, id.subject])).length, 0);
});

test('revoked staff grants cannot be resurrected by pending or consumed approvals', async () => {
  const email = 'revoked-pending@access.example', pid = randomUUID(), id = identity(email);
  await db.admin.query('insert into persons(id, display_name, email) values ($1, $2, $3)', [pid, 'Revoked Person', email]);
  await db.admin.query(`insert into platform_staff(person_id, role, revoked_at) values ($1, 'platform_admin', now())`, [pid]);
  await approve(email);
  assert.equal(await bindPlatformIdentity(db, id), null);
  assert.equal((await db.admin.query('select bound_at from platform_access_approvals where email_norm = $1', [email]))[0].bound_at, null);
  const active = identity('revoked-bound@access.example');
  await approve(active.email);
  const activePid = await bindPlatformIdentity(db, active);
  assert.ok(activePid);
  await db.admin.query('update platform_staff set revoked_at = now() where person_id = $1', [activePid]);
  assert.equal(await bindPlatformIdentity(db, active), null);
  assert.equal(await platformSessionValid(db, activePid), false);
  assert.ok((await db.admin.query('select revoked_at from platform_staff where person_id = $1', [activePid]))[0].revoked_at);
});

test('approval revocation or authoritative email drift invalidates login and existing platform access', async () => {
  const id = identity('approval-revoke@access.example'), approval = await approve(id.email);
  const pid = await bindPlatformIdentity(db, id);
  assert.ok(pid);
  await db.admin.query('update platform_access_approvals set revoked_at = now() where id = $1', [approval]);
  assert.equal(await bindPlatformIdentity(db, id), null);
  assert.equal(await platformSessionValid(db, pid), false);
  const changed = identity('email-drift@access.example');
  await approve(changed.email);
  const changedPid = await bindPlatformIdentity(db, changed);
  assert.ok(changedPid);
  assert.equal(await bindPlatformIdentity(db, { ...changed, email: 'different@access.example' }), null);
  await db.admin.query('update persons set email = $2 where id = $1', [changedPid, 'changed-record@access.example']);
  assert.equal(await bindPlatformIdentity(db, changed), null);
  assert.equal(await platformSessionValid(db, changedPid), false);
});

test('concurrent identical and competing subjects produce one binding with no partial person or grant', async () => {
  const id = identity('concurrent@access.example');
  await approve(id.email);
  const beforePersons = await count('persons'), beforeStaff = await count('platform_staff');
  const results = await Promise.all([bindPlatformIdentity(db, id), bindPlatformIdentity(db, id), bindPlatformIdentity(db, identity(id.email))]);
  assert.ok(results[0]);
  assert.equal(results[1], results[0]);
  assert.equal(results[2], null);
  assert.equal(await count('persons'), beforePersons + 1);
  assert.equal(await count('platform_staff'), beforeStaff + 1);
  const first = identity('shared-subject-a@access.example'), second = { ...first, email: 'shared-subject-b@access.example' };
  await approve(first.email); await approve(second.email);
  const pre = await count('persons');
  const competing = await Promise.all([bindPlatformIdentity(db, first), bindPlatformIdentity(db, second)]);
  assert.equal(competing.filter(Boolean).length, 1);
  assert.equal(await count('persons'), pre + 1, 'failed binding rolls back a newly inserted person');
});

test('application role cannot inspect, write or execute owner approval binding', async () => {
  await assert.rejects(db.tx({ firmId: null }, q => q.query('select * from platform_access_approvals')), /permission denied/i);
  await assert.rejects(db.tx({ firmId: null }, q => q.query(`insert into platform_access_approvals(provider, email_norm, display_name, expires_at) values ($1, 'forged@access.example', 'Forged', now())`, [provider])), /permission denied/i);
  await assert.rejects(db.tx({ firmId: null }, q => q.query('select platform_access_bind($1, $2, $3)', [provider, randomUUID(), 'verified@access.example'])), /permission denied/i);
});
