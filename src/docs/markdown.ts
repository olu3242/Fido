// Minimal, safe Markdown for the documentation center. Everything is escaped; raw HTML is never passed
// through. Supported: ## / ### headings (with ids for the table of contents), paragraphs, - and 1. lists
// (one level, plus "  - " sub-items), pipe tables, > notes, ``` code blocks, `code`, **bold**, *italic*,
// [links](href) to relative paths, #anchors, /docs, /app and https URLs, and ![alt](shot:ID) screenshots
// resolved through the screenshot register by the caller. No dependency, no runtime HTML parser.
import { esc } from '../http/html.ts';

export type Heading = { level: 2 | 3; id: string; text: string };
export type Rendered = { html: string; headings: Heading[]; text: string; links: string[]; shots: string[] };
export type ShotRenderer = (id: string, alt: string) => string | null;

export const slugify = (s: string) => s.toLowerCase().replace(/<[^>]*>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64) || 'section';

const SAFE_HREF = /^(\/(docs|app|portal)(\/|$|\?|#)|#[a-z0-9-]+$|https:\/\/)/i;

function inline(src: string, links: string[]): string {
  // Tokenise code spans first so their content is never formatted.
  const parts = src.split(/(`[^`]+`)/g);
  return parts.map(p => {
    if (/^`[^`]+`$/.test(p)) return `<code>${esc(p.slice(1, -1))}</code>`;
    let s = esc(p);
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text: string, href: string) => {
      const raw = href.replace(/&amp;/g, '&');
      links.push(raw);
      if (!SAFE_HREF.test(raw)) return text;
      const ext = /^https:\/\//i.test(raw);
      return `<a href="${esc(raw)}"${ext ? ' rel="noopener noreferrer"' : ''}>${text}</a>`;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
    return s;
  }).join('');
}

const plain = (s: string) => s.replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

export function render(md: string, shot: ShotRenderer = () => null): Rendered {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [], headings: Heading[] = [], links: string[] = [], shots: string[] = [], text: string[] = [];
  const used = new Set<string>();
  let i = 0;
  const uniq = (base: string) => { let id = base, n = 2; while (used.has(id)) id = `${base}-${n++}`; used.add(id); return id; };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = /^```/.exec(line);
    if (fence) {
      const body: string[] = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`); text.push(body.join(' '));
      continue;
    }
    const h = /^(#{2,3})\s+(.+)$/.exec(line);
    if (h) {
      const level = h[1].length as 2 | 3, t = plain(h[2].trim()), id = uniq(slugify(t));
      headings.push({ level, id, text: t }); text.push(t);
      out.push(`<h${level} id="${id}">${inline(h[2].trim(), links)}</h${level}>`); i++;
      continue;
    }
    const img = /^!\[([^\]]*)\]\(shot:([a-z0-9-]+)\)\s*$/.exec(line);
    if (img) {
      shots.push(img[2]);
      out.push(shot(img[2], img[1]) ?? `<p class="dc-missing">Screenshot not available: ${esc(img[2])}</p>`); i++;
      continue;
    }
    if (/^\|/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\|/.test(lines[i])) {
        rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())); i++;
      }
      const [head, sep, ...body] = rows;
      const isTable = sep && sep.every(c => /^:?-{2,}:?$/.test(c));
      const data = isTable ? body : rows.slice(1);
      text.push(rows.flat().join(' '));
      out.push(`<div class="scroll"><table class="tbl rt"><thead><tr>${head.map(c => `<th scope="col">${inline(c, links)}</th>`).join('')}</tr></thead><tbody>${data.map(r => `<tr>${r.map((c, k) => `<td data-label="${esc(plain(head[k] ?? ''))}">${inline(c, links)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) body.push(lines[i++].replace(/^>\s?/, ''));
      text.push(body.join(' '));
      out.push(`<aside class="dc-note">${body.map(b => `<p>${inline(b, links)}</p>`).join('')}</aside>`);
      continue;
    }
    const li = /^(\d+\.|-)\s+/.exec(line);
    if (li) {
      const ordered = li[1] !== '-';
      const items: { t: string; sub: string[] }[] = [];
      while (i < lines.length) {
        const m = /^(\d+\.|-)\s+(.*)$/.exec(lines[i]);
        const sub = /^\s{2,}-\s+(.*)$/.exec(lines[i]);
        if (m && (m[1] !== '-') === ordered) items.push({ t: m[2], sub: [] });
        else if (sub && items.length) items[items.length - 1].sub.push(sub[1]);
        else if (/^\s{2,}\S/.test(lines[i]) && items.length) items[items.length - 1].t += ' ' + lines[i].trim();
        else break;
        i++;
      }
      items.forEach(it => text.push(it.t, ...it.sub));
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map(it => `<li>${inline(it.t, links)}${it.sub.length ? `<ul>${it.sub.map(s => `<li>${inline(s, links)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</${tag}>`);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{2,3}\s|```|\||>|(\d+\.|-)\s|!\[)/.test(lines[i])) para.push(lines[i++].trim());
    if (!para.length) { para.push(lines[i++].trim()); }
    text.push(para.join(' '));
    out.push(`<p>${inline(para.join(' '), links)}</p>`);
  }
  return { html: out.join('\n'), headings, text: plain(text.join(' ')).replace(/\s+/g, ' ').trim(), links, shots };
}
