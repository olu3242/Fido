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

// ---------- OFX / QFX (synthetic files) ----------
import { looksLikeOfx, parseStatement, parseStatementOfx } from '../src/trust/statements.ts';
const trn = (type: string, d: string, amt: string, fitid: string, name: string, extra = '') =>
  `<STMTTRN>\n<TRNTYPE>${type}\n<DTPOSTED>${d}120000.000[-5:EST]\n<TRNAMT>${amt}\n<FITID>${fitid}\n${extra}<NAME>${name}\n</STMTTRN>`;
const SGML = (trns: string, ledger = '<LEDGERBAL>\n<BALAMT>3185.00\n<DTASOF>20261130\n</LEDGERBAL>', stmt = 'STMTRS') => `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20261201</SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<${stmt}>
<CURDEF>USD
<BANKACCTFROM><BANKID>000000000<ACCTID>SAMPLE-0005<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20261101
<DTEND>20261130
${trns}
</BANKTRANLIST>
${ledger}
</${stmt}></STMTTRNRS></BANKMSGSRSV1>
</OFX>
`;
const TRNS = [
  trn('CREDIT', '20261103', '5000.00', 'F-1', 'Deposit (sample)', '<REFNUM>DEP-501\n'),
  trn('XFER', '20261110', '-1500.00', 'F-2', 'Transfer to operating (sample)', '<REFNUM>EFT-1\n'),
  trn('CHECK', '20261124', '-300.00', 'F-3', 'Check 201 (sample)', '<CHECKNUM>CHK-201\n'),
  trn('FEE', '20261130', '-15.00', 'F-4', 'Service fee &amp; charges (sample)'),
].join('\n');

test('OFX 1.x (SGML): transactions, references, closing balance, period end', () => {
  const text = SGML(TRNS);
  assert.equal(looksLikeOfx(text), true);
  const p = parseStatement(text);
  assert.equal(p.format, 'ofx'); assert.equal(p.currency, 'USD'); assert.equal(p.fileEnd, '2026-11-30');
  assert.equal(p.fileClosingCents, 318500);
  assert.deepEqual(p.lines.map(l => [l.postedOn, l.amountCents, l.externalRef]), [
    ['2026-11-03', 500000, 'DEP-501'], ['2026-11-10', -150000, 'EFT-1'], ['2026-11-24', -30000, 'CHK-201'], ['2026-11-30', -1500, 'F-4']]);
  assert.equal(p.lines[3].description, 'Service fee & charges (sample)', 'XML escapes decoded, nothing else');
});

test('OFX 2.x (XML) reads the same; CSV is never mistaken for OFX', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<?OFX OFXHEADER="200" VERSION="211" SECURITY="NONE"?>\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD</CURDEF>
<BANKTRANLIST><DTSTART>20261101</DTSTART><DTEND>20261130</DTEND>
<STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20261103</DTPOSTED><TRNAMT>5000.00</TRNAMT><FITID>X-1</FITID><NAME>Deposit (sample)</NAME><MEMO>Retainer</MEMO></STMTTRN>
<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261124</DTPOSTED><TRNAMT>-300</TRNAMT><FITID>X-2</FITID><CHECKNUM>201</CHECKNUM><NAME>Check (sample)</NAME></STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>4700.00</BALAMT><DTASOF>20261130</DTASOF></LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const p = parseStatement(xml);
  assert.deepEqual(p.lines.map(l => [l.amountCents, l.externalRef, l.description]), [[500000, 'X-1', 'Deposit (sample) · Retainer'], [-30000, '201', 'Check (sample)']]);
  assert.equal(p.fileClosingCents, 470000);
  assert.equal(looksLikeOfx('Date,Description,Amount\n2026-11-03,<OFX> (sample),1.00\n'), false);
  assert.equal(parseStatement('Date,Description,Amount\n2026-11-03,Deposit (sample),1.00\n').format, 'csv');
});

