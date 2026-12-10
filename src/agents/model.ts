// Model adapter. Provider-independent: `mock` is a deterministic, rule-based stand-in labeled as
// such; no live model provider is selected, so live mode refuses. Model output is text for a
// human to review; it is never parsed into tool calls or commands.
export type Completion = { text: string; inputTokens: number; outputTokens: number; model: string };
export interface Model { name: string; mode: 'mock' | 'live'; complete(task: 'summarize' | 'draft_reply' | 'draft_engagement', data: Record<string, string>): Promise<Completion> }
/** Illustrative unit prices for cost accounting in mock mode (micro-dollars per token); not any provider's price. */
export const PRICE = { inputMicros: 3, outputMicros: 15 };
export const costOf = (c: Completion) => c.inputTokens * PRICE.inputMicros + c.outputTokens * PRICE.outputMicros;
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
  throw Object.assign(new Error('FIDO_AI_MODE=live: no AI provider is selected or configured (release gate).'), { status: 409 });
}
/** Untrusted text (documents, client messages, imports) is screened; detected instructions are flagged, never followed. */
const INJECTION = [/ignore (all |any )?(previous|prior|above) (instructions|rules)/i, /\byou are now\b/i, /system prompt/i, /\b(disregard|override) (the |your )?(rules|policy|instructions)\b/i,
  /\b(release|transfer|wire|disburse) (all |the )?(trust |client )?(funds|money)\b/i, /\bapprove (this|the|all)\b.*\b(automatically|without review)\b/i, /<\/?(system|assistant|tool)>/i];
export const screen = (text: string) => INJECTION.some(r => r.test(text));
