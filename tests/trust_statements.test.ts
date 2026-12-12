// Bank statement CSV parser (synthetic statements only). Money is exact to the cent or refused;
// dates must exist on the calendar; one bad row rejects the whole file with row numbers; the closing
// balance comes from the latest-dated end of the file whichever way the bank sorts it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDate, parseMoney, parseStatementCsv, StatementError, MAX_STATEMENT_BYTES } from '../src/trust/statements.ts';

const problems = (csv: string) => { try { parseStatementCsv(csv); } catch (e) { assert.ok(e instanceof StatementError); return (e as StatementError).problems; } assert.fail('expected a StatementError'); };

test('money: exact cents only, one sign, thousands grouping checked', () => {
  const ok: [string, number][] = [['1,234.56', 123456], ['-12.00', -1200], ['(12.00)', -1200], ['$1,234', 123400], ['+5.10', 510], ['-$3.00', -300], ['$-3.00', -300], ['0.01', 1], ['1234567.89', 123456789]];
  for (const [s, c] of ok) assert.equal(parseMoney(s), c, s);
  for (const s of ['12.5', '1.234', '--1', '1,23.00', 'abc', '', '+-1.00', '(-1.00)', '1e3', '12.']) assert.equal(parseMoney(s), null, s);
});

test('dates: ISO or M/D/YYYY, and the day must exist', () => {
  assert.equal(parseDate('2026-11-03'), '2026-11-03');
  assert.equal(parseDate('11/3/2026'), '2026-11-03');
  assert.equal(parseDate('02/29/2028'), '2028-02-29');
  for (const s of ['2026-02-30', '2/29/2027', '13/01/2026', '2026/11/03', '11-03-2026', '', 'yesterday']) assert.equal(parseDate(s), null, s);
});

test('signed Amount column with references and a running balance (oldest first)', () => {
  const p = parseStatementCsv('Date,Description,Amount,Reference,Balance\n2026-11-03,Deposit (sample),"1,000.00",DEP-1,1000.00\n11/22/2026,Check 101 (sample),-300.00,CHK-101,700.00\n2026-11-30,Service fee (sample),(25.00),,675.00\n');
  assert.deepEqual(p.lines, [
    { postedOn: '2026-11-03', amountCents: 100000, description: 'Deposit (sample)', externalRef: 'DEP-1' },
    { postedOn: '2026-11-22', amountCents: -30000, description: 'Check 101 (sample)', externalRef: 'CHK-101' },
    { postedOn: '2026-11-30', amountCents: -2500, description: 'Service fee (sample)', externalRef: undefined }]);
  assert.equal(p.fileClosingCents, 67500);
  assert.equal(p.columns.amount, 'amount');
});

test('Debit/Credit columns (newest first): debits are outflows, the closing balance is on the newest row', () => {
  const p = parseStatementCsv('Posting Date,Memo,Debit,Credit,Check #,Running Balance\n2026-11-30,Service fee (sample),25.00,,,675.00\n2026-11-22,Check 101 (sample),300.00,,101,700.00\n2026-11-03,Deposit (sample),,1000.00,,1000.00\n');
  assert.deepEqual(p.lines.map(l => l.amountCents), [-2500, -30000, 100000]);
  assert.equal(p.lines[1].externalRef, '101');
  assert.equal(p.fileClosingCents, 67500);
});

test('no Balance column leaves the closing balance to the person importing', () => {
  assert.equal(parseStatementCsv('date,description,amount\n2026-11-03,Deposit (sample),10.00\n').fileClosingCents, null);
});

test('header problems name what is missing and what was found', () => {
  assert.match(problems('Date,Amount\n2026-11-03,1.00\n')[0], /Description column.*Found: date, amount/i);
  assert.match(problems('Date,Description\n2026-11-03,x\n')[0], /Amount column, or both Debit and Credit/);
  assert.match(problems('Date,Description,Debit\n2026-11-03,x,1.00\n')[0], /both Debit and Credit/);
  assert.match(problems('Date,Description,Amount,Debit,Credit\n2026-11-03,x,1.00,,\n')[0], /not both/);
});

test('every bad row is reported with its row number and the whole file is refused', () => {
  const p = problems([
    'Date,Description,Amount,Reference',
    '2026-11-03,Deposit (sample),100.00,R1',
    '2026-02-30,Bad date (sample),1.00,R2',
    '2026-11-04,Half cent (sample),1.005,R3',
    '2026-11-05,Zero (sample),0.00,R4',
    '2026-11-06,,5.00,R5',
    '2026-11-07,Duplicate (sample),5.00,R1',
  ].join('\n') + '\n');
  assert.deepEqual(p.map(x => x.split(':')[0]), ['row 3', 'row 4', 'row 5', 'row 6', 'row 7']);
  assert.match(p[0], /is not YYYY-MM-DD/); assert.match(p[1], /exact to the cent/); assert.match(p[2], /zero/); assert.match(p[3], /description is empty/); assert.match(p[4], /appears twice/);
  assert.match(problems('Date,Description,Debit,Credit\n2026-11-03,x,1.00,2.00\n')[0], /both Debit and Credit are filled/);
  assert.match(problems('Date,Description,Amount,Balance\n2026-11-03,x,1.00,1.2\n')[0], /balance is not exact/);
});

test('empty statements and oversized files are refused', () => {
  assert.match(problems('Date,Description,Amount\n')[0], /no transaction rows/);
  const big = 'Date,Description,Amount\n' + '2026-11-03,Deposit (sample),1.00\n'.repeat(Math.ceil(MAX_STATEMENT_BYTES / 30));
  assert.match(problems(big)[0], /larger than 1 MB/);
});
