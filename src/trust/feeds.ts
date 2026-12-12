// Bank feeds (G15, migration 026): the bank's recent activity between statements, so a trust approver sees
// unrecorded items early. Feed lines are evidence, never a ledger: nothing here posts, clears held funds, stands
// in for a statement or closes a period. A mock feed's lines are synthetic and labelled so; a mock result is
// never a bank confirmation. No live provider is selected: `FIDO_BANK_FEED_MODE=live` is refused (preflight and
// here), and a live adapter is written only against a selected provider's verified contract.
import type { Q } from '../db/client.ts';
import { newId } from '../core/ids.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { TrustError } from './ledger.ts';

export type FeedTxn = { id: string; postedOn: string; amountCents: number; description: string; pending: boolean };
export type FeedPage = { added: FeedTxn[]; modified: FeedTxn[]; removed: string[]; nextCursor: string; hasMore: boolean };
export interface BankFeedProvider {
  name: 'mock';
  mode: 'mock';
  /** One page of changes since `cursor` (null = from the start). Throws on failure; retryable errors set `retryable`. */
  page(feed: { id: string; bankAccountId: string; connectedOn: string }, cursor: string | null): Promise<FeedPage>;
}
export class FeedError extends Error { retryable: boolean; constructor(m: string, retryable = false) { super(m); this.retryable = retryable; } }

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/** Synthetic, deterministic activity, dated from the day the feed was connected. Page 1: three lines, one
 *  pending. Page 2: the pending line posts (modified) and a duplicate the bank withdrew is removed. Then quiet. */
export const mockFeed: BankFeedProvider = {
  name: 'mock', mode: 'mock',
  async page(feed, cursor) {
    const d = (n: number) => addDays(feed.connectedOn, n), id = (k: string) => `mock-${feed.bankAccountId.slice(0, 8)}-${k}`;
    if (cursor === null) return { added: [
      { id: id('1'), postedOn: d(-3), amountCents: 2500_00, description: 'Incoming wire (synthetic mock line)', pending: false },
      { id: id('2'), postedOn: d(-2), amountCents: -15_00, description: 'Bank service charge (synthetic mock line)', pending: false },
      { id: id('3'), postedOn: d(-1), amountCents: 400_00, description: 'Mobile deposit (synthetic mock line)', pending: true },
      { id: id('4'), postedOn: d(-1), amountCents: 400_00, description: 'Mobile deposit (synthetic mock line, duplicate)', pending: true },
    ], modified: [], removed: [], nextCursor: 'mock:1', hasMore: true };
    if (cursor === 'mock:1') return { added: [], modified: [{ id: id('3'), postedOn: d(0), amountCents: 400_00, description: 'Mobile deposit (synthetic mock line)', pending: false }],
      removed: [id('4')], nextCursor: 'mock:2', hasMore: false };
    return { added: [], modified: [], removed: [], nextCursor: cursor, hasMore: false };
  },
};

export function feedProvider(env: NodeJS.ProcessEnv = process.env): BankFeedProvider {
  const mode = env.FIDO_BANK_FEED_MODE ?? 'mock';
  if (mode === 'mock') return mockFeed;
  throw Object.assign(new Error('No bank-feed provider is selected: live bank feeds stay disabled (release gate: provider selection, contract verification, credentials, certification).'), { status: 409 });
}

const staff = async (q: Q, a: Actor) => {
  if (!(await q.query<{ ok: boolean }>('select trust_staff($1) ok', [a.id]))[0].ok) throw new Forbidden('Bank feeds need a trust approver role (by default owner or finance).');
};
async function audit(q: Q, a: Actor, action: string, subject: string, data: object) {
  await q.query(`insert into audit_events(firm_id, actor_person, action, subject_type, subject_id, data) values (app_firm(), $1, $2, 'trust', $3, $4)`, [a.id, action, subject, data]);
}

