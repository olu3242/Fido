import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createApp} from '../src/http/server.ts';
import {world,person,firm} from './helpers.ts';
const require=createRequire(import.meta.url);
let chromium;try{({chromium}=require('playwright'));}catch{}
let w,server,base,browser;
const evidence=join(import.meta.dirname,'../dist/b36-owner-dashboard');
before(async()=>{assert.ok(chromium,'Playwright required');w=await world();server=createApp(w.db,w.blobs);await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;browser=await chromium.launch({headless:true,executablePath:process.env.FIDO_TEST_CHROMIUM_PATH||undefined,args:['--no-sandbox']});mkdirSync(evidence,{recursive:true});});
after(async()=>{await browser?.close();server?.close();await w?.db.close();});
async function page(viewport){
  const ctx=await browser.newContext({viewport});const res=await ctx.request.post(base+'/app/sign-in',{headers:{origin:base},form:{person:person('dana'),firm:firm('juniper')},maxRedirects:0});assert.equal(res.status(),303);const p=await ctx.newPage();assert.equal((await p.goto(base+'/app/w/owner')).status(),200);return {ctx,p};
}
const visibleWidgets=p=>p.locator('#oa-grid > section:not([hidden])').evaluateAll(els=>els.map(e=>e.dataset.widget));
test('dashboard layout customizes, persists on another device, and fits desktop & mobile',async()=>{
  const {ctx,p}=await page({width:1440,height:1000});
  assert.equal((await visibleWidgets(p)).length,10);
  await p.screenshot({path:join(evidence,'desktop.png'),fullPage:true});
  await p.locator('.oa-customizer summary').click();
  await p.locator('#oa-preset').selectOption('operations');await p.locator('#oa-apply').click();
  assert.equal((await visibleWidgets(p)).length,7);
  const row=p.locator('[data-editor-widget=pipeline]');
  await row.locator('[data-format]').selectOption('donut');await row.locator('[data-width]').selectOption('wide');
  await row.locator('[data-move=up]').click();
  assert.equal((await visibleWidgets(p))[1],'pipeline');
  assert.ok(await p.locator('[data-widget=pipeline] [data-view-format=donut]').isVisible());
  await p.locator('[data-editor-widget=financial] [data-toggle]').check();assert.equal((await visibleWidgets(p)).length,8);
  await p.locator('#oa-save').click();await p.getByRole('status').filter({hasText:'Personal layout saved and synced.'}).waitFor();
  assert.equal((await visibleWidgets(p))[1],'pipeline');
  await ctx.close();
  const other=await page({width:390,height:850});
  const menu=other.p.locator('.oa-menu');
  assert.equal(await menu.getAttribute('aria-expanded'),'false');
  await menu.click();assert.ok(await other.p.locator('#workspace-nav').isVisible());
  await other.p.keyboard.press('Escape');assert.equal(await menu.getAttribute('aria-expanded'),'false');
  assert.equal((await visibleWidgets(other.p)).length,8);assert.equal((await visibleWidgets(other.p))[1],'pipeline');
  assert.equal(await other.p.locator('[data-widget=pipeline]').getAttribute('data-size'),'wide');
  await other.p.screenshot({path:join(evidence,'mobile.png'),fullPage:true});
  for(const width of [1440,1024,768,390,320]){
    await other.p.setViewportSize({width,height:900});
    assert.equal(await other.p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'overflow '+width);
    assert.ok(await other.p.locator('[data-widget=pipeline] [data-view-format=donut]').isVisible());
  }
  await other.p.locator('.oa-customizer summary').click();
  assert.equal(await other.p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'customizer overflow at 320px');
  await other.p.screenshot({path:join(evidence,'customizer-mobile.png'),fullPage:true});
  await other.p.locator('select[name=practice]').selectOption('immigration');await other.p.getByRole('button',{name:'Apply filters'}).click();assert.match(other.p.url(),/practice=immigration/);
  assert.equal((await visibleWidgets(other.p)).length,8);await other.ctx.close();
});
