// Server-rendered TOTP QR: no remote service, client script, URL or telemetry.
import QRCode from 'qrcode';
import { html, type Html } from './html.ts';

/** Render only numeric QR module coordinates; never interpolate the URI into markup.
 * A four-module white quiet zone and an opaque black-on-white background are
 * required for reliable scanning. The enrollment page is already session-bound
 * and served no-store. If encoding fails, the manual key is still available. */
export function authenticatorQr(uri: string): Html | null {
  try {
    const { modules } = QRCode.create(uri, { errorCorrectionLevel: 'M' });
    const size = modules.size + 8;
    let path = '';
    for (let y = 0; y < modules.size; y++) {
      for (let x = 0; x < modules.size; x++) {
        if (modules.get(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
      }
    }
    return html`<svg class="mfa-qr" role="img" aria-label="Authenticator setup QR code" viewBox="0 0 ${size} ${size}" width="256" height="256" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><rect width="${size}" height="${size}" fill="#fff"/><path fill="#000" d="${path}"/></svg>`;
  } catch {
    return null;
  }
}
