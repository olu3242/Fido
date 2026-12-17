// Transactional email provider contract. `mock` records the rendered message in
// mock_provider_state (a simulated external inbox) and is labeled as simulated everywhere;
// `live` needs a configured provider, and none is selected yet, so live mode refuses to start.
// No marketing email is ever sent by this module.
import type { Db } from '../db/client.ts';
import { resendEmail } from '../providers/adapters.ts';
import { randomUUID } from 'node:crypto';
import { seal, unseal } from '../core/secrets.ts';
import { ProviderError } from '../providers/http.ts';
import { emailAddress } from './email_config.ts';

export type Message = { kind: 'waitlist_verify' | 'staff_invitation' | 'client_invoice' | 'portal_invitation' | 'demo_scheduled' | 'demo_review'; to: string; subject: string; text: string; html?: string; preheader?: string; replyTo?: string; leadId?: string; idempotencyKey: string };
export interface EmailProvider { mode: 'mock' | 'live'; identity?: string; send(db: Db, m: Message): Promise<void | { id: string }> }
class SuppressedEmail extends Error {}

const mock: EmailProvider = {
  mode: 'mock',
  async send(db, m) {
    // Lock the same lead that retention/withdrawal updates before writing simulated body content.
    // A send paused after its earlier permission check cannot recreate a purged inbox message.
    const written = await db.admin.query(`with contact as materialized (
        select id from waitlist_registrations where id=$3 and purged_at is null and contact_consent_at is not null
          and status not in ('declined','withdrawn','unsubscribed') for update
      ) insert into mock_provider_state(provider,idempotency_key,data)
      select 'email',$1,$2 where ($3::uuid is null or exists(select 1 from contact))
        and exists(select 1 from platform_messages where idempotency_key=$1 and payload_enc is not null
          and recipient<>'' and lease_token is not null)
      on conflict do nothing returning idempotency_key`,
      [m.idempotencyKey, JSON.stringify({ to: m.to, subject: m.subject, text: m.text, html: m.html, preheader: m.preheader, replyTo: m.replyTo, kind: m.kind, simulated: true }),m.leadId??null]);
    if (!written.length) {
      const [prior] = await db.admin.query(`select 1 from mock_provider_state where provider='email' and idempotency_key=$1
        and coalesce(data->>'redacted','false')<>'true'`,[m.idempotencyKey]);
      if (!prior) throw new SuppressedEmail();
    }
  },
};

export function emailProvider(): EmailProvider {
  const mode = process.env.FIDO_EMAIL_MODE ?? 'mock';
  if (mode === 'mock') return mock;
  if (mode === 'live') return resendEmail();  // refuses unless approved in FIDO_LIVE_PROVIDERS and configured
  throw new Error(`FIDO_EMAIL_MODE=${mode}: unknown mode.`);
}

/** Send once per key. Failed sends retain an encrypted immutable payload for bounded owner retries. */
export async function deliver(db: Db, m: Message, provider = emailProvider()): Promise<'sent' | 'failed' | 'duplicate'> {
  emailAddress(m.to);
  if (m.replyTo) emailAddress(m.replyTo);
  if (!m.text || /[\r\n]/.test(m.subject) || !m.idempotencyKey || m.idempotencyKey.length > 256)
    throw new Error('Invalid transactional message contract.');
  const [row] = await db.admin.query(`insert into platform_messages(id,kind,recipient,mode,status,idempotency_key,payload_enc,lead_id,provider_identity)
      values(gen_random_uuid(),$1,$2,$3,'failed',$4,$5,$6,$7) on conflict(idempotency_key) do nothing returning id`,
    [m.kind,m.to,provider.mode,m.idempotencyKey,seal(JSON.stringify(m),'email:'+m.idempotencyKey),m.leadId??null,provider.identity??provider.mode]);
  if (!row) return 'duplicate';
  return retryFailed(db, m.idempotencyKey, provider);
}

