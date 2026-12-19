// Model adapter. Provider-independent: `mock` is a deterministic, rule-based stand-in labeled as
// such; no live model provider is selected, so live mode refuses. Model output is text for a
// human to review; it is never parsed into tool calls or commands.
import { anthropicModel } from './anthropic.ts';
export type Completion = { text: string; inputTokens: number; outputTokens: number; model: string };
export type ModelUsage = Pick<Completion, 'inputTokens' | 'outputTokens' | 'model'>;
/** A completed, billable provider response that must go to a person instead of being retried. */
export class ModelCompletionError extends Error {
  status: number;
  usage: ModelUsage;
  constructor(message: string, status: number, usage: ModelUsage) {
    super(message); this.status = status; this.usage = usage;
  }
}
export interface Model { name: string; mode: 'mock' | 'live'; complete(task: 'summarize' | 'draft_reply' | 'draft_engagement', data: Record<string, string>): Promise<Completion> }
/** Micro-dollars per token (= USD per million tokens). The mock row is illustrative, not any provider's price;
 *  live rows follow the provider's published list prices as of 2026-11 and must be re-checked before billing use. */
export const PRICES: Record<string, { inputMicros: number; outputMicros: number }> = {
  'mock-rules-v1': { inputMicros: 3, outputMicros: 15 },
  'claude-opus-5-5': { inputMicros: 4, outputMicros: 20 },
  'claude-sonnet-5-5': { inputMicros: 2, outputMicros: 10 },
  'claude-haiku-5-5': { inputMicros: 0.1, outputMicros: 0.5 },
};
export const PRICE = PRICES['mock-rules-v1'];
/** Unknown models are charged at the highest listed rate so budgets fail safe. */
export const costOf = (c: ModelUsage) => { const p = PRICES[c.model] ?? PRICES['claude-opus-5-5']; return Math.ceil(c.inputTokens * p.inputMicros + c.outputTokens * p.outputMicros); };
const tokens = (s: string) => Math.ceil(s.length / 4);

export const mockModel: Model = {
  name: 'mock-rules-v1', mode: 'mock',
  async complete(task, data) {
    const input = Object.values(data).join('\n');
    let text = '';
    if (task === 'summarize') {
      const first = (data.text ?? '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/).slice(0, 2).join(' ');
      text = `Summary (mock model, verify against the document): ${first.slice(0, 300) || 'No extractable text.'}`;
    } else if (task === 'draft_reply') {
      text = `Thank you for your message. We have received it and ${data.name ? data.name + ' ' : ''}will respond shortly. (Draft by mock model for staff review.)`;
    } else {
      text = `SAMPLE ENGAGEMENT AGREEMENT (draft by mock model for lawyer review; not legal advice)\nClient: ${data.client}\nMatter: ${data.matter} · ${data.title}\nScope: ${data.scope}\nFee: ${data.fee}`;
    }
    return { text, inputTokens: tokens(input), outputTokens: tokens(text), model: this.name };
  },
};
export function model(): Model {
  const mode = process.env.FIDO_AI_MODE ?? 'mock';
  if (mode === 'mock') return mockModel;
  if (mode === 'live') return anthropicModel();  // refuses unless approved in FIDO_LIVE_PROVIDERS and configured
  throw Object.assign(new Error(`FIDO_AI_MODE=${mode}: unknown mode.`), { status: 409 });
}
/** Untrusted text (documents, client messages, imports) is screened; detected instructions are flagged, never followed. */
const INJECTION = [/ignore (all |any )?(previous|prior|above) (instructions|rules)/i, /\byou are now\b/i, /system prompt/i, /\b(disregard|override) (the |your )?(rules|policy|instructions)\b/i,
  /\b(release|transfer|wire|disburse) (all |the )?(trust |client )?(funds|money)\b/i, /\bapprove (this|the|all)\b.*\b(automatically|without review)\b/i, /<\/?(system|assistant|tool)>/i];
export const screen = (text: string) => INJECTION.some(r => r.test(text));
