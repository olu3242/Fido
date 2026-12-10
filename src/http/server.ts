import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import type { Db } from '../db/client.ts';
import type { BlobStore } from '../storage/blob.ts';
import { clearCookie, decodeSession, demoDirectory, readCookie, sessionCookie } from '../auth/session.ts';
import * as R from '../workspaces/read.ts';
import * as V from './views.ts';
import { WORKSPACES, type Workspace } from '../domain/policy.ts';

const ROOT = join(import.meta.dirname, '../..');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.js': 'text/javascript' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
};

type Ctx = { req: IncomingMessage; res: ServerResponse; url: URL; db: Db; blobs: BlobStore };

function send(res: ServerResponse, status: number, body: string | Buffer, type = 'text/html; charset=utf-8', extra: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...SECURITY_HEADERS, ...extra });
  res.end(body);
}
const redirect = (res: ServerResponse, to: string, extra: Record<string, string> = {}) => { res.writeHead(303, { location: to, ...extra }); res.end(); };

async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 10_000) throw new Error('form too large'); }
  return new URLSearchParams(body);
}

async function staticFile(res: ServerResponse, base: string, rel: string) {
  const p = normalize(join(base, rel));
  if (!p.startsWith(base)) return send(res, 404, 'Not found', 'text/plain');
  try {
    const data = await readFile(p);
    res.writeHead(200, { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream', 'cache-control': 'public, max-age=300', ...SECURITY_HEADERS });
    res.end(data);
  } catch { send(res, 404, 'Not found', 'text/plain'); }
}

/** Session → re-checked membership → actor. Any failure means signed out. */
async function authenticate(c: Ctx) {
  const s = decodeSession(readCookie(c.req.headers.cookie));
  if (!s || !UUID.test(s.f) || !UUID.test(s.p)) return null;
  const session = { firmId: s.f, personId: s.p };
  const actor = await R.inSession(c.db, session, q => R.loadActor(q, s.p));
  return actor ? { session, actor } : null;
}

function sameOrigin(req: IncomingMessage) {
  const origin = req.headers.origin;
  return !origin || origin === `http://${req.headers.host}` || origin === `https://${req.headers.host}`;
}

async function route(c: Ctx) {
  const { req, res, url } = c;
  const path = url.pathname;
  if (path === '/healthz') return send(res, 200, JSON.stringify({ ok: true, db: c.db.kind }), 'application/json');
  if (path === '/' || path === '/index.html') return staticFile(res, join(ROOT, 'landing'), 'index.html');
  if (path.startsWith('/assets/')) return staticFile(res, join(ROOT, 'landing'), path.slice(1));
  if (path.startsWith('/app/static/')) return staticFile(res, join(ROOT, 'app'), path.slice('/app/static/'.length));

  if (path === '/app/sign-in' && req.method === 'GET') return send(res, 200, V.signInPage(await demoDirectory(c.db)));
  if (path === '/app/sign-in' && req.method === 'POST') {
    if (!sameOrigin(req)) return send(res, 403, 'Cross-origin request refused', 'text/plain');
    const f = await readForm(req);
    const person = f.get('person') ?? '', firm = f.get('firm') ?? '';
    const ok = UUID.test(person) && UUID.test(firm) && (await demoDirectory(c.db)).some(d => d.person_id === person && d.firm_id === firm);
    if (!ok) return send(res, 400, V.signInPage(await demoDirectory(c.db), 'Unknown persona.'));
    const secure = req.headers['x-forwarded-proto'] === 'https';
    return redirect(res, '/app', { 'set-cookie': sessionCookie({ p: person, f: firm }, secure) });
  }
  if (path === '/app/sign-out' && req.method === 'POST') return redirect(res, '/app/sign-in', { 'set-cookie': clearCookie() });

  if (!path.startsWith('/app')) return send(res, 404, 'Not found', 'text/plain');
  const auth = await authenticate(c);
  if (!auth) return redirect(res, '/app/sign-in', { 'set-cookie': clearCookie() });
  const { session, actor } = auth;
  const render = (title: string, body: any, active?: string, status = 200, q?: string) => send(res, status, V.layout({ title, actor, active, body, q }));

  if (path === '/app' || path === '/app/') return redirect(res, actor.workspaces.length ? `/app/w/${actor.workspaces[0]}` : '/app/matters');

  const w = path.match(/^\/app\/w\/(\w+)$/);
  if (w) {
    const ws = w[1] as Workspace;
    if (!(ws in WORKSPACES) || !actor.workspaces.includes(ws)) return render('Not available', V.forbiddenView('Your roles do not include this workspace.'), undefined, 403);
    const body = await R.inSession(c.db, session, async q => {
      switch (ws) {
        case 'owner': return V.ownerView({ ...(await R.ownerDashboard(q, actor)), agentsPaused: actor.agentsPaused });
        case 'manager': return V.managerView(await R.managerDashboard(q, actor));
        case 'lawyer': return V.lawyerView(await R.lawyerWorkspace(q, actor));
        case 'intake': return V.intakeView(await R.intakeQueue(q, actor));
        case 'paralegal': return V.paralegalView(await R.paralegalWorkspace(q, actor));
        case 'finance': return V.financeView(await R.financeQueue(q, actor));
      }
    });
    return render(WORKSPACES[ws].label, body, ws);
  }
  if (path === '/app/matters') {
    const ms = await R.inSession(c.db, session, q => R.matterSummaries(q, { includeClosed: true }));
    return render('Matters', V.mattersView(ms), 'matters');
  }
  const m = path.match(/^\/app\/matters\/([0-9a-f-]{36})$/);
  if (m) {
    const ws = UUID.test(m[1]) ? await R.inSession(c.db, session, q => R.matterWorkspace(q, m[1])) : null;
    if (!ws) return render('Not found', V.notFoundView(), undefined, 404);
    return render(ws.summary.number, V.matterView(ws), 'matters');
  }
  if (path === '/app/search') {
    const qs = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
    const r = qs ? await R.inSession(c.db, session, q => R.search(q, qs)) : { matters: [], documents: [] };
    return render('Search', V.searchView(qs, r), undefined, 200, qs);
  }
  const d = path.match(/^\/app\/documents\/([0-9a-f-]{36})\/(\d{1,4})$/);
  if (d) {
    const rev = UUID.test(d[1]) ? await R.inSession(c.db, session, q => R.documentRevisionForDownload(q, actor, d[1], Number(d[2]))) : null;
    if (!rev) return render('Not found', V.notFoundView(), undefined, 404);
    const bytes = await c.blobs.get(rev.firm_id, rev.storage_key);
    const name = `${rev.title.replace(/[^\w.-]+/g, '_')}_r${rev.revision}.txt`;
    return send(res, 200, bytes, rev.content_type, { 'content-disposition': `attachment; filename="${name}"`, 'x-content-sha256': rev.sha256 });
  }
  return render('Not found', V.notFoundView(), undefined, 404);
}

export function createApp(db: Db, blobs: BlobStore): Server {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    try { await route({ req, res, url, db, blobs }); }
    catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 403) return send(res, 403, V.layout({ title: 'Not available', body: V.forbiddenView(err.message) }));
      console.error(JSON.stringify({ level: 'error', path: url.pathname, error: err.message }));
      if (!res.headersSent) send(res, 500, 'Something went wrong. The error was logged.', 'text/plain');
    }
  });
}
