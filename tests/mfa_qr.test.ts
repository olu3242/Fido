// QR enrollment uses synthetic keys only; independently decode the exact rendered modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { otpauthUri } from '../src/auth/totp.ts';
import { authenticatorQr } from '../src/http/mfa_qr.ts';
import { mfaEnrollPage } from '../src/http/views_admin.ts';

const jsQR = createRequire(import.meta.url)('jsqr') as (data: Uint8ClampedArray, width: number, height: number) => { data: string } | null;
const syntheticKey = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const uri = otpauthUri(syntheticKey, 'qr+fixture@example.test');

test('the SVG decodes to the exact TOTP URI with an opaque four-module quiet zone', () => {
  const markup = authenticatorQr(uri)!.__html;
  const size = Number(markup.match(/viewBox="0 0 (\d+) \d+"/)![1]);
  const modules = [...markup.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map(m => [Number(m[1]), Number(m[2])]);
  assert.ok(modules.length > 100);
  assert.ok(modules.every(([x,y]) => x>=4 && y>=4 && x<size-4 && y<size-4));
  assert.match(markup, /<rect[^>]+fill="#fff"/);
  assert.doesNotMatch(markup, /otpauth:|fixture@example|JBSWY3|<script|<image\b|href=/);
  const scale=6, width=size*scale, rgba=new Uint8ClampedArray(width*width*4).fill(255);
  for (const [x,y] of modules) for (let dy=0;dy<scale;dy++) for (let dx=0;dx<scale;dx++) {
    const i=((y*scale+dy)*width+x*scale+dx)*4; rgba[i]=rgba[i+1]=rgba[i+2]=0;
  }
  assert.equal(jsQR(rgba,width,width)?.data, uri);
});

test('QR is primary, manual key remains an accessible collapsed fallback, and verification retains CSRF and continuation', () => {
  const page=mfaEnrollPage(syntheticKey,uri,'synthetic-csrf','Retry the current code','synthetic-continuation12').__html;
  assert.match(page,/role="img" aria-label="Authenticator setup QR code"/);
  assert.match(page,/Scan this QR code with your authenticator app/);
  assert.match(page,/<details class="mfa-manual"\s*>/);
  assert.match(page,/class="secret">[A-Z2-7 ]+</);
  assert.doesNotMatch(page,/otpauth:\/\/|Setup URI|<script|<img[^>]+src="https?:/);
  assert.match(page,/method="post" action="\/app\/mfa\/enroll"/);
  assert.match(page,/name="_csrf" value="synthetic-csrf"/);
  assert.match(page,/name="continue" value="synthetic-continuation12"|name="continuation" value="synthetic-continuation12"/);
  assert.match(page,/Retry the current code/);
  const fallback=mfaEnrollPage(syntheticKey,'x'.repeat(10000),'synthetic-csrf').__html;
  assert.match(fallback,/<details class="mfa-manual"\s+open>/);
  assert.doesNotMatch(fallback,/class="mfa-qr"/);
});

test('QR and manual fallback are legible at desktop and mobile widths with scripts disabled', async () => {
  const {chromium}=createRequire(import.meta.url)('playwright');
  const browser=await chromium.launch(process.env.FIDO_TEST_CHROMIUM_PATH ? {executablePath:process.env.FIDO_TEST_CHROMIUM_PATH}:{});
  try {
    const css=readFileSync(new URL('../app/app.css',import.meta.url),'utf8');
    for (const width of [1360,390,320]) {
      const page=await browser.newPage({viewport:{width,height:900},javaScriptEnabled:false});
      await page.setContent('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body><main class="main">'+mfaEnrollPage(syntheticKey,uri,'synthetic-csrf').__html+'</main></body></html>');
      const qr=page.getByRole('img',{name:'Authenticator setup QR code'});
      const box=await qr.boundingBox(); assert.ok(box && box.width>=160 && box.width<=256 && Math.abs(box.width-box.height)<1 && box.x>=0 && box.x+box.width<=width);
      const key=page.locator('code.secret'); assert.equal(await key.isVisible(),false);
      await page.getByText('Cannot scan? Enter the setup key manually').click(); assert.equal(await key.isVisible(),true);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      assert.equal(await page.getByRole('button',{name:'Verify and continue'}).isEnabled(),true);
      await page.close();
    }
  } finally {await browser.close();}
});
