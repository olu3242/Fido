// Startup diagnostics for the serverless entry. A function instance that cannot serve safely stays alive
// (so /healthz answers honestly) but is never ready: /readyz and every application route fail closed with
// 503 and a stable error code. Bodies carry codes only; logs carry codes plus variable names, never values.
import type { IncomingMessage, ServerResponse } from 'node:http';

export type StartupCode =
  | 'FIDO_E_RELEASE_GATE' // production target without recorded release approval
  | 'FIDO_E_CONFIG'       // missing or inconsistent configuration (guard or preflight)
  | 'FIDO_E_DB'           // database unreachable or authentication refused
  | 'FIDO_E_MIGRATION'    // migration failed or schema behind this build
  | 'FIDO_E_STORAGE'      // private object storage could not be opened
  | 'FIDO_E_INIT';        // seed or agent evaluation failed

export interface Unready { codes: StartupCode[]; retryable: boolean; at: number }

export const RELEASE_GATE_TEXT = 'Production deployment is not approved';

/** Maps guard and preflight problems to codes. Text stays in logs. */
export function classifyProblems(problems: string[]): StartupCode[] {
  const codes = new Set<StartupCode>();
  for (const p of problems) codes.add(p.startsWith(RELEASE_GATE_TEXT) ? 'FIDO_E_RELEASE_GATE' : 'FIDO_E_CONFIG');
  return [...codes];
}

/** Strips connection strings, credentials and hosts' userinfo from an error before it is logged. */
export function sanitizeError(e: unknown): { name: string; sqlstate?: string; message: string } {
  const err = e as { name?: string; code?: string; message?: string };
  const message = String(err?.message ?? e)
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi, '<url>')
    .replace(/(password|secret|token|key)\s*[=:]\s*\S+/gi, '$1=<redacted>')
    .slice(0, 300);
  return { name: err?.name ?? 'Error', sqlstate: typeof err?.code === 'string' && /^[0-9A-Z]{5}$/.test(err.code) ? err.code : undefined, message };
}

const HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin' };

/** Handler used while the instance is not ready. Liveness is true; readiness and every other route fail closed. */
export function unreadyHandler(state: Unready) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const body = (o: object) => (req.method === 'HEAD' ? undefined : JSON.stringify(o));
    if (path === '/healthz') { res.writeHead(200, HEADERS); res.end(body({ alive: true, ready: false, codes: state.codes })); return; }
    const headers = state.retryable ? { ...HEADERS, 'retry-after': '30' } : HEADERS;
    if (path === '/readyz') { res.writeHead(503, headers); res.end(body({ ready: false, codes: state.codes })); return; }
    res.writeHead(503, headers);
    res.end(body({ error: 'service_unavailable', codes: state.codes, detail: 'This deployment is not ready to serve. Operators: see function logs for the named problems.' }));
  };
}

/** Wraps a startup step so a failure carries its code. */
export class StartupError extends Error {
  readonly code: StartupCode; override readonly cause: unknown;
  constructor(code: StartupCode, cause: unknown) { super(code); this.code = code; this.cause = cause; }
}
export async function step<T>(code: StartupCode, fn: () => Promise<T> | T): Promise<T> {
  try { return await fn(); } catch (e) { throw new StartupError(code, e); }
}
