// Minimal multipart/form-data parser for one request (bounded size). Fields become a URLSearchParams;
// files are returned as buffers. Filenames and content types are untrusted and only stored as data.
import type { IncomingMessage } from 'node:http';

export type FilePart = { field: string; filename: string; contentType: string; bytes: Buffer };
export async function readMultipart(req: IncomingMessage, limit: number): Promise<{ fields: URLSearchParams; files: FilePart[] }> {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(req.headers['content-type'] ?? '');
  if (!m) throw Object.assign(new Error('Bad upload'), { status: 400 });
  const boundary = Buffer.from('--' + (m[1] ?? m[2]).trim());
  const chunks: Buffer[] = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('Upload too large'), { status: 413 }); chunks.push(c as Buffer); }
  const body = Buffer.concat(chunks);
  const fields = new URLSearchParams(); const files: FilePart[] = [];
  let pos = body.indexOf(boundary);
  while (pos >= 0) {
    const start = pos + boundary.length;
    if (body.subarray(start, start + 2).toString() === '--') break;
    const next = body.indexOf(boundary, start);
    if (next < 0) break;
    const part = body.subarray(start + 2, next - 2); // skip CRLF after boundary; drop CRLF before next
    const sep = part.indexOf('\r\n\r\n');
    if (sep > 0) {
      const head = part.subarray(0, sep).toString('utf8');
      const data = part.subarray(sep + 4);
      const name = /name="([^"]*)"/i.exec(head)?.[1] ?? '';
      const fn = /filename="([^"]*)"/i.exec(head)?.[1];
      const ct = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1] ?? 'application/octet-stream';
      if (fn !== undefined) { if (data.length) files.push({ field: name, filename: fn.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 160), contentType: ct.trim(), bytes: data }); }
      else { const v = data.toString('utf8'); if (v.includes('\u0000')) throw Object.assign(new Error('Invalid characters in form'), { status: 400 }); fields.append(name, v); }
    }
    pos = next;
  }
  return { fields, files };
}
