// Draft release notes from merged changes. Nothing here publishes: every file is written with
// status: draft (platform-only until a named reviewer approves it) and an existing approved note is
// never overwritten.
//
//   node scripts/docs_release_draft.ts --backfill            all releases in RELEASES below
//   node scripts/docs_release_draft.ts --from A --to B --version pr-15 [--pr 15] [--title "..."]
//   add --dry-run to print the impact report without writing
//
// Evidence comes only from what exists: commit messages, `git diff`, GitHub check runs for the
// merge commit (via `gh api`, optional) and the production deployments listed in PRODUCTION below
// (read from Vercel on 2026-12-14). Nothing is inferred: a release without a recorded run says so.
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, openSync, closeSync, ftruncateSync, writeSync, constants } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCenter, frontMatter } from '../src/docs/content.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs/center/releases');
const REPO = 'https://github.com/olu3242/Fido';
const git = (...a: string[]) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();

type Def = { version: string; title: string; to: string; from?: string; pr?: number; summary?: string };

// Production deployments of the `fido` Vercel project (target production, state READY) by commit.
// Production has refused to serve since V01–V05 until approved (FIDO_E_RELEASE_GATE).
const PRODUCTION: Record<string, string> = {
  fd57833: 'dpl_7NVDBgkuouq14pozbSXr18ipfB1c', '424a279': 'dpl_D3wHDG5jKcLcsyQRE15mv6RKmfAV', '5263ed3': 'dpl_4N4w8x9PSZforc4wb9ruqrnnWzYU',
  '00ba0f3': 'dpl_AmQhbN1RVYTxgUSGS6HcB1N65hfy', '48dee05': 'dpl_Cq8MLatX3TMvoyB66KJu4XfHyfS8', '9133550': 'dpl_2gWeo5gpzdKfCBeNLe7Wp87VZyqW',
  ca28891: 'dpl_BbJyTZMSMduXf2LtGqFUzbsNrNLG', d9d5a23: 'dpl_6A5k27h1RmKPXZ9tkvRrwoh9X9iZ', df03010: 'dpl_3Xtj3mdpteLrPrFB5BPyiEieNTtu',
};

const single = (version: string, sha: string): Def => ({ version, title: '', to: sha });
export const RELEASES: Def[] = [
  { version: 'foundation', title: 'Foundation: scaffold, PRD and BRD, landing, seeded workspaces, trust ledger, phase zero', to: 'd90597f', from: '',
    summary: 'From the first commit to phase zero: product and business requirements, the landing page, seeded workspaces under row-level security, the native trust ledger foundation and the NO-GO certification baseline.' },
  single('b01', 'b97c9fd'), single('b02', '983afb1'), single('b03', '16b26f1'), single('mig', '729ee19'), single('b04', '9a95de7'),
  single('b06', 'fde3da0'), single('b05', '1c00a66'), single('b07', '76210c6'), single('b08', 'e4fbb80'), single('b09', '8b3567e'),
  single('b10', '7d9fadc'), single('e2e', '9a4dd31'), single('b11', 'ee5983d'), single('b12', '8af2f58'), single('b13', 'bda8dda'),
  single('b14', 'd1be869'), single('b15', 'c18d779'), single('b17', 'd9b9bcc'), single('b18', '3eb4d69'),
  single('v01-v05', 'df03010'), single('v06-v09', '8296875'),
  { version: 'hosting-hardening', title: 'Hosting hardening: CI fixes, liveness and readiness, unready start', from: '8296875', to: '9133550',
    summary: 'CI made green on PostgreSQL 16, liveness separated from readiness with coded fail-closed states, and an unready start that keeps the static landing up while refusing writes.' },
  ...[3, 4, 5, 6, 7, 9, 10, 12, 13, 14].map(pr => ({ version: `pr-${pr}`, title: '', to: '', pr })),
];

const SHA_OF_PR: Record<number, string> = { 3: 'f704788', 4: '6e210c3', 5: '1fbf9c1', 6: '11844e6', 7: 'b70e2c5', 9: '48dee05', 10: '00ba0f3', 12: '5263ed3', 13: '424a279', 14: 'fd57833' };

