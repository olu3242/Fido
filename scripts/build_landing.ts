// Release build of the public landing page: copies landing/ to dist/landing with a SHA-256 manifest.
// Refuses to ship the internal visual archive, master images or anything outside landing/.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'landing'), OUT = join(ROOT, 'dist/landing');
const FORBIDDEN = [/\.zip$/i, /masters\//i, /\.psd$/i, /\.env/i, /\.key$/i];
const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(SRC).map(p => relative(SRC, p)).sort();
const bad = files.filter(f => FORBIDDEN.some(r => r.test(f)));
if (bad.length) { console.error(JSON.stringify({ level: 'fatal', msg: 'internal files in landing/', bad })); process.exit(1); }
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(SRC, OUT, { recursive: true });
const manifest = files.map(f => `${createHash('sha256').update(readFileSync(join(OUT, f))).digest('hex')}  ${f}`).join('\n') + '\n';
writeFileSync(join(OUT, 'SHA256SUMS'), manifest);
console.log(JSON.stringify({ msg: 'landing built', files: files.length, out: relative(ROOT, OUT) }));
