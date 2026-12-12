// Bank statement files for three-way reconciliation. A statement is untrusted data: it is parsed, never
// evaluated or followed. Money is integer cents end to end, so an amount that is not exact to the cent is
// refused rather than rounded, and a file with any bad row is refused whole (no partial statements).
// Supports the common CSV shapes: one signed Amount column, or separate Debit/Credit (Withdrawal/Deposit)
// columns; ISO (YYYY-MM-DD) or US (M/D/YYYY) dates; an optional running Balance column used to cross-check
// the closing balance the person enters. OFX/QFX (1.x SGML and 2.x XML bank statements) and BAI2 (cash
// management balance reporting, prior-day or multi-day) are read too.
import { parseCsv, clean } from '../migrate/csv.ts';

export type StatementLine = { postedOn: string; amountCents: number; description: string; externalRef?: string };
export type ParsedStatement = { lines: StatementLine[]; fileClosingCents: number | null; columns: Record<string, string>; format?: 'csv' | 'ofx' | 'bai2'; currency?: string; fileEnd?: string };
export class StatementError extends Error {
  status = 400; code = 'bad_statement'; problems: string[];
  constructor(problems: string[]) { super(problems.slice(0, 5).join('; ') + (problems.length > 5 ? ` (+${problems.length - 5} more)` : '')); this.problems = problems; }
}

const ALIASES: Record<string, string[]> = {
  date: ['date', 'posted', 'posted on', 'posting date', 'post date', 'transaction date', 'value date'],
  description: ['description', 'memo', 'details', 'narrative', 'payee', 'name', 'transaction'],
  amount: ['amount', 'amount (usd)', 'net amount', 'transaction amount'],
  debit: ['debit', 'debits', 'withdrawal', 'withdrawals', 'debit amount', 'money out'],
  credit: ['credit', 'credits', 'deposit', 'deposits', 'credit amount', 'money in'],
  reference: ['reference', 'ref', 'check', 'check number', 'check #', 'check no', 'transaction id', 'id', 'fitid'],
  balance: ['balance', 'running balance', 'ledger balance'],
};
export const MAX_STATEMENT_BYTES = 1_000_000;

/** "1,234.56", "-12.00", "(12.00)", "$1,234", "+5.10" → cents. Anything else (thousandths, stray text) → null. */
export function parseMoney(raw: string): number | null {
  let s = raw.replace(/\s+/g, '');
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  let signed = neg;
  for (let pass = 0; pass < 2; pass++) {  // one sign and one currency symbol, in either order: "-$12.00", "$-12.00"
    if (/^[-+]/.test(s)) { if (signed) return null; signed = true; neg = s[0] === '-'; s = s.slice(1); }
    s = s.replace(/^\$/, '');
  }
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{2})?$/.test(s)) return null;
  const [whole, frac = '00'] = s.replace(/,/g, '').split('.');
  const n = Number(whole) * 100 + Number(frac);
  return Number.isSafeInteger(n) ? (neg ? -n : n) : null;
}

