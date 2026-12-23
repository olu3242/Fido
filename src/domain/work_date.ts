// A missing or invalid zone cannot establish which calendar day governs a deadline.
export function localDay(at: Date, zone: string): string | null {
  if (!zone?.trim()) return null;
  try {
    const dt = new Intl.DateTimeFormat('en-CA', { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric' });
    const parts = Object.fromEntries(dt.formatToParts(at).map(p => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  } catch { return null; }
}