const stripTrailers = (s: string) => s.split('\n').filter(l => !/^(Co-Authored-By|Claude-Session|Signed-off-by):/i.test(l) && !/Generated (with|by) \[Claude Code\]|claude\.ai\/code\/session_/.test(l)).join('\n').replace(/\n-{3,}\s*$/, '').trim();
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Unwrap hard-wrapped messages into bullets and paragraphs, then split into sentences. */
const sentences = (m: string) => m.split(/\n(?=\s*[-*]\s)|\n\s*\n/).map(p => oneLine(p.replace(/^\s*[-*]\s*/, '')))
  .flatMap(p => p.split(/(?<=[.;])\s+(?=[A-Z`])/)).filter(Boolean);
const testLine = (l: string) => /\d+\s*\/\s*\d+|\b\d+\s+(\w+\s+)?(tests?|pass(ed|ing)?|skip(ped)?)\b|\bTests?:\s/i.test(l) && !/gitleaks|fingerprint|pg_has_role/i.test(l);

function ghJson(path: string): any | null {
  try { return JSON.parse(execFileSync('gh', ['api', path], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return null; }
}

function checks(sha: string): string[] {
  const j = ghJson(`repos/olu3242/fido/commits/${sha}/check-runs?per_page=100`);
  if (!j?.check_runs?.length) return [];
  const latest = new Map<string, any>();
  for (const r of j.check_runs) { const p = latest.get(r.name); if (!p || (r.completed_at ?? '') > (p.completed_at ?? '')) latest.set(r.name, r); }
  return [...latest.values()].sort((a, b) => a.name.localeCompare(b.name)).map(r => `CI ${r.name}: ${r.conclusion ?? r.status}`);
}

type Draft = { file: string; text: string; changed: string[] };

export function draft(d: Def, order: number): Draft {
  let to = d.to, from = d.from, title = d.title, summary = d.summary ?? '', prBody = '';
  if (d.pr) {
    to = SHA_OF_PR[d.pr] ?? to;
    const pr = ghJson(`repos/olu3242/fido/pulls/${d.pr}`);
    title ||= `PR #${d.pr}: ${pr?.title ?? git('log', '-1', '--format=%b', to).split('\n').find(Boolean) ?? ''}`;
    prBody = stripTrailers(pr?.body ?? '');
  }
  const full = git('rev-parse', to);
  if (from === undefined) from = git('rev-parse', d.pr ? `${full}^1` : `${full}^`);
  const range = from ? `${from}..${full}` : full;
  const subject = git('log', '-1', '--format=%s', full);
  const body = stripTrailers(git('log', '-1', '--format=%b', full));
  const date = git('log', '-1', '--format=%cs', full);
  title ||= subject.replace(/^([A-Z0-9–-]+):\s*/, (_, v) => `${v}: `);
  const commits = git('log', '--no-merges', '--format=%h%x09%s', range).split('\n').filter(Boolean).map(l => l.split('\t'));
  const changed = git('diff', '--name-only', ...(from ? [from, full] : ['4b825dc642cb6eb9a060e54bf8d69288fbee4904', full])).split('\n').filter(Boolean);
  const migrations = changed.filter(f => /^db\/migrations\/\d+.*\.sql$/.test(f)).map(f => f.replace('db/migrations/', ''));
  const msgs = d.pr || commits.length > 1 ? git('log', '--no-merges', '--format=%B%x00', range).split('\0').map(stripTrailers) : [body];
  const tests = [...new Set([...msgs, prBody].flatMap(sentences).filter(l => testLine(l) && !/:$/.test(l) && l.length < 400))].slice(0, 8);
  const ci = checks(full);
  const prod = PRODUCTION[full.slice(0, 7)];
  const deploy = prod ? 'production-deployed-gated' : 'merged-to-main';
  if (!summary) summary = oneLine((prBody.split(/\n\n/).find(p => p && !p.startsWith('#')) ?? body.split(/\n\n/)[0] ?? subject).replace(/^#+\s*/, '')).replace(/\*\*|`/g, '').slice(0, 260);
  const areas = [...new Set(changed.map(f => f.split('/').slice(0, f.startsWith('src/') ? 2 : 1).join('/')))].sort();

  const evidence = [`${REPO}/commit/${full}`, ...(d.pr ? [`${REPO}/pull/${d.pr}`] : []), ...ci,
    ...(prod ? [`Vercel production deployment ${prod} (READY; release gate closed)`] : [])];
  const fm = [
    '---', `id: releases/${d.version}`, `slug: ${d.version}`, `title: "${title.replace(/"/g, "'")}"`, `summary: "${summary.replace(/"/g, "'")}"`,
    'owner: Platform administrator (release manager)', `version: ${d.version} @ ${full.slice(0, 7)}`, 'last_reviewed: 2026-12-14',
    'visibility: platform', 'status: draft', 'audience: [platform]', `order: ${order}`,
    `date: ${date}`, `merge: ${full}`, `pr: ${d.pr ? `#${d.pr}` : ''}`, `deploy: ${deploy}`, 'decision: NO-GO',
    `migrations: [${migrations.join(', ')}]`, 'tests:', ...tests.map(t => `  - ${t}`), 'evidence:', ...evidence.map(e => `  - ${e}`),
    `sources: [git ${from ? `${from.slice(0, 7)}..` : ''}${full.slice(0, 7)}]`,
    'revisions:', '  - 2026-12-14 · r1 · Drafted by scripts/docs_release_draft.ts from git history (not approved)', '---',
  ];
  const lines = [
    '## Scope', '', `${areas.length} areas changed: ${areas.map(a => `\`${a}\``).join(', ')}.`, '',
    '## Changes', '',
    ...(d.pr || commits.length > 1
      ? [...(prBody ? [prBody.split('\n').map(l => l.replace(/^#{1,6}\s+(.*)$/, '**$1**')).join('\n'), ''] : []),
        '### Commits', '', ...commits.map(([h, s]) => `- [\`${h}\`](${REPO}/commit/${h}) ${s}`)]
      : [body || subject]),
    '',
    '## Tests', '',
    tests.length ? 'As recorded in the commit messages or pull request (not re-run for this note):' : 'No test run is recorded for this change.', '',
    ...tests.map(t => `- ${t}`), ...(ci.length ? ['', `GitHub checks on the merge commit: ${ci.map(c => c.replace(/^CI /, '')).join('; ')}.`] : []), '',
    '## Deployment', '',
    prod ? `Deployed to Vercel production as \`${prod}\`. Production refuses to serve until approved (\`/readyz\` returns 503 \`FIDO_E_RELEASE_GATE\`), so this is not a go-live.`
      : 'No production deployment of this exact commit is recorded. The change is on `main`' + (date < '2026-12-11' ? ' (it reached `main` with PR #3).' : '.'),
    '',
    '## Known limitations', '',
    '- Providers run in **mock** mode; a mock result never counts as a confirmation.',
    '- Production stays behind the release gate; go-live items remain open (see the go-live readiness page).',
    '- Live AI and client-funds movement stay disabled.', '',
    '## Decision', '', '**NO-GO** for production use. This note is a draft until a named reviewer approves it.', '',
  ];
  return { file: join(OUT, `${d.version}.md`), text: fm.join('\n') + '\n' + lines.join('\n'), changed };
}

