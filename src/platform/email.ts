// Transactional email provider contract. `mock` records the rendered message in
// mock_provider_state (a simulated external inbox) and is labeled as simulated everywhere;
// `live` needs a configured provider, and none is selected yet, so live mode refuses to start.
// No marketing email is ever sent by this module.
import type { Db } from '../db/client.ts';
import { resendEmail } from '../providers/adapters.ts';

export type Message = { kind: 'waitlist_verify' | 'staff_invitation' | 'client_invoice' | 'portal_invitation' | 'demo_scheduled' | 'demo_review'; to: string; subject: string; text: string; idempotencyKey: string };
export interface EmailProvider { mode: 'mock' | 'live'; send(db: Db, m: Message): Promise<void> }

const mock: EmailProvider = {
  mode: 'mock',
  async send(db, m) {
    await db.admin.query(`insert into mock_provider_state(provider, idempotency_key, data) values ('email', $1, $2) on conflict do nothing`,
      [m.idempotencyKey, JSON.stringify({ to: m.to, subject: m.subject, text: m.text, kind: m.kind })]);
  },
};

export function emailProvider(): EmailProvider {
  const mode = process.env.FIDO_EMAIL_MODE ?? 'mock';
  if (mode === 'mock') return mock;
  if (mode === 'live') return resendEmail();  // refuses unless approved in FIDO_LIVE_PROVIDERS and configured
  throw new Error(`FIDO_EMAIL_MODE=${mode}: unknown mode.`);
}

/** Send once per idempotency key and record the outcome. Never throws to the caller. */
export async function deliver(db: Db, m: Message, provider = emailProvider()): Promise<'sent' | 'failed' | 'duplicate'> {
  const [row] = await db.admin.query(`insert into platform_messages(id, kind, recipient, mode, status, idempotency_key)
      values (gen_random_uuid(), $1, $2, $3, 'failed', $4) on conflict (idempotency_key) do nothing returning id`,
    [m.kind, m.to, provider.mode, m.idempotencyKey]);
  if (!row) return 'duplicate';
  try {
    await provider.send(db, m);
    await db.admin.query(`update platform_messages set status = 'sent' where id = $1`, [row.id]);
    return 'sent';
  } catch (e) {
    await db.admin.query(`update platform_messages set error = $2 where id = $1`, [row.id, String((e as Error).message).slice(0, 300)]);
    return 'failed';
  }
}

/** Test/demo helper: the latest simulated message to an address (mock inbox only). */
export async function mockInbox(db: Db, to: string) {
  return db.admin.query<{ data: { to: string; subject: string; text: string; kind: string } }>(
    `select data from mock_provider_state where provider = 'email' and data->>'to' = $1 order by created_at desc`, [to.toLowerCase()]);
}
