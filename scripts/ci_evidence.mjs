// Source provenance only. Test outcomes remain in the linked CI job logs; this
// manifest is not an attestation or proof of hosted operation. No secrets or
// arbitrary environment variables are collected.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const scopes = ['src', 'db/migrations', 'app', 'landing', 'fixtures', 'tests', 'docs', 'scripts', 'env', '.github/workflows/ci.yml', '.dockerignore', 'Dockerfile', 'package.json', 'package-lock.json', 'tsconfig.json', 'vercel.json'];
const files = git(['ls-files', '-z', '--', ...scopes]).split('\0').filter(Boolean).sort();
const fileHashes = Object.fromEntries(files.map(path => [path, createHash('sha256').update(readFileSync(join(root, path))).digest('hex')]));
const ci = process.env.GITHUB_ACTIONS === 'true';
const repository = ci ? process.env.GITHUB_REPOSITORY : undefined;
const runId = ci ? process.env.GITHUB_RUN_ID : undefined;
const manifest = {
  schema: 1,
  recorded_at_utc: new Date().toISOString(),
  scope: 'Synthetic engineering source provenance; no production or SOC 2 operating-effectiveness claim',
  checkout_commit: git(['rev-parse', 'HEAD']),
  worktree_clean: git(['status', '--porcelain', '--untracked-files=no']) === '',
  node_version: process.version,
  ci: ci ? {
    repository,
    event: process.env.GITHUB_EVENT_NAME,
    workflow: process.env.GITHUB_WORKFLOW,
    job: process.env.GITHUB_JOB,
    run_id: runId,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    run_url: `https://github.com/${repository}/actions/runs/${runId}`,
    trigger_commit: process.env.GITHUB_SHA,
  } : null,
  files: fileHashes,
};
const output = join(root, 'dist/ci-evidence');
mkdirSync(output, { recursive: true });
const json = JSON.stringify(manifest, null, 2) + '\n';
writeFileSync(join(output, 'source-manifest.json'), json);
writeFileSync(join(output, 'SHA256SUMS'), createHash('sha256').update(json).digest('hex') + '  source-manifest.json\n');
console.log(JSON.stringify({ msg: 'source evidence recorded', files: files.length, checkout_commit: manifest.checkout_commit, ci }));
