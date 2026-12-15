// Startup diagnostics for the serverless entry. A function instance that cannot serve safely stays alive
// (so /healthz answers honestly) but is never ready: /readyz and every application route fail closed with
// 503 and a stable error code. Bodies carry codes only; logs carry codes plus variable names, never values.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SECURITY_HEADERS } from '../http/server.ts';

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

const HEADERS = { ...SECURITY_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' };
const HTML = { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
const ROOT = join(import.meta.dirname, '../..');
const esc = (s: string) => s.replace(/[<>&"]/g, c => `&#${c.charCodeAt(0)};`);

/** The marketing page is static content: it is served while unready, without a form token, so the
 *  waitlist cannot be submitted (its POST fails closed below). Nothing on it depends on the database. */
async function landingPage(): Promise<string | null> {
  try { return publicLanding(await readFile(join(ROOT, 'landing/index.html'), 'utf8')); } catch { return null; }
}
/** The public-site version of the landing page: parts that need the running app (demo sign-in, the waitlist
 *  form) are marked <!--app-->…<!--/app--> and removed; <!--public:…--> blocks take their place. */
export const publicLanding = (page: string) => page.replace('__FORM_TOKEN__', '')
  .replace(/<!--app-->[\s\S]*?<!--\/app-->/g, '').replace(/<!--public:([\s\S]*?)-->/g, '$1');
const unavailablePage = (codes: string[]) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unavailable · Fido</title></head>
<body style="font-family:Inter,system-ui,sans-serif;background:#13233F;color:#F8F6F1;display:grid;place-items:center;min-height:100vh;margin:0"><main style="max-width:34rem;padding:2rem">
<h1 style="font-family:'DM Serif Text',Georgia,serif;font-weight:400">Fido is not available right now</h1>
<p>This deployment is not ready to serve requests, so nothing was submitted or changed. Please try again later.</p>
<p style="opacity:.7;font-size:.875rem">Reference: ${codes.map(esc).join(', ')}</p><p><a href="/" style="color:#E9AD49">Back to the home page</a></p></main></body></html>`;

/** Public documentation while unready: static files on disk, read as an anonymous visitor. Session cookies are
 *  never read, so only approved public articles render; everything else answers 404 exactly as it does when
 *  ready. Returns false if the documentation modules cannot load, so the route falls back to the 503 below. */
async function publicDocs(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  try {
    const [{ docsRoutes, docsTopbarPublic }, { layout }, { html }] = await Promise.all([import('../http/routes_docs.ts'), import('../http/views.ts'), import('../http/html.ts')]);
    const head = req.method === 'HEAD';
    const send = (status: number, body: string | Buffer, type = 'text/html; charset=utf-8', extra: Record<string, string> = {}) => {
      res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(head ? undefined : body);
    };
    const c = { req, res, url: new URL(req.url ?? '/', 'http://x') } as unknown as Parameters<typeof docsRoutes>[0];
    await docsRoutes(c, { kind: 'anon', publicSite: true }, (title, body, status = 200) => send(status, layout({ title, body: html`${docsTopbarPublic}${body}` })), send);
    return true;
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'public documentation unavailable while unready', error: sanitizeError(e) }));
    return res.headersSent;
  }
}

/** Handler used while the instance is not ready. Liveness is true; the landing page and approved public
 *  documentation are served read-only (no database, no session); readiness and every other route fail closed. */
export function unreadyHandler(state: Unready) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const body = (o: object) => (req.method === 'HEAD' ? undefined : JSON.stringify(o));
    if (path === '/healthz') { res.writeHead(200, HEADERS); res.end(body({ alive: true, ready: false, codes: state.codes })); return; }
    const headers = state.retryable ? { ...HEADERS, 'retry-after': '30' } : HEADERS;
    if (path === '/readyz') { res.writeHead(503, headers); res.end(body({ ready: false, codes: state.codes })); return; }
    const get = req.method === 'GET' || req.method === 'HEAD';
    if (get && (path === '/' || path === '/index.html')) {
      const page = await landingPage();
      if (page) { res.writeHead(200, HTML); res.end(req.method === 'HEAD' ? undefined : page); return; }
    }
    if (path === '/docs' || path.startsWith('/docs/')) {
      if (!get) { res.writeHead(405, { ...HTML, allow: 'GET, HEAD', 'content-type': 'text/plain' }); res.end(req.method === 'HEAD' ? undefined : 'Method not allowed'); return; }
      if (await publicDocs(req, res, path)) return;
    }
    if (/text\/html/.test(String(req.headers.accept ?? ''))) {
      res.writeHead(503, state.retryable ? { ...HTML, 'retry-after': '30' } : HTML);
      res.end(req.method === 'HEAD' ? undefined : unavailablePage(state.codes)); return;
    }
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
