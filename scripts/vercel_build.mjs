// V01: Vercel build (Build Output API v3). Plain JavaScript so any Node 22+ build image runs it.
//   .vercel/output/static/      public landing assets and app styles (CDN, security headers)
//   .vercel/output/functions/index.func/  the TypeScript server (Node type stripping, no bundler),
//                                migrations, fixtures, landing page, production dependencies only
//   config.json                 routes and the worker cron
// Optional: FIDO_MIGRATE_ON_BUILD=1 with DATABASE_URL applies migrations during the build.
// Refuses to ship the internal visual archive, masters, secrets or tests.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { schedulerContract, schedulesConfig } from '../src/ops/scheduler.ts';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, '.vercel/output');
const FN = join(OUT, 'functions/index.func');
const scheduler = schedulerContract();
const FORBIDDEN = [/\.zip$/i, /masters\//i, /\.psd$/i, /(^|\/)\.env/i, /\.key$/i, /\.pem$/i, /(^|\/)tests?\//i, /(^|\/)assets\/fido\/archive/i];
const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'static'), { recursive: true });
mkdirSync(FN, { recursive: true });

// Static: only what the app serves publicly.
cpSync(join(ROOT, 'landing/assets'), join(OUT, 'static/assets'), { recursive: true });
cpSync(join(ROOT, 'app'), join(OUT, 'static/app/static'), { recursive: true });

// Function source.
for (const d of ['src', 'fixtures', 'db/migrations', 'app', 'docs/center']) cpSync(join(ROOT, d), join(FN, d), { recursive: true });
mkdirSync(join(FN, 'landing'), { recursive: true });
// Every HTML page served through landing() must be present in the function bundle.
// Keep this explicit allowlist narrow; never ship internal documentation or visual masters.
const PUBLIC_HTML = ['index.html', 'tour.html', 'privacy.html', 'terms.html'];
for (const file of PUBLIC_HTML) {
  const source = join(ROOT, 'landing', file);
  if (!existsSync(source)) throw new Error('Missing required public page: ' + file);
  cpSync(source, join(FN, 'landing', file));
}

writeFileSync(join(FN, 'package.json'), JSON.stringify({ type: 'module', private: true }));
writeFileSync(join(FN, 'index.mjs'), "export { default } from './src/vercel.ts';\n");
writeFileSync(join(FN, 'worker-schedule.json'), JSON.stringify({ schema: 1, ...scheduler }, null, 2));

// Production dependencies only (no TypeScript, test or build tooling).
// Windows cannot exec a .cmd shim directly. Invoke the installed npm JavaScript CLI
// through Node, without a shell or changing dependency resolution on Unix builders.
const npmCommand = process.platform === 'win32' ? process.execPath : 'npm';
const npmArgs = process.platform === 'win32'
  ? [process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')]
  : [];
const deps = execFileSync(npmCommand, [...npmArgs, 'ls', '--omit=dev', '--all', '--parseable'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter(p => p.includes('node_modules'));
for (const p of deps) cpSync(p, join(FN, relative(ROOT, p)), { recursive: true, dereference: true });

const shipped = [...walk(join(OUT, 'static')), ...walk(FN).filter(p => !relative(FN, p).split(/[/\\]/).includes('node_modules'))].map(p => relative(OUT, p).replaceAll('\\', '/'));
const expectedPublicFiles = [...PUBLIC_HTML.map(f => 'functions/index.func/landing/' + f),
  'static/assets/legal-review.css'];
const missingPublicFiles = expectedPublicFiles.filter(f => !shipped.includes(f));
if (missingPublicFiles.length) throw new Error('Required public files absent from Vercel bundle: ' + missingPublicFiles.join(', '));
const bad = shipped.filter(f => FORBIDDEN.some(r => r.test(f)));
if (bad.length) { console.error(JSON.stringify({ level: 'fatal', msg: 'internal files in build output', bad })); process.exit(1); }

writeFileSync(join(FN, '.vc-config.json'), JSON.stringify({
  runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false,
  supportsResponseStreaming: true, maxDuration: Number(process.env.FIDO_MAX_DURATION_S ?? 60), environment: {},
}, null, 2));

const security = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY', 'cache-control': 'public, max-age=300' };
writeFileSync(join(OUT, 'config.json'), JSON.stringify({
  version: 3,
  routes: [
    { src: '^/(assets|app/static)/(.*)$', headers: security, continue: true },
    { handle: 'filesystem' },
    { src: '^/(.*)$', dest: '/index' },
  ],
  // Static Preview schedules start inactive. Activation and observed recurring executions are separate evidence.
  schedules: schedulesConfig(scheduler),
}, null, 2));

if (process.env.FIDO_MIGRATE_ON_BUILD === '1') {
  if (!process.env.DATABASE_URL) { console.error('FIDO_MIGRATE_ON_BUILD=1 needs DATABASE_URL'); process.exit(1); }
  execFileSync(process.execPath, [join(ROOT, 'scripts/migrate.ts')], { stdio: 'inherit', cwd: ROOT });
}
const size = walk(FN).reduce((n, p) => n + statSync(p).size, 0);
console.log(JSON.stringify({ msg: 'vercel output built', static_files: walk(join(OUT, 'static')).length, function_files: walk(FN).length, function_mb: +(size / 1e6).toFixed(1), deps: deps.length }));
