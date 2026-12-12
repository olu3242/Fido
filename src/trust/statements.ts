// Bank statement files for three-way reconciliation. A statement is untrusted data: it is parsed, never
// evaluated or followed. Money is integer cents end to end, so an amount that is not exact to the cent is
// refused rather than rounded, and a file with any bad row is refused whole (no partial statements).
// Supports the common CSV shapes: one signed Amount column, or separate Debit/Credit (Withdrawal/Deposit)
// columns; ISO (YYYY-MM-DD) or US (M/D/YYYY) dates; an optional running Balance column used to cross-check
// the closing balance the person enters. OFX/QFX (1.x SGML and 2.x XML bank statements) are read too.
// BAI2 is not supported.
import { parseCsv, clean } from '../migrate/csv.ts';

export type StatementLine = { postedOn: string; amountCents: number; description: string; externalRef?: string };
export type ParsedStatement = { lines: StatementLine[]; fileClosingCents: number | null; columns: Record<string, string>; format?: 'csv' | 'ofx'; currency?: string; fileEnd?: string };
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

/** One entry point for uploaded or pasted statements: OFX/QFX by its header, otherwise CSV. */
export const parseStatement = (text: string): ParsedStatement => looksLikeOfx(text) ? parseStatementOfx(text) : { ...parseStatementCsv(text), format: 'csv' };
