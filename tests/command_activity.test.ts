import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { as, firm, matter, person, world, type World } from './helpers.ts';
import { commandActivity } from '../src/workspaces/command_activity.ts';
import { Forbidden, inbox, markInboxRead, matterWorkspace } from '../src/workspaces/read.ts';
import { inviteClient, revokeGrant } from '../src/portal/portal.ts';
import { inboxView } from '../src/http/views.ts';

let w: World;
before(async () => { w = await world(); });
after(async () => { await w.db.close(); });
const feed = (who: string, tenant = 'juniper') => as(w, who, commandActivity, tenant);
const notify = async (recipient: string, key: string | null, body: string, urgent = false) =>
  (await w.db.admin.query(`insert into notifications(id, firm_id, recipient_id, matter_id, body, urgent)
    values (gen_random_uuid(), $1, $2, $3, $4, $5) returning id`,
  [firm('juniper'), person(recipient), key && matter(key), body, urgent]))[0].id;

test('activity labels use actual matter timeline IDs, hide audit payloads, and distinguish candidate from verified', async () => {
  const actions = ['document.uploaded', 'document.revised', 'task.assigned', 'task.completed', 'action.proposed',
    'approval.approve', 'approval.return', 'approval.reject', 'deadline.verified', 'deadline.invalidated',
    'deadline.completed', 'portal.upload_received', 'portal.message_received', 'matter.access_revoked',
    'deadline.proposed', 'unlisted.type'];
  const inserted = await w.db.admin.query(`insert into audit_events(firm_id, action, subject_type, subject_id, matter_id, data)
    select $1, action, 'item', 'private-id', $2, '{"note":"private-text"}' from unnest($3::text[]) action returning id, action`,
  [firm('juniper'), matter('m1004'), actions]);
  const { activity } = await feed('lee');
  const timeline = (await as(w, 'lee', q => matterWorkspace(q, matter('m1004'))))!.timeline;
  const kinds = ['document', 'document', 'task', 'task', 'approval', 'approval', 'approval', 'approval',
    'deadline', 'deadline', 'deadline', 'portal', 'portal', 'security'];
  for (const row of inserted) {
    const event = activity.find(e => e.id === String(row.id));
    assert.equal(event?.kind, kinds[actions.indexOf(row.action)], row.action);
    assert.ok(timeline.some(e => String(e.id) === String(row.id) && e.action === row.action));
  }
  assert.equal(activity.find(e => e.id === String(inserted.find(r => r.action === 'deadline.verified')!.id))?.label, 'Deadline verified');
  assert.doesNotMatch(JSON.stringify(activity), /private-text|private-id|@/);
  assert.deepEqual(activity.map(e => e.at), activity.map(e => e.at).sort().reverse());
});

test('alerts use pending inbox rows, exact unread count, safe previews and the same revocation wall as the nav count', async () => {
  const restricted = matter('m1007');
  const hidden = await notify('dana', 'm1007', 'Reminder: Whitaker private-title');
  const mine = await notify('dana', 'm1004', 'A task was assigned to you.');
  await notify('lee', 'm1004', 'Private text for another recipient');
  const alert = await notify('dana', 'm1004', 'Escalation: Candidate deadline unverified over 12h: private-title', true);
  let data = await feed('dana');
  assert.equal(data.unread, 2);
  assert.deepEqual(data.alerts.map(n => n.id), [alert, mine]);
  assert.deepEqual(data.alerts.map(n => n.label), ['Candidate awaiting verification', 'Task assigned to you']);
  assert.equal(await as(w, 'dana', async (_, a) => a.unread), 2);
  assert.equal(await as(w, 'dana', (q, a) => markInboxRead(q, a, hidden)), 0);
  assert.equal(await as(w, 'lee', (q, a) => markInboxRead(q, a, mine)), 0);
  const [grant] = await w.db.admin.query(`insert into matter_grants(id,firm_id,matter_id,person_id,granted_by,reason)
    values (gen_random_uuid(),$1,$2,$3,$4,'Synthetic review') returning id`,
  [firm('juniper'), restricted, person('dana'), person('sam')]);
  data = await feed('dana');
  assert.equal(data.unread, 3);
  assert.equal(data.alerts.find(n => n.id === hidden)?.number, null);
  assert.doesNotMatch(JSON.stringify(data), /Whitaker|private-title|another recipient/);
  assert.doesNotMatch(JSON.stringify((await as(w, 'dana', inbox)).find(n => n.id === hidden)), /Whitaker|private-title/);
  await w.db.admin.query('update matter_grants set revoked_at = now(), revoked_by = $2 where id = $1', [grant.id, person('sam')]);
  data = await feed('dana');
  assert.equal(data.unread, 2);
  assert.ok([...data.alerts, ...data.activity].every(e => e.matterId !== restricted));
  assert.equal(await as(w, 'dana', (q, a) => markInboxRead(q, a)), 2);
  assert.deepEqual((await feed('dana')).alerts, []);
  assert.equal(await as(w, 'dana', async (_, a) => a.unread), 0);
});