/** What a change means for the rest of the documentation. */
export function impact(changed: string[]) {
  const c = loadCenter(join(ROOT, 'docs/center'));
  const hit = (src: string) => changed.some(f => f === src || f.startsWith(src.replace(/\/?$/, '/')) || src.startsWith(f));
  const sops = c.docs.filter(d => d.sources.some(hit)).map(d => d.id);
  const uiChanged = changed.some(f => /^src\/http\/(views|ui|views_)|^app\//.test(f));
  const shots = uiChanged ? c.shots.map(s => s.id) : [];
  const referenced = new Set(c.docs.flatMap(d => [...d.screenshots, ...[...d.body.matchAll(/\(shot:([a-z0-9-]+)\)/g)].map(m => m[1])]));
  const missing = [...referenced].filter(id => !c.shots.some(s => s.id === id));
  return { docs_to_review: sops, screenshots_to_recapture: shots, missing_screenshots: missing };
}

function main() {
  const args = process.argv.slice(2);
  const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const dry = args.includes('--dry-run');
  const defs: Def[] = args.includes('--backfill') ? RELEASES
    : [{ version: opt('--version') ?? 'unreleased', title: opt('--title') ?? '', from: opt('--from'), to: opt('--to') ?? 'HEAD', pr: opt('--pr') ? Number(opt('--pr')) : undefined }];
  mkdirSync(OUT, { recursive: true });
  const allChanged = new Set<string>();
  defs.forEach((d, i) => {
    const r = draft(d, i + 1);
    r.changed.forEach(f => allChanged.add(f));
    // One open file handle for the check and the write, so the file cannot change in between.
    if (dry) { console.log(`would write releases/${d.version}.md`); return; }
    const fd = openSync(r.file, constants.O_RDWR | constants.O_CREAT, 0o644);
    try {
      if (frontMatter(readFileSync(fd, 'utf8')).meta.status === 'approved') { console.log(`skip ${d.version}: approved note is never overwritten`); return; }
      ftruncateSync(fd, 0); writeSync(fd, r.text, 0);
    } finally { closeSync(fd); }
    console.log(`wrote releases/${d.version}.md`);
  });
  if (!args.includes('--backfill')) console.log(JSON.stringify(impact([...allChanged]), null, 2));
  console.log('Human approval required: set status: approved, approved_by and approved_on after review.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
