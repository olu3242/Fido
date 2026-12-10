// RFC 4180 CSV parsing for migration files. Content is untrusted data: it is parsed, never
// evaluated or followed; control characters are removed and every value is length-capped.
export type Table = { headers: string[]; rows: string[][] };

export function parseCsv(text: string, maxRows = 5000): Table {
  const src = text.replace(/^﻿/, '');
  const out: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i += 2; continue; } quoted = false; i++; continue; }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === '') { quoted = true; i++; continue; }
    if (ch === ',') { row.push(cell); cell = ''; i++; continue; }
    if (ch === '\r' || ch === '\n') {
      row.push(cell); cell = '';
      if (row.some(c => c !== '')) out.push(row);
      row = [];
      i += ch === '\r' && src[i + 1] === '\n' ? 2 : 1;
      if (out.length > maxRows + 1) throw Object.assign(new Error(`File has more than ${maxRows} rows; split it.`), { status: 400 });
      continue;
    }
    cell += ch; i++;
  }
  if (quoted) throw Object.assign(new Error('Unterminated quoted field.'), { status: 400 });
  row.push(cell);
  if (row.some(c => c !== '')) out.push(row);
  if (!out.length) throw Object.assign(new Error('The file is empty.'), { status: 400 });
  const [headers, ...rows] = out;
  return { headers: headers.map(h => clean(h, 80).toLowerCase()), rows };
}

/** Data, not instructions: normalize, drop control characters, cap length. */
export function clean(v: string | undefined, max = 500): string {
  return (v ?? '').normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, max);
}