/** Privileged service API only; no public retry route. A replay always uses the first message body. */
export async function retryFailed(db: Db, key: string, provider = emailProvider()): Promise<'sent' | 'failed' | 'duplicate'> {
  const lease = randomUUID();
  const [row] = await db.admin.query(`update platform_messages set lease_token=$2,lease_until=now()+interval '5 minutes',
      last_attempt_at=now(),attempts=attempts+1 where idempotency_key=$1 and status='failed' and payload_enc is not null
      and mode=$3 and provider_identity=$4 and attempts<4 and created_at>now()-interval '23 hours'
      and (lease_until is null or lease_until<now()) returning id,payload_enc,lead_id`,[key,lease,provider.mode,provider.identity??provider.mode]);
  if (!row) return 'duplicate';
  try {
    const m = JSON.parse(unseal(row.payload_enc,'email:'+key)) as Message;
    if (row.lead_id) {
      const [lead] = await db.admin.query(`select status,contact_consent_at,purged_at from waitlist_registrations where id=$1`,[row.lead_id]);
      const reviewRevoked = m.kind === 'demo_review' && process.env.FIDO_DEMO_REVIEW_EMAIL?.trim().toLowerCase() !== m.to.toLowerCase();
      let stale = false;
      if (m.kind==='waitlist_verify') {
        const [valid] = await db.admin.query(`select 1 from waitlist_tokens where registration_id=$1 and purpose='verify'
          and token_hash=$2 and used_at is null and expires_at>now()`,[row.lead_id,key.slice('wl-verify:'.length)]);
        stale=!key.startsWith('wl-verify:') || !valid;
      } else if (m.kind==='demo_scheduled') {
        const [valid] = await db.admin.query(`select 1 from waitlist_demos d join platform_staff s on s.person_id=d.scheduled_by
          and s.revoked_at is null where d.registration_id=$1 and d.id::text=$2 and d.status='scheduled'
          and d.scheduled_for>now()`,[row.lead_id,key.slice('demo:'.length)]);
        stale=!key.startsWith('demo:') || !valid;
      }
      if (!lead || lead.purged_at || !lead.contact_consent_at || ['declined','withdrawn','unsubscribed'].includes(lead.status) || reviewRevoked || stale) {
        await db.admin.query(`update platform_messages set payload_enc=null,lease_token=null,lease_until=null,
          error='Contact permission or review destination is no longer current.' where id=$1 and lease_token=$2`,[row.id,lease]);
        return 'failed';
      }
    }
    const receipt = await provider.send(db, m);
    const completed = await db.admin.query(`update platform_messages set status='sent',payload_enc=null,error=null,lease_token=null,
      lease_until=null,provider_message_id=$3 where id=$1 and lease_token=$2 and payload_enc is not null and recipient<>'' returning id`, [row.id,lease,receipt?.id??null]);
    return completed.length?'sent':'failed';
  } catch (e) {
    // Provider diagnostics can echo message text, tokens or keys; store only a bounded classification.
    const error = e instanceof ProviderError ? `Email provider failed: HTTP ${e.status??'network'}; retryable=${e.retryable}; uncertain=${e.uncertain}.` : 'Email provider send failed.';
    await db.admin.query(`update platform_messages set error=$3,lease_token=null,lease_until=null,
      payload_enc=case when attempts>=4 or $4 then null else payload_enc end where id=$1 and lease_token=$2`,[row.id,lease,error,e instanceof SuppressedEmail]);
    return 'failed';
  }
}

/** Test/demo helper: the latest simulated message to an address (mock inbox only). */
export async function mockInbox(db: Db, to: string) {
  return db.admin.query<{ data: { to: string; subject: string; text: string; html?: string; preheader?: string; replyTo?: string; kind: string; simulated?: boolean } }>(
    `select data from mock_provider_state where provider = 'email' and data->>'to' = $1 order by created_at desc`, [to.toLowerCase()]);
}
