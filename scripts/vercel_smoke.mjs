// Smoke test of the built Vercel function (.vercel/output) outside Vercel: loads index.func the way the
// Node launcher does and checks health, landing, sign-in page, cron authentication and a cron drain.
// Embedded database unless DATABASE_URL is set. Exit 1 on any failure.
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { schedulerContract, schedulesConfig } from '../src/ops/scheduler.ts';
const fn = join(import.meta.dirname, '../.vercel/output/functions/index.func/index.mjs');
Object.assign(process.env, { VERCEL: '1', VERCEL_ENV: 'preview', FIDO_DATA_CLASS: 'synthetic', CRON_SECRET: process.env.CRON_SECRET ?? 'smoke-cron-secret-0123456789abcdef', FIDO_KICK: 'off' });
const mod = await import(pathToFileURL(fn).href);
const server = createServer((req, res) => { mod.default(req, res).catch(e => { console.error(e); res.statusCode = 500; res.end(); }); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const checks = [];
const check = async (name, fn) => { try { checks.push([name, !!(await fn())]); } catch (e) { checks.push([name, false, e.message]); } };
await check('native Schedule matches baked runtime contract', async () => {
  const config = JSON.parse(readFileSync(join(import.meta.dirname, '../.vercel/output/config.json'), 'utf8'));
  const baked = JSON.parse(readFileSync(join(import.meta.dirname, '../.vercel/output/functions/index.func/worker-schedule.json'), 'utf8'));
  const contract = schedulerContract({ FIDO_CRON_SCHEDULE: baked.schedule, FIDO_CRON_MAX_AGE_S: String(baked.maxAgeS) });
  return baked.schema === 1 && !config.crons && JSON.stringify(config.schedules) === JSON.stringify(schedulesConfig(contract));
});
await check('healthz 200', async () => (await fetch(base + '/healthz')).status === 200);
await check('readyz ok', async () => (await (await fetch(base + '/readyz')).json()).ok === true);
await check('landing 200', async () => (await fetch(base + '/')).status === 200);
await check('preserved tour 200', async () => (await fetch(base + '/tour')).status === 200);
await check('demo conversion form 200', async () => { const r = await fetch(base + '/request-demo'); return r.status === 200 && (await r.text()).includes('name="privacy"'); });
// Check the final function bundle, not just repository source: legal pages were once
// omitted from Vercel output and caused ENOENT 500s on deployed previews.
for (const route of ['/privacy', '/terms']) {
  await check(route + ' 200 and review-only disclosure', async () => {
    const r = await fetch(base + route);
    const text = await r.text();
    return r.status === 200
      && /<meta name="robots" content="noindex,nofollow">/.test(text)
      && /Not yet legally approved or effective\./.test(text)
      && /Draft for review/.test(text);
  });
  await check('POST ' + route + ' is 405', async () =>
    (await fetch(base + route, { method: 'POST' })).status === 405);
}
await check('legal stylesheet included in build output', async () => {
  const stylesheet = readFileSync(join(import.meta.dirname, '../.vercel/output/static/assets/legal-review.css'), 'utf8');
  return stylesheet.includes('--navy:#13233F') && stylesheet.includes(':focus-visible');
});
await check('demo form links to legal drafts and warns against confidential cases', async () => {
  const r = await fetch(base + '/request-demo');
  const text = await r.text();
  return r.status === 200 && text.includes('href="/privacy"')
    && text.includes('href="/terms"') && text.includes('confidential case details');
});
await check('sign-in page 200', async () => (await fetch(base + '/app/sign-in')).status === 200);
await check('cron without secret 401', async () => (await fetch(base + '/cron/tick')).status === 401);
await check('cron drain ok', async () => (await (await fetch(base + '/cron/tick', { headers: { authorization: 'Bearer ' + process.env.CRON_SECRET } })).json()).ok === true);
await check('traceparent on responses', async () => /^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/.test((await fetch(base + '/healthz')).headers.get('traceparent') ?? ''));
server.close();
console.log(JSON.stringify({ msg: 'vercel smoke', checks }));
process.exit(checks.every(c => c[1]) ? 0 : 1);