/** ISO or US dates; the calendar date must exist. */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  let r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (r) [y, m, d] = [+r[1], +r[2], +r[3]];
  else if ((r = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) [m, d, y] = [+r[1], +r[2], +r[3]];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

export function parseStatementCsv(text: string): ParsedStatement {
  if (Buffer.byteLength(text, 'utf8') > MAX_STATEMENT_BYTES) throw new StatementError(['The statement file is larger than 1 MB; split it by period']);
  let table;
  try { table = parseCsv(text, 5000); } catch (e) { throw new StatementError([(e as Error).message]); }
  const col: Record<string, number> = {};
  for (const [k, names] of Object.entries(ALIASES)) {
    const i = table.headers.findIndex(h => names.includes(h.replace(/\s+/g, ' ').trim()));
    if (i >= 0) col[k] = i;
  }
  const missing: string[] = [];
  if (col.date === undefined) missing.push('a Date column');
  if (col.description === undefined) missing.push('a Description column');
  const split = col.debit !== undefined || col.credit !== undefined;
  if (col.amount === undefined && !(col.debit !== undefined && col.credit !== undefined)) missing.push('an Amount column, or both Debit and Credit columns');
  if (col.amount !== undefined && split) missing.push('either an Amount column or Debit/Credit columns, not both');
  if (missing.length) throw new StatementError([`The header row needs ${missing.join(' and ')}. Found: ${table.headers.join(', ') || 'nothing'}`]);

  const problems: string[] = [], lines: StatementLine[] = [], balances: { on: string; cents: number }[] = [];
  const refs = new Set<string>();
  table.rows.forEach((row, idx) => {
    const n = idx + 2;  // 1-based, after the header row
    const get = (k: string) => (col[k] === undefined ? '' : (row[col[k]] ?? '').trim());
    const postedOn = parseDate(get('date'));
    if (!postedOn) { problems.push(`row ${n}: date "${clean(get('date'), 20)}" is not YYYY-MM-DD or M/D/YYYY`); return; }
    let amount: number | null;
    if (col.amount !== undefined) amount = parseMoney(get('amount'));
    else {
      const d = get('debit'), c = get('credit');
      if (d && c) { problems.push(`row ${n}: both Debit and Credit are filled`); return; }
      const v = parseMoney(d || c);
      amount = v === null ? null : d ? -Math.abs(v) : Math.abs(v);
    }
    if (amount === null) { problems.push(`row ${n}: amount is not exact to the cent`); return; }
    if (amount === 0) { problems.push(`row ${n}: amount is zero`); return; }
    const description = clean(get('description'), 200);
    if (!description) { problems.push(`row ${n}: description is empty`); return; }
    const ref = clean(get('reference'), 80) || undefined;
    if (ref) { if (refs.has(ref)) { problems.push(`row ${n}: reference "${ref}" appears twice`); return; } refs.add(ref); }
    if (col.balance !== undefined && get('balance')) {
      const b = parseMoney(get('balance'));
      if (b === null) { problems.push(`row ${n}: balance is not exact to the cent`); return; }
      balances.push({ on: postedOn, cents: b });
    }
    lines.push({ postedOn, amountCents: amount, description, externalRef: ref });
  });
  if (problems.length) throw new StatementError(problems);
  if (!lines.length) throw new StatementError(['The statement has no transaction rows']);
  // Banks list newest-first or oldest-first; the closing balance is the one on the latest-dated end of the file.
  let fileClosingCents: number | null = null;
  if (balances.length) fileClosingCents = balances[0].on > balances[balances.length - 1].on ? balances[0].cents : balances[balances.length - 1].cents;
  const columns = Object.fromEntries(Object.entries(col).map(([k, i]) => [k, table.headers[i]]));
  return { lines, fileClosingCents, columns };
}

// ---------- OFX / QFX ----------
// Tags are read with plain patterns: no DTD, no entity expansion beyond the five XML escapes, nothing executed.
// OFX 1.x leaf elements have no closing tag; aggregates (STMTTRN, LEDGERBAL…) always do, in both versions.
export const looksLikeOfx = (text: string) => /^\uFEFF?\s*(OFXHEADER\s*:|<\?xml[^>]*\?>\s*<\?OFX\b|<OFX>)/i.test(text);
const unescape = (v: string) => v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const leaf = (block: string, tag: string) => { const m = new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i').exec(block); return m ? unescape((m[1] ?? '').trim()) : ''; };
const ofxDate = (v: string) => /^\d{8}/.test(v) ? parseDate(`${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`) : null;

export function parseStatementOfx(text: string): ParsedStatement {
  if (Buffer.byteLength(text, 'utf8') > MAX_STATEMENT_BYTES) throw new StatementError(['The statement file is larger than 1 MB; split it by period']);
  const body = text.slice(Math.max(0, text.search(/<OFX>/i)));
  if (/<CCSTMTRS>/i.test(body) && !/<STMTRS>/i.test(body)) throw new StatementError(['This is a credit card statement; a trust account statement is a bank statement (STMTRS)']);
  const stmts = body.match(/<STMTRS>[\s\S]*?<\/STMTRS>/gi) ?? [];
  if (!stmts.length) throw new StatementError(['No bank statement (STMTRS) found in the OFX file']);
  if (stmts.length > 1) throw new StatementError([`The file holds ${stmts.length} account statements; export one account per file`]);
  const st = stmts[0]!;
  const currency = leaf(st, 'CURDEF').toUpperCase() || undefined;
  const problems: string[] = [], lines: StatementLine[] = [], refs = new Set<string>();
  const trns = st.match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/gi) ?? [];
  trns.forEach((t, idx) => {
    const n = idx + 1;
    const postedOn = ofxDate(leaf(t, 'DTPOSTED'));
    if (!postedOn) { problems.push(`transaction ${n}: DTPOSTED "${clean(leaf(t, 'DTPOSTED'), 20)}" is not a date`); return; }
    const amount = parseMoney(leaf(t, 'TRNAMT'));
    if (amount === null) { problems.push(`transaction ${n}: TRNAMT is not exact to the cent`); return; }
    if (amount === 0) { problems.push(`transaction ${n}: amount is zero`); return; }
    const name = clean(leaf(t, 'NAME'), 200), memo = clean(leaf(t, 'MEMO'), 200);
    const description = clean(name && memo && memo !== name ? `${name} · ${memo}` : name || memo || leaf(t, 'TRNTYPE'), 200);
    if (!description) { problems.push(`transaction ${n}: no NAME or MEMO`); return; }
    const fitid = clean(leaf(t, 'FITID'), 80);
    if (!fitid) { problems.push(`transaction ${n}: FITID is missing`); return; }
    if (refs.has(fitid)) { problems.push(`transaction ${n}: FITID "${fitid}" appears twice`); return; }
    refs.add(fitid);
    // The check number or bank reference is what a Fido entry's reference matches; FITID is the bank's own id.
    const externalRef = clean(leaf(t, 'CHECKNUM'), 80) || clean(leaf(t, 'REFNUM'), 80) || fitid;
    lines.push({ postedOn, amountCents: amount, description, externalRef });
  });
  if (problems.length) throw new StatementError(problems);
  if (!lines.length) throw new StatementError(['The statement has no transactions (STMTTRN)']);
  const ledger = /<LEDGERBAL>[\s\S]*?<\/LEDGERBAL>/i.exec(st)?.[0] ?? '';
  let fileClosingCents: number | null = null;
  if (ledger) {
    fileClosingCents = parseMoney(leaf(ledger, 'BALAMT'));
    if (fileClosingCents === null) throw new StatementError(['LEDGERBAL BALAMT is not exact to the cent']);
  }
  const fileEnd = ofxDate(leaf(/<BANKTRANLIST>[\s\S]*?<\/BANKTRANLIST>/i.exec(st)?.[0] ?? '', 'DTEND')) ?? undefined;
  return { lines, fileClosingCents, columns: { format: 'OFX' }, format: 'ofx', currency, fileEnd };
}

// ---------- BAI2 ----------
// Records: 01 file, 02 group (one as-of date), 03 account (balances), 16 transaction, 88 continuation,
// 49/98/99 trailers with control totals and record counts, which are checked. Amounts carry no decimal point
// (two implied decimals). A 16 record has no date of its own: it takes its group's as-of date, or its value
// date when the funds type is V. One account per file, across any number of daily groups.
export const looksLikeBai2 = (text: string) => /^﻿?\s*01,/.test(text);
const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'CLP', 'VND', 'ISK']);
const BAI_TYPES: Record<string, string> = {
  '108': 'Credit (any type)', '142': 'ACH credit received', '165': 'Preauthorized ACH credit', '169': 'Miscellaneous ACH credit',
  '175': 'Check deposit package', '195': 'Incoming money transfer', '201': 'Book transfer credit', '206': 'Book transfer credit',
  '301': 'Commercial deposit', '354': 'Interest credit', '399': 'Miscellaneous credit',
  '408': 'Debit (any type)', '451': 'ACH debit received', '455': 'Preauthorized ACH debit', '469': 'Miscellaneous ACH debit',
  '475': 'Check paid', '495': 'Outgoing money transfer', '501': 'Book transfer debit', '506': 'Book transfer debit',
  '555': 'Deposited item returned', '698': 'Miscellaneous fee', '699': 'Miscellaneous debit',
};
const baiDate = (v: string) => /^\d{6}$/.test(v) ? parseDate(`20${v.slice(0, 2)}-${v.slice(2, 4)}-${v.slice(4, 6)}`) : null;
const baiAmount = (v: string): number | null => {
  if (v === '') return 0;
  if (!/^[+-]?\d{1,15}$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
};
/** Fields that follow a funds type code, so the reader stays aligned on what comes after it. */
function skipFunds(f: string[], i: number): number | null {
  const t = (f[i] ?? '').toUpperCase();
  if (['', '0', '1', '2', 'Z'].includes(t)) return i + 1;
  if (t === 'V') return i + 3;
  if (t === 'S') return i + 4;
  if (t === 'D') { const n = Number(f[i + 1]); return Number.isInteger(n) && n >= 0 && n < 50 ? i + 2 + 2 * n : null; }
  return null;
}

export function parseStatementBai2(text: string): ParsedStatement {
  if (Buffer.byteLength(text, 'utf8') > MAX_STATEMENT_BYTES) throw new StatementError(['The statement file is larger than 1 MB; split it by period']);
  // Physical lines → logical records (an 88 continues the record before it).
  const records: { code: string; body: string; line: number; physical: number }[] = [];
  text.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
    const l = raw.trim();
    if (!l) return;
    const code = l.slice(0, 2);
    if (code === '88') {
      const prev = records[records.length - 1];
      if (!prev) throw new StatementError([`line ${i + 1}: a continuation (88) record has nothing to continue`]);
      prev.body = prev.body.replace(/\/$/, '') + ',' + l.slice(3);
      prev.physical++;
    } else records.push({ code, body: l.slice(3), line: i + 1, physical: 1 });
  });
  const problems: string[] = [], lines: StatementLine[] = [], refs = new Set<string>();
  let account: string | null = null, currency: string | undefined, groupDate: string | null = null, groupCurrency: string | undefined;
  let acctTotal = 0, acctRecords = 0, inAccount = false, fileTotal = 0, groupTotal = 0, fileRecords = 0, groupRecords = 0, groups = 0, accountsInGroup = 0;
  let closing: { on: string; cents: number } | null = null, latest: string | undefined;
  const fields = (b: string) => b.replace(/\/$/, '').split(',');
  for (const r of records) {
    fileRecords += r.physical; groupRecords += r.physical;
    if (inAccount) acctRecords += r.physical;
    const at = `line ${r.line}`;
    switch (r.code) {
      case '01': { const f = fields(r.body); if (f[7] !== undefined && f[7] !== '' && f[7] !== '2') problems.push(`${at}: version ${f[7]} is not BAI2`); break; }
      case '02': {
        const f = fields(r.body);
        groupDate = baiDate(f[3] ?? '');
        if (!groupDate) problems.push(`${at}: group as-of date "${clean(f[3] ?? '', 10)}" is not YYMMDD`);
        groupCurrency = (f[5] ?? '').toUpperCase() || 'USD';
        groups++; groupTotal = 0; groupRecords = r.physical; accountsInGroup = 0;
        break;
      }
      case '03': {
        const f = fields(r.body);
        const acct = (f[0] ?? '').trim();
        if (account !== null && acct !== account) { problems.push(`${at}: the file holds more than one account; export one account per file`); break; }
        account = acct;
        const cur = (f[1] ?? '').toUpperCase() || groupCurrency || 'USD';
        if (currency && cur !== currency) problems.push(`${at}: currency changes from ${currency} to ${cur}`);
        currency = cur;
        if (ZERO_DECIMAL.has(cur)) problems.push(`${at}: ${cur} amounts are not supported`);
        inAccount = true; acctRecords = r.physical; acctTotal = 0; accountsInGroup++;
        for (let i = 2; i < f.length && f[i] !== '';) {  // repeating: type code, amount, item count, funds type (+ funds fields)
          const type = f[i]!, amt = baiAmount(f[i + 1] ?? '');
          if (amt === null) { problems.push(`${at}: balance amount for type ${clean(type, 5)} is not whole cents`); break; }
          acctTotal += amt;
          if (type === '015' && groupDate && (!closing || groupDate >= closing.on)) closing = { on: groupDate, cents: amt };
          const next = skipFunds(f, i + 3);
          if (next === null) { problems.push(`${at}: unknown funds type "${clean(f[i + 3] ?? '', 3)}"`); break; }
          i = next;
        }
        break;
      }
      case '16': {
        if (!inAccount || !groupDate) { problems.push(`${at}: transaction outside an account`); break; }
        // The text field is last and may itself hold commas or slashes: split only the fixed fields.
        const f = r.body.split(',');
        const type = f[0] ?? '', amt = baiAmount(f[1] ?? '');
        if (!/^\d{3}$/.test(type)) { problems.push(`${at}: type code "${clean(type, 5)}" is not three digits`); break; }
        if (amt === null) { problems.push(`${at}: amount is not whole cents`); break; }
        let valueDate: string | null = null;
        if ((f[2] ?? '').toUpperCase() === 'V') valueDate = baiDate(f[3] ?? '');
        const after = skipFunds(f, 2);
        if (after === null) { problems.push(`${at}: unknown funds type "${clean(f[2] ?? '', 3)}"`); break; }
        const bankRef = clean(f[after] ?? '', 80), custRef = clean(f[after + 1] ?? '', 80);
        const textField = clean(f.slice(after + 2).join(',').replace(/\/$/, ''), 200);
        acctTotal += amt;
        const n = Number(type);
        if (n === 890 && amt === 0) break;  // non-monetary information
        const sign = n >= 100 && n <= 399 ? 1 : n >= 400 && n <= 699 ? -1 : 0;
        if (!sign) { problems.push(`${at}: type code ${type} is neither a credit (100–399) nor a debit (400–699)`); break; }
        if (amt <= 0) { problems.push(`${at}: amount is zero`); break; }
        const key = bankRef ? `${bankRef}|${custRef}` : '';
        if (key) { if (refs.has(key)) { problems.push(`${at}: bank reference "${bankRef}" appears twice`); break; } refs.add(key); }
        const postedOn = valueDate ?? groupDate;
        const kindText = BAI_TYPES[type] ?? `${sign > 0 ? 'Credit' : 'Debit'} (BAI type ${type})`;
        const description = clean(textField && textField !== kindText ? `${kindText} · ${textField}` : kindText, 200);
        lines.push({ postedOn, amountCents: sign * amt, description, externalRef: custRef || bankRef || undefined });
        if (!latest || postedOn > latest) latest = postedOn;
        break;
      }
      case '49': {
        const f = fields(r.body);
        if (!inAccount) { problems.push(`${at}: account trailer without an account`); break; }
        const total = baiAmount(f[0] ?? ''), count = Number(f[1]);
        if (total === null || total !== acctTotal) problems.push(`${at}: account control total ${clean(f[0] ?? '', 18)} does not equal the sum of the account's amounts (${acctTotal})`);
        if (!(Number.isInteger(count) && count === acctRecords)) problems.push(`${at}: account record count ${clean(f[1] ?? '', 8)} does not equal ${acctRecords}`);
        groupTotal += acctTotal; inAccount = false;
        break;
      }
      case '98': {
        const f = fields(r.body);
        const total = baiAmount(f[0] ?? '');
        if (total === null || total !== groupTotal) problems.push(`${at}: group control total does not equal the sum of its accounts`);
        if (Number(f[1]) !== accountsInGroup) problems.push(`${at}: group account count ${clean(f[1] ?? '', 6)} does not equal ${accountsInGroup}`);
        if (Number(f[2]) !== groupRecords) problems.push(`${at}: group record count ${clean(f[2] ?? '', 8)} does not equal ${groupRecords}`);
        fileTotal += groupTotal; groupDate = null;
        break;
      }
      case '99': {
        const f = fields(r.body);
        const total = baiAmount(f[0] ?? '');
        if (total === null || total !== fileTotal) problems.push(`${at}: file control total does not equal the sum of its groups`);
        if (Number(f[1]) !== groups) problems.push(`${at}: file group count ${clean(f[1] ?? '', 6)} does not equal ${groups}`);
        if (Number(f[2]) !== fileRecords) problems.push(`${at}: file record count ${clean(f[2] ?? '', 8)} does not equal ${fileRecords}`);
        break;
      }
      default: problems.push(`${at}: unknown record type "${clean(r.code, 4)}"`);
    }
    if (problems.length > 50) break;
  }
  if (!records.length || records[0]!.code !== '01') problems.push('The file does not start with a BAI2 file header (01)');
  if (records.length && records[records.length - 1]!.code !== '99') problems.push('The file has no file trailer (99); it may be cut short');
  if (problems.length) throw new StatementError(problems);
  if (!lines.length) throw new StatementError(['The statement has no transactions (16 records)']);
  const c = closing as { on: string; cents: number } | null;
  return { lines, fileClosingCents: c ? c.cents : null, columns: { format: 'BAI2' }, format: 'bai2', currency, fileEnd: c?.on ?? latest };
}

/** One entry point for uploaded or pasted statements: OFX/QFX or BAI2 by their headers, otherwise CSV. */
export const parseStatement = (text: string): ParsedStatement =>
  looksLikeOfx(text) ? parseStatementOfx(text) : looksLikeBai2(text) ? parseStatementBai2(text) : { ...parseStatementCsv(text), format: 'csv' };
