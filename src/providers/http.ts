// B13 provider HTTP client: bounded retries with backoff on network errors, 408, 429 and 5xx (Retry-After
// honoured, capped); other 4xx never retried. Writes carry an idempotency key so a retry after an uncertain
// outcome (timeout after send) returns the provider's original result instead of acting twice.
import { outbound } from '../core/trace.ts';
export class ProviderError extends Error {
  status: number | null; retryable: boolean; uncertain: boolean;
  constructor(message: string, status: number | null, retryable: boolean, uncertain = false) { super(message); this.status = status; this.retryable = retryable; this.uncertain = uncertain; }
}
export type ReqOpts = { method?: string; headers?: Record<string, string>; body?: string; idempotencyKey?: string; retries?: number; baseDelayMs?: number; timeoutMs?: number; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> };
const RETRY = new Set([408, 429, 500, 502, 503, 504, 529]);
export async function request(url: string, o: ReqOpts = {}): Promise<{ status: number; json: any; attempts: number }> {
  const f = o.fetchImpl ?? fetch, sleep = o.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
  const max = o.retries ?? 3;
  let last: ProviderError | null = null;
  for (let attempt = 1; attempt <= max + 1; attempt++) {
    let res: Response;
    try {
      res = await f(url, { method: o.method ?? 'GET', body: o.body, signal: AbortSignal.timeout(o.timeoutMs ?? 15_000),
        headers: { traceparent: outbound(), ...o.headers, ...(o.idempotencyKey ? { 'idempotency-key': o.idempotencyKey } : {}) } });
    } catch (e) {
      // The request may have reached the provider: only safe to repeat with an idempotency key.
      last = new ProviderError(`network: ${(e as Error).message}`, null, true, true);
      if (o.method && o.method !== 'GET' && !o.idempotencyKey) throw last;
      if (attempt <= max) { await sleep(backoff(o, attempt, null)); continue; }
      throw last;
    }
    const text = await res.text();
    let json: any = null; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 500) }; }
    if (res.ok) return { status: res.status, json, attempts: attempt };
    last = new ProviderError(`HTTP ${res.status}: ${(json?.error?.message ?? json?.message ?? text).toString().slice(0, 300)}`, res.status, RETRY.has(res.status));
    if (!last.retryable || attempt > max) throw last;
    await sleep(backoff(o, attempt, res.headers.get('retry-after')));
  }
  throw last!;
}
function backoff(o: ReqOpts, attempt: number, retryAfter: string | null) {
  const ra = retryAfter && /^\d+(\.\d+)?$/.test(retryAfter) ? Number(retryAfter) * 1000 : null;
  return Math.min(ra ?? (o.baseDelayMs ?? 250) * 2 ** (attempt - 1) * (1 + Math.random() * 0.2), 30_000);
}
/** Rotation: a comma-separated list; the first value signs/authenticates, every value verifies. */
export const secretList = (v: string | undefined) => (v ?? '').split(',').map(s => s.trim()).filter(Boolean);
/** Live adapters run only for providers explicitly approved for this environment. Selection stays proposed until then. */
export function liveApproved(name: string, env: NodeJS.ProcessEnv = process.env) { return secretList(env.FIDO_LIVE_PROVIDERS).includes(name); }
export function requireLive(name: string, vars: string[], env: NodeJS.ProcessEnv = process.env) {
  if (!liveApproved(name, env)) throw Object.assign(new Error(`${name}: live mode needs approval (add "${name}" to FIDO_LIVE_PROVIDERS only after the provider is approved and sandbox-certified).`), { status: 409 });
  const missing = vars.filter(v => !env[v]);
  if (missing.length) throw Object.assign(new Error(`${name}: live mode is missing ${missing.join(', ')}.`), { status: 409 });
}
