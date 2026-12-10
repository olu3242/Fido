// V01: work that must outlive the response. On Vercel the request context exposes waitUntil, which keeps
// the function alive until the promise settles; on a long-running server the promise simply runs.
// Failures are logged, never thrown into the request.
type Ctx = { get?: () => { waitUntil?: (p: Promise<unknown>) => void } | undefined };
export function background(p: Promise<unknown>, label: string) {
  const safe = p.catch(e => console.error(JSON.stringify({ level: 'error', msg: `${label} failed`, error: (e as Error).message })));
  const ctx = (globalThis as any)[Symbol.for('@vercel/request-context')] as Ctx | undefined;
  ctx?.get?.()?.waitUntil?.(safe);
  return safe;
}
