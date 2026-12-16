import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const doc = async (name: string) => readFile(resolve(root, 'docs', name), 'utf8');

test('SOC 2 readiness registers exist and prohibit unsupported attestation claims', async () => {
  const [readiness, matrix, evidence, remediation, feature] = await Promise.all([
    doc('SOC2_READINESS_REGISTER.md'),
    doc('SOC2_CONTROL_MATRIX.md'),
    doc('SOC2_EVIDENCE_REGISTER.md'),
    doc('SOC2_REMEDIATION_PLAN.md'),
    doc('FEATURE_COMPLETION_REGISTER.md'),
  ]);
  for (const text of [readiness, matrix, evidence, remediation, feature]) {
    assert.doesNotMatch(text, /SOC 2 (compliant|certified|attested)\s*[:\-]/i);
  }
  assert.match(readiness, /NOT SOC 2 ATTESTED/i);
  assert.match(matrix, /No row is auditor-verified/i);
  assert.match(evidence, /not SOC 2 attestation/i);
  assert.match(remediation, /Type I\/Type II report is issued/i);
  assert.match(feature, /Not a percentage of legal or regulatory compliance/i);
});

test('evidence register identifies environment, artifact and limitations', async () => {
  const evidence = await doc('SOC2_EVIDENCE_REGISTER.md');
  assert.match(evidence, /\| EV-001 \|/);
  assert.match(evidence, /PGlite\/PostgreSQL 16/);
  assert.match(evidence, /no hosted app session/i);
  assert.match(evidence, /never rewrite or backdate history/i);
});