test('OFX problems refuse the whole file with the transaction number', () => {
  const p = (text: string) => { try { parseStatementOfx(text); } catch (e) { return (e as StatementError).problems; } assert.fail('expected a StatementError'); };
  const bad = p(SGML([trn('CREDIT', '20261102', '1.00', 'A', 'ok'), trn('CREDIT', '20261103', '10.005', 'B', 'x'), trn('CREDIT', '20261199', '1.00', 'C', 'x'),
    trn('CREDIT', '20261104', '1.00', 'A', 'x'), '<STMTTRN>\n<TRNTYPE>CREDIT\n<DTPOSTED>20261105\n<TRNAMT>1.00\n<NAME>No id\n</STMTTRN>'].join('\n')));
  assert.deepEqual(bad.map(x => x.split(':')[0]), ['transaction 2', 'transaction 3', 'transaction 4', 'transaction 5']);
  assert.match(bad[0], /exact to the cent/); assert.match(bad[1], /not a date/); assert.match(bad[2], /appears twice/); assert.match(bad[3], /FITID is missing/);
  assert.match(p(SGML(TRNS, '', 'CCSTMTRS'))[0], /credit card statement/);
  assert.match(p(SGML(TRNS).replace('</STMTTRNRS>', '</STMTTRNRS><STMTTRNRS><STMTRS><CURDEF>USD</STMTRS></STMTTRNRS>'))[0], /2 account statements/);
  assert.match(p(SGML(''))[0], /no transactions/);
  assert.match(p(SGML(TRNS, '<LEDGERBAL>\n<BALAMT>31.855\n</LEDGERBAL>'))[0], /BALAMT/);
  assert.equal(parseStatementOfx(SGML(TRNS, '')).fileClosingCents, null, 'no ledger balance leaves the check to the person importing');
});

// ---------- BAI2 (synthetic files) ----------
import { parseStatement as parseAny, parseStatementBai2, looksLikeBai2 } from '../src/trust/statements.ts';
const BAI = (o: { acct1Total?: string; second03?: string; extra16?: string; noTrailer?: boolean } = {}) => [
  '01,SYNTHBANK,FIDOFIRM,261130,2359,1,,,2/',
  '02,FIDOFIRM,SYNTHBANK,1,261129,2359,USD,2/',
  '03,XXXX1234,USD,010,500000,,,015,750000,,/',
  '16,301,300000,,BR1,DEP-1,Deposit synthetic client/',
  '16,475,50000,,BR2,1001,Check 1001/',
  `49,${o.acct1Total ?? '1600000'},4/`,
  '98,1600000,1,6/',
  '02,FIDOFIRM,SYNTHBANK,1,261130,2359,USD,2/',
  o.second03 ?? '03,XXXX1234,USD,010,750000,,,015,700000,,/',
  o.extra16 ?? '16,495,50000,,BR3,,Wire out to payee/',
  '88,continued text',
  '49,1500000,4/',
  '98,1500000,1,6/',
  ...(o.noTrailer ? [] : ['99,3100000,2,14/']),
].join('\r\n');
const baiProblems = (t: string) => { try { parseStatementBai2(t); } catch (e) { assert.ok(e instanceof StatementError); return (e as StatementError).problems; } assert.fail('expected a StatementError'); };

test('BAI2: multi-day file, lines dated by their group, control totals checked, closing ledger (015) of the last day', () => {
  const f = BAI();
  assert.ok(looksLikeBai2(f));
  const p = parseAny(f);
  assert.equal(p.format, 'bai2');
  assert.equal(p.currency, 'USD');
  assert.equal(p.fileClosingCents, 700000);
  assert.equal(p.fileEnd, '2026-11-30');
  assert.deepEqual(p.lines, [
    { postedOn: '2026-11-29', amountCents: 300000, description: 'Commercial deposit · Deposit synthetic client', externalRef: 'DEP-1' },
    { postedOn: '2026-11-29', amountCents: -50000, description: 'Check paid · Check 1001', externalRef: '1001' },
    { postedOn: '2026-11-30', amountCents: -50000, description: 'Outgoing money transfer · Wire out to payee,continued text', externalRef: 'BR3' },
  ]);
  // A value-dated (V) line takes its value date; the fields after the funds type stay aligned.
  const v = parseStatementBai2(BAI({ extra16: '16,495,50000,V,261128,0900,BR3,,Wire out to payee/' }));
  assert.equal(v.lines[2]!.postedOn, '2026-11-28');
  assert.equal(v.lines[2]!.externalRef, 'BR3');
});

test('BAI2: wrong control totals, a second account, unknown codes and a cut-short file are refused whole', () => {
  assert.match(baiProblems(BAI({ acct1Total: '1600001' })).join(' '), /account control total/);
  assert.match(baiProblems(BAI({ second03: '03,XXXX9999,USD,010,750000,,,015,700000,,/' })).join(' '), /more than one account/);
  assert.match(baiProblems(BAI({ extra16: '16,750,50000,,BR3,,Loan/' })).join(' '), /neither a credit/);
  assert.match(baiProblems(BAI({ extra16: '16,495,5000.00,,BR3,,x/' })).join(' '), /not whole cents/);
  assert.match(baiProblems(BAI({ noTrailer: true })).join(' '), /no file trailer/);
  assert.match(baiProblems(BAI({ second03: '03,XXXX1234,JPY,010,750000,,,015,700000,,/' })).join(' '), /currency changes|not supported/);
  // CSV and OFX are not mistaken for BAI2.
  assert.equal(looksLikeBai2('Date,Description,Amount\n2026-11-01,x,1.00'), false);
});