/** Owner connects a feed to a native account. Mock is the only mode until a provider is selected. */
export async function connectFeed(q: Q, actor: Actor, bankAccountId: string, env: NodeJS.ProcessEnv = process.env) {
  if (!actor.roles.includes('owner')) throw new Forbidden('Only a firm owner connects a bank feed.');
  await staff(q, actor);
  const p = feedProvider(env);
  const [b] = await q.query(`select id, authority from trust_bank_accounts where id = $1`, [bankAccountId]);
  if (!b) throw new TrustError('no_account', 'Trust bank account not found');
  if (b.authority !== 'native') throw new TrustError('authority', 'A feed attaches only to a native trust account');
  const [prior] = await q.query(`select id from trust_bank_feeds where bank_account_id = $1`, [bankAccountId]);
  if (prior) return { id: prior.id as string, duplicate: true };
  const id = newId();
  await q.query(`insert into trust_bank_feeds(id, firm_id, bank_account_id, provider, mode, connected_by) values ($1, app_firm(), $2, $3, $4, $5)`, [id, bankAccountId, p.name, p.mode, actor.id]);
  await audit(q, actor, 'trust.feed_connected', id, { bank_account_id: bankAccountId, provider: p.name, mode: p.mode });
  return { id, duplicate: false };
}

export async function setFeedPaused(q: Q, actor: Actor, feedId: string, paused: boolean) {
  if (!actor.roles.includes('owner')) throw new Forbidden('Only a firm owner pauses or resumes a bank feed.');
  const r = await q.query(`update trust_bank_feeds set status = $2 where id = $1 returning id`, [feedId, paused ? 'paused' : 'active']);
  if (!r.length) throw new Forbidden('Feed not found or not accessible.');
  await audit(q, actor, paused ? 'trust.feed_paused' : 'trust.feed_resumed', feedId, {});
}

const MAX_PAGES = 20, ATTEMPTS = 3;
/** Pulls every page since the stored cursor, then applies them all at once: a failure part-way applies nothing
 *  and leaves the cursor where it was. Bounded retries on retryable errors; each run is recorded once per key. */
