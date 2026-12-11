#!/usr/bin/env python3
"""Build Fido visual assets from assets/fido/assets.json (source of truth).

  masters (PNG, as supplied)        assets/fido/masters/<id>.png
  app screenshots (PNG, captured)   assets/fido/screens/<id>.png   (scripts/screenshots.mjs)
  -> responsive WebP variants       landing/assets/fido/images|screens/<id>-<w>.webp
  -> standalone SVG icons + sprite  landing/assets/fido/icons/*.svg, injected into landing/index.html
  -> manifest with sizes + SHA-256  assets/fido/manifest.json
  -> internal archive (not served)  var/Fido_Complete_Visual_Assets.zip

Requires Pillow with WebP support. Deterministic for the same inputs (except the zip timestamps).
"""
import hashlib, json, re, sys, zipfile
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'assets/fido'
WEB = ROOT / 'landing/assets/fido'
WIDTHS = (640, 1024, 1600)
QUALITY = 80

# 24x24, stroke=currentColor, round caps: one icon language for the landing page and the app.
ICONS = {
  'scale': '<path d="M12 3v18M8 21h8M5 7h14M5 7l-3 6a3 3 0 0 0 6 0zM19 7l-3 6a3 3 0 0 0 6 0z"/><circle cx="12" cy="4" r="1"/>',
  'bolt': '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  'chev': '<path d="M6 9l6 6 6-6"/>',
  'check': '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
  'team': '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
  'owner': '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.5 4.5-6.5 8-6.5s7 2 8 6.5"/>',
  'next': '<path d="M5 12h12M13 6l6 6-6 6"/>',
  'block': '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  'evidence': '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  'intake': '<path d="M4 13h4l2 3h4l2-3h4"/><path d="M5 13l2-8h10l2 8v6a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z"/>',
  'conflicts': '<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5L20 20M7.5 10h5"/>',
  'matters': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 14h6"/>',
  'documents': '<path d="M9 3h8l3 3v11a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M5 7v12a2 2 0 0 0 2 2h9M11 9h5M11 13h5"/>',
  'calendar': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 15h3"/>',
  'agents': '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9.5 16.5h5"/><circle cx="12" cy="3.5" r="1"/>',
  'trust': '<path d="M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>',
  'invoices': '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  'payments': '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
  'portal': '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><circle cx="12" cy="9.5" r="2"/><path d="M8.5 14c.7-1.4 2-2 3.5-2s2.8.6 3.5 2"/>',
  'security': '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  'analytics': '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  'integrations': '<path d="M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0zM12 16v5"/>',
  'audit': '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  'person': '<circle cx="12" cy="7" r="3.5"/><path d="M5 21v-1a7 7 0 0 1 14 0v1"/><path d="M15.5 13.5l2 2 3.5-3.5"/>',
  'estate': '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><circle cx="12" cy="14" r="3"/>',
  'imm': '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  'lit': '<path d="M12 3v18M7 21h10M4 7h16M6 7l-3 7a3 3 0 0 0 6 0zM18 7l-3 7a3 3 0 0 0 6 0z"/>',
  'family': '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-6h6v6"/>',
  'crim': '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  'pi': '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M12 11v6M9 14h6"/>',
  'corp': '<path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M3 21h18M8 8h3M8 12h3M8 16h3"/>',
  're': '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>',
}
ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def rel(p: Path) -> str:
    return p.relative_to(ROOT).as_posix()


def info(p: Path) -> dict:
    w, h = Image.open(p).size
    return {'path': rel(p), 'width': w, 'height': h, 'bytes': p.stat().st_size, 'sha256': sha(p)}


def variants(master: Path, out_dir: Path, ident: str) -> list:
    out_dir.mkdir(parents=True, exist_ok=True)
    im = Image.open(master).convert('RGB')
    w, h = im.size
    out = []
    for target in sorted({min(x, w) for x in WIDTHS}):
        dst = out_dir / f'{ident}-{target}.webp'
        im.resize((target, round(h * target / w)), Image.LANCZOS).save(dst, 'WEBP', quality=QUALITY, method=6)
        out.append(info(dst))
    return out


def build_icons() -> str:
    d = WEB / 'icons'
    d.mkdir(parents=True, exist_ok=True)
    for name, body in ICONS.items():
        (d / f'{name}.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" {ATTRS}>{body}</svg>\n')
    symbols = ''.join(f'<symbol id="i-{n}" {ATTRS}>{b}</symbol>' for n, b in ICONS.items())
    return f'<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>{symbols}</defs></svg>'


def inject_sprite(sprite: str):
    page = ROOT / 'landing/index.html'
    html = page.read_text()
    new, n = re.subn(r'<!--icons:start-->.*?<!--icons:end-->', f'<!--icons:start-->{sprite}<!--icons:end-->', html, flags=re.S)
    if n != 1:
        sys.exit('landing/index.html needs exactly one <!--icons:start--><!--icons:end--> block')
    page.write_text(new)


def main():
    spec = json.loads((SRC / 'assets.json').read_text())
    images = []
    for item in spec['images']:
        entry = {k: item[k] for k in ('id', 'aspect', 'status', 'prompt')}
        entry['prompt_full'] = f"{item['prompt']} {spec['suffix']}"
        master = SRC / 'masters' / f"{item['id']}.png"
        if item['status'] == 'supplied':
            if not master.exists():
                sys.exit(f'missing master for supplied asset {item["id"]}')
            entry.update(alt=item['alt'], provenance=spec['provenance_default'], master=info(master),
                         web=variants(master, WEB / 'images', item['id']))
        else:
            entry['blocker'] = 'Not supplied. Generate with the prompt above or import an owned photograph; do not substitute.'
        images.append(entry)

    screens = []
    for png in sorted((SRC / 'screens').glob('*.png')):
        screens.append({'id': png.stem, 'kind': 'application screenshot',
                        'provenance': 'Captured from the running demo build by scripts/screenshots.mjs. Synthetic data.',
                        'master': info(png), 'web': variants(png, WEB / 'screens', png.stem)})

    inject_sprite(build_icons())
    brand = [info(p) for p in sorted((SRC / 'brand').glob('*')) if p.is_file()]
    manifest = {'version': spec['version'], 'images': images, 'screens': screens, 'brand': brand,
                'icons': sorted(rel(p) for p in (WEB / 'icons').glob('*.svg'))}
    (SRC / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')

    archive = ROOT / 'var/Fido_Complete_Visual_Assets.zip'
    archive.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
        for base in (SRC, WEB):
            for p in sorted(base.rglob('*')):
                if p.is_file():
                    z.write(p, rel(p))
        for extra in ('docs/BRAND.md',):
            if (ROOT / extra).exists():
                z.write(ROOT / extra, extra)
    ok = sum(1 for i in images if i['status'] == 'supplied')
    print(f'{ok}/{len(images)} photographs, {len(screens)} screenshots, {len(ICONS)} icons -> {rel(archive)}')


if __name__ == '__main__':
    main()
