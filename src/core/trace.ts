// G39: W3C Trace Context (traceparent) propagation. Each request continues a valid inbound trace or starts
// one; the trace ID appears in the response header and every log line, and is forwarded on outbound
// provider calls and recorded on worker runs. No exporter or collector is configured (none approved):
// this is correlation, not a tracing backend.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

export type Trace = { traceId: string; spanId: string; sampled: boolean };
const store = new AsyncLocalStorage<Trace>();
const RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

/** Parses an inbound header; invalid or all-zero IDs start a new trace (per the spec). */
export function fromHeader(h: string | undefined): Trace {
  const m = RE.exec((h ?? '').trim().toLowerCase());
  const span = randomBytes(8).toString('hex');
  if (m && !/^0+$/.test(m[1]) && !/^0+$/.test(m[2])) return { traceId: m[1], spanId: span, sampled: (parseInt(m[3], 16) & 1) === 1 };
  return { traceId: randomBytes(16).toString('hex'), spanId: span, sampled: false };
}
export const header = (t: Trace) => `00-${t.traceId}-${t.spanId}-${t.sampled ? '01' : '00'}`;
export const current = () => store.getStore();
export const withTrace = <T>(t: Trace, fn: () => T) => store.run(t, fn);
/** A child span for an outbound call within the current trace (or a fresh trace outside a request). */
export function outbound(): string { const t = current() ?? fromHeader(undefined); return header({ ...t, spanId: randomBytes(8).toString('hex') }); }
