// B15 load test (synthetic demo workspaces only). Signs in as several personas, discovers each one's
// navigation pages, then runs concurrent virtual users for a fixed time and checks the targets.
//   node scripts/load.ts http://localhost:3000 [users=25] [seconds=60]
// Exit 0 only when every target holds. Targets (docs/SECURITY_PERFORMANCE.md):
//   p95 ≤ 500 ms, p99 ≤ 1500 ms, zero 5xx, zero transport errors, ≥ 50 requests/s.
const [base = 'http://localhost:3000', usersArg = '25', secondsArg = '60'] = process.argv.slice(2);
const users = Number(usersArg), seconds = Number(secondsArg);
const TARGET = { p95: 500, p99: 1500, rps: 50 };

const page = await (await fetch(base + '/app/sign-in')).text();
const pairs = [...page.matchAll(/name="person" value="([0-9a-f-]{36})"><input type="hidden" name="firm" value="([0-9a-f-]{36})"/g)].map(m => [m[1], m[2]]);
if (!pairs.length) throw new Error('No demo personas found on the sign-in page (demo sign-in must be enabled).');

type Session = { cookie: string; paths: string[] };
const sessions: Session[] = [];
for (const [person, firm] of pairs.slice(0, 8)) {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base }, body: new URLSearchParams({ person, firm }) });
  const cookie = r.headers.get('set-cookie')?.split(';')[0];
  if (!cookie) continue;
  const home = await fetch(base + '/app', { headers: { cookie } });
  const html = await home.text();
  const paths = [...new Set([...html.matchAll(/href="(\/app\/[^"#]*)"/g)].map(m => m[1].replace(/&amp;/g, '&')).filter(p => !/sign-out|\/firm|mfa|\/documents\//.test(p)))];
  sessions.push({ cookie, paths: [new URL(home.url).pathname, ...paths] });
}
if (!sessions.length) throw new Error('No sessions');

const lat: number[] = []; let s5 = 0, s4 = 0, transport = 0;
const end = Date.now() + seconds * 1000;
async function vu(i: number) {
  const s = sessions[i % sessions.length];
  let k = i;
  while (Date.now() < end) {
    const path = s.paths[k++ % s.paths.length];
    const t = performance.now();
    try {
      const r = await fetch(base + path, { redirect: 'manual', headers: { cookie: s.cookie } });
      await r.arrayBuffer();
      lat.push(performance.now() - t);
      if (r.status >= 500) s5++; else if (r.status >= 400 && r.status !== 403 && r.status !== 404) s4++;
    } catch { transport++; }
  }
}
const t0 = Date.now();
await Promise.all(Array.from({ length: users }, (_, i) => vu(i)));
const dur = (Date.now() - t0) / 1000;
lat.sort((a, b) => a - b);
const q = (p: number) => Math.round(lat[Math.min(lat.length - 1, Math.floor(p * lat.length))] ?? 0);
const result = {
  users, seconds: Math.round(dur), sessions: sessions.length, distinct_paths: new Set(sessions.flatMap(s => s.paths)).size,
  requests: lat.length, rps: Math.round(lat.length / dur), p50_ms: q(0.5), p95_ms: q(0.95), p99_ms: q(0.99), max_ms: Math.round(lat.at(-1) ?? 0),
  server_errors: s5, unexpected_4xx: s4, transport_errors: transport, targets: TARGET,
};
const ok = result.p95_ms <= TARGET.p95 && result.p99_ms <= TARGET.p99 && s5 === 0 && transport === 0 && result.rps >= TARGET.rps;
console.log(JSON.stringify({ ...result, pass: ok }, null, 2));
process.exit(ok ? 0 : 1);
