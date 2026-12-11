// Shared display components for the platform admin pages: KPI tiles, aligned meter lists, status pills,
// key/value grids. Server-rendered, no script. Colour never carries meaning alone: every state has a
// text label and a symbol, and every bar has its figure beside it.
import { html, type Html } from './html.ts';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'mute';
const SYM: Record<Tone, string> = { ok: '✓', warn: '!', bad: '✕', info: '•', mute: '–' };

/** Status pill: symbol + text, toned. */
export const tag = (text: string, tone: Tone = 'mute') => html`<span class="tg tg-${tone}"><i aria-hidden="true">${SYM[tone]}</i>${text}</span>`;

/** KPI tile: label, value, optional one-line note. */
export const kpi = (label: string, value: string | number, note?: string, tone?: Tone) =>
  html`<div class="kpi${tone ? ' kpi-' + tone : ''}"><span class="kpi-l">${label}</span><b class="kpi-v">${value}</b>${note ? html`<span class="kpi-n">${note}</span>` : ''}</div>`;
export const kpiRow = (tiles: Html[]) => html`<div class="kpis">${tiles}</div>`;

/** Meter list: one row per named item, bars aligned, figure beside each bar. `of` is the whole the
 *  bar is measured against (shared across rows so lengths compare). The figure is the readable value. */
export function meters(rows: { label: string; n: number; figure?: string; note?: string }[], of: number, caption: string, empty = 'No data yet.'): Html {
  if (!rows.length) return html`<p class="empty">${empty}</p>`;
  const whole = Math.max(of, 1);
  return html`<ul class="meters" aria-label="${caption}">${rows.map(r => {
    const pct = Math.max(0, Math.min(100, Math.round((r.n / whole) * 100)));
    return html`<li title="${r.label}: ${r.figure ?? String(r.n)}"><span class="m-l">${r.label}${r.note ? html`<small>${r.note}</small>` : ''}</span>
      <span class="m-b" aria-hidden="true"><i style="width:${pct}%"></i></span><span class="m-f">${r.figure ?? String(r.n)}</span></li>`;
  })}</ul>`;
}

/** Key/value grid that keeps labels and values on one line at desktop and stacks on phones. */
export const facts = (rows: [string, Html | string | number][]) => html`<dl class="facts">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;

/** Section header inside a card: title on the left, optional aside on the right (wraps, never overlaps). */
export const head = (title: string, aside?: Html | string) => html`<div class="ch"><h2>${title}</h2>${aside ? html`<div class="ch-a">${aside}</div>` : ''}</div>`;
