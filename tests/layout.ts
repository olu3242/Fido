// Browser-side layout audit shared by the UI tests. Runs inside the page (Playwright evaluate).
// Faults: two visible text boxes overlapping (per line box, so a wrapped inline element is not mistaken
// for an overlap), text squeezed to a sliver (letter-per-line), a status pill without text, and
// horizontal page overflow. Content inside a closed <details> is not visible and is skipped.
export const audit = (page: any) => page.evaluate(() => {
  const vis = (e: Element) => {
    const s = getComputedStyle(e);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    for (let d = e.closest('details'); d; d = d.parentElement?.closest('details') ?? null)
      if (!(d as HTMLDetailsElement).open && e.closest('summary')?.parentElement !== d) return false;
    return true;
  };
  const leaves = [...document.querySelectorAll('main *')].filter(e => vis(e) && ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim()) || ['INPUT', 'SELECT', 'BUTTON', 'TEXTAREA'].includes(e.tagName)));
  const boxes = leaves.flatMap(e => [...e.getClientRects()].filter(r => r.width > 0 && r.height > 0).map(r => ({ e, r })));
  const overlaps: string[] = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.e === b.e || a.e.contains(b.e) || b.e.contains(a.e)) continue;
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (x > 2 && y > 2) overlaps.push(`${(a.e.textContent || a.e.tagName).trim().slice(0, 24)} × ${(b.e.textContent || b.e.tagName).trim().slice(0, 24)}`);
  }
  const slivers = leaves.map(e => ({ e, r: e.getBoundingClientRect() })).filter(b => b.e.tagName !== 'I' && b.r.width > 0 && b.r.width < 30 && b.r.height > 60 && (b.e.textContent || '').trim().length > 6).map(b => (b.e.textContent || '').trim().slice(0, 24));
  const states = [...document.querySelectorAll('.tg')].filter(t => !(t.textContent || '').replace(/[✓!✕•–]/g, '').trim()).length;
  return { overlaps: [...new Set(overlaps)], slivers, states, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
});