export async function syncFeed(q: Q, actor: Actor | null, feedId: string, idempotencyKey: string, o: { provider?: BankFeedProvider; env?: NodeJS.ProcessEnv } = {}) {
  if (actor) await staff(q, actor);
  if (!idempotencyKey || idempotencyKey.length > 200) throw new TrustError('bad_key', 'An idempotency key is required');
  const [f] = await q.query(`select id, bank_account_id, status, cursor, connected_at::date::text connected_on from trust_bank_feeds where id = $1`, [feedId]);
  if (!f) throw new Forbidden('Feed not found or not accessible.');
  const [done] = await q.query(`select status, added, modified, removed, error from trust_feed_syncs where feed_id = $1 and idempotency_key = $2`, [feedId, idempotencyKey]);
  if (done) return { status: done.status as 'ok' | 'failed', added: done.added as number, modified: done.modified as number, removed: done.removed as number, error: done.error as string | null, duplicate: true };
  if (f.status !== 'active') throw new TrustError('feed_paused', 'This feed is paused');
  const p = o.provider ?? feedProvider(o.env);
  const pages: FeedPage[] = [];
  let cursor: string | null = f.cursor, error: string | null = null;
  try {
    for (let n = 0; n < MAX_PAGES; n++) {
      let page: FeedPage | undefined;
      for (let attempt = 1; ; attempt++) {
        try { page = await p.page({ id: f.id, bankAccountId: f.bank_account_id, connectedOn: f.connected_on }, cursor); break; }
        catch (e) { if (!(e instanceof FeedError && e.retryable) || attempt >= ATTEMPTS) throw e; }
      }
      validatePage(page!);
      pages.push(page!);
      cursor = page!.nextCursor;
      if (!page!.hasMore) break;
      if (n === MAX_PAGES - 1) throw new FeedError(`More than ${MAX_PAGES} pages in one sync; run it again`);
    }
  } catch (e) { error = (e as Error).message.slice(0, 300); }

  let added = 0, modified = 0, removed = 0;
  if (!error) {
    for (const pg of pages) {
      for (const t of pg.added) {
        const r = await q.query(`insert into trust_feed_lines(id, firm_id, feed_id, provider_txn_id, posted_on, amount_cents, description, pending, mode)
                                 values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8) on conflict (feed_id, provider_txn_id) do nothing returning id`,
          [newId(), feedId, t.id, t.postedOn, t.amountCents, t.description, t.pending, p.mode]);
        added += r.length;
      }
      for (const t of pg.modified) {
        const r = await q.query(`update trust_feed_lines set posted_on = $3, amount_cents = $4, description = $5, pending = $6, updated_at = now()
                                  where feed_id = $1 and provider_txn_id = $2 and removed_at is null
                                    and (posted_on, amount_cents, description, pending) is distinct from ($3::date, $4::bigint, $5::text, $6::boolean) returning id`,
          [feedId, t.id, t.postedOn, t.amountCents, t.description, t.pending]);
        modified += r.length;
      }
      for (const id of pg.removed) {
        const r = await q.query(`update trust_feed_lines set removed_at = now(), updated_at = now() where feed_id = $1 and provider_txn_id = $2 and removed_at is null returning id`, [feedId, id]);
        removed += r.length;
      }
    }
    await q.query(`update trust_bank_feeds set cursor = $2, last_synced_at = now(), last_status = 'ok', last_error = null where id = $1`, [feedId, cursor]);
  } else {
    await q.query(`update trust_bank_feeds set last_synced_at = now(), last_status = 'failed', last_error = $2 where id = $1`, [feedId, error]);
  }
  await q.query(`insert into trust_feed_syncs(id, firm_id, feed_id, idempotency_key, status, pages, added, modified, removed, cursor_before, cursor_after, error, run_by)
                 values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [newId(), feedId, idempotencyKey, error ? 'failed' : 'ok', pages.length, added, modified, removed, f.cursor, error ? f.cursor : cursor, error, actor?.id ?? null]);
  if (actor) await audit(q, actor, 'trust.feed_synced', feedId, { status: error ? 'failed' : 'ok', added, modified, removed });
  return { status: (error ? 'failed' : 'ok') as 'ok' | 'failed', added, modified, removed, error, duplicate: false };
}

/** A provider's page is untrusted input: shape, dates and whole cents are checked before anything is stored. */
function validatePage(pg: FeedPage) {
  if (!pg || !Array.isArray(pg.added) || !Array.isArray(pg.modified) || !Array.isArray(pg.removed) || typeof pg.nextCursor !== 'string' || pg.nextCursor.length > 500)
    throw new FeedError('The provider returned a page of an unexpected shape');
  for (const t of [...pg.added, ...pg.modified]) {
    if (typeof t.id !== 'string' || !t.id || t.id.length > 120) throw new FeedError('A feed line has no usable id');
    if (!DATE.test(t.postedOn)) throw new FeedError(`Feed line ${t.id.slice(0, 40)} has an invalid date`);
    if (!Number.isSafeInteger(t.amountCents) || t.amountCents === 0) throw new FeedError(`Feed line ${t.id.slice(0, 40)} is not a whole, non-zero number of cents`);
    if (typeof t.description !== 'string' || !t.description.trim()) throw new FeedError(`Feed line ${t.id.slice(0, 40)} has no description`);
    t.description = t.description.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
    if (typeof t.pending !== 'boolean') throw new FeedError(`Feed line ${t.id.slice(0, 40)} has no pending flag`);
  }
  for (const id of pg.removed) if (typeof id !== 'string' || !id || id.length > 120) throw new FeedError('A removed line has no usable id');
}

/** Feeds the caller may see, with recent lines and whether each looks recorded in the ledger. */
export async function feedState(q: Q, actor: Actor, o: { days?: number } = {}) {
  await staff(q, actor);
  const feeds = await q.query(`select f.id, f.bank_account_id, b.name account, f.provider, f.mode, f.status, f.last_synced_at, f.last_status, f.last_error, f.connected_at
      from trust_bank_feeds f join trust_bank_accounts b on b.id = f.bank_account_id order by b.name`);
  const out = [];
  for (const f of feeds) {
    const lines = await q.query(`select fl.id, fl.posted_on::text posted_on, fl.amount_cents::bigint amount_cents, fl.description, fl.pending, fl.mode, s.recorded, s.matter_number
        from trust_feed_lines fl join trust_feed_status($1) s on s.line_id = fl.id
       where fl.posted_on >= current_date - $2::int order by fl.posted_on desc, fl.first_seen_at desc limit 100`, [f.id, o.days ?? 45]);
    const [last] = await q.query(`select status, added, modified, removed, error, run_at from trust_feed_syncs where feed_id = $1 order by run_at desc limit 1`, [f.id]);
    out.push({ id: f.id as string, bankAccountId: f.bank_account_id as string, account: f.account as string, provider: f.provider as string, mode: f.mode as string,
      status: f.status as string, lastSyncedAt: f.last_synced_at, lastStatus: f.last_status as string | null, lastError: f.last_error as string | null, lastSync: last ?? null,
      lines: lines.map(l => ({ id: l.id as string, postedOn: l.posted_on as string, amountCents: Number(l.amount_cents), description: l.description as string, pending: !!l.pending,
        mode: l.mode as string, recorded: !!l.recorded, matter: l.matter_number as string | null })),
      unrecorded: lines.filter(l => !l.recorded && !l.pending).length });
  }
  return out;
}