test('firm, restricted, portal and administration activity stays inside current staff permissions', async () => {
  await w.db.admin.query(`insert into audit_events(firm_id, action, subject_type, subject_id, matter_id) values
    ($1,'document.uploaded','document','sample',$2), ($1,'role.revoked','person','private',null),
    ($1,'portal.message_received','portal_message','sample',$3), ($4,'task.assigned','task','sample',$5)`,
  [firm('juniper'), matter('m1007'), matter('m1001'), firm('cedar'), matter('m2001')]);
  await notify('jordan', 'm1001', 'Client portal: new client message on M-1001');
  await notify('rosa', null, 'A payment dispute was opened. Review it in billing.');
  for (const who of ['dana', 'priya', 'sam', 'ava', 'jordan', 'rosa']) {
    const { activity, alerts } = await feed(who);
    assert.ok(!activity.some(e => e.number === 'C-2001'));
    assert.equal(activity.some(e => e.matterId === matter('m1007')), ['sam', 'ava'].includes(who), who);
    assert.equal(activity.some(e => e.label === 'Staff role revoked'), ['dana', 'priya'].includes(who), who);
    if (who === 'jordan') {
      assert.equal(alerts.length, 0);
      assert.ok(activity.length && activity.every(e => e.kind !== 'portal'));
    }
    if (who === 'rosa') {
      assert.deepEqual(activity, []);
      assert.equal(alerts[0].label, 'Review payment dispute in billing');
    }
  }
  const cedar = await feed('hank', 'cedar');
  assert.ok(cedar.activity.length && cedar.activity.every(e => e.number === 'C-2001'));
  assert.equal(cedar.alerts.length, 0);
  const owner = await as(w, 'dana', async (_, a) => a);
  await assert.rejects(as(w, 'lee', q => commandActivity(q, owner)), Forbidden);
  await assert.rejects(as(w, 'dana', (q, a) => commandActivity(q, { ...a, roles: [] })), Forbidden);
  await assert.rejects(as(w, 'dana', (q, a) => commandActivity(q, { ...a, firmId: firm('cedar') })), Forbidden);
});

test('client sign-in is shown only during a grant, consistently with the matter timeline', async () => {
  const mid = matter('m1004');
  const grant = await as(w, 'lee', (q, a) => inviteClient(q, a, mid,
    { email: 'inbox@client.example', scopes: ['messages'] }, 'https://example.com'));
  await as(w, 'lee', (q, a) => revokeGrant(q, a, grant.grantId));
  await w.db.admin.query(`insert into audit_events(firm_id, action, subject_type, subject_id, at)
    select g.firm_id, 'portal.signed_in', 'portal_account', g.account_id::text, t
    from portal_grants g, lateral unnest(array[g.granted_at - interval '1 hour', g.granted_at, g.revoked_at]) t
    where g.id = $1`, [grant.grantId]);
  const visible = (await feed('lee')).activity.filter(e => e.label === 'Client signed in');
  const history = (await as(w, 'lee', q => matterWorkspace(q, mid)))!.timeline.filter(e => e.action === 'portal.signed_in');
  assert.equal(visible.length, 1);
  assert.deepEqual(visible.map(e => e.id), history.map(e => String(e.id)));
  assert.doesNotMatch(JSON.stringify(visible), /inbox@|client.example/);
});

test('limited previews never undercount the inbox', async () => {
  await w.db.admin.query(`insert into notifications(id, firm_id, recipient_id, body)
    select gen_random_uuid(), $1, $2, 'private title' from generate_series(1, 53)`, [firm('juniper'), person('ava')]);
  const { alerts, unread } = await feed('ava');
  assert.equal(unread, 53);
  assert.equal(alerts.length, 50);
  assert.ok(alerts.every(e => e.label === 'New notification'));
  assert.match(inboxView(await as(w, 'ava', inbox), 'synthetic').__html, /53 unread/);
});
