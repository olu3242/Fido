import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createApp} from '../src/http/server.ts';
import {world,person,firm,matter} from './helpers.ts';
const require=createRequire(import.meta.url);
let chromium;try{({chromium}=require('playwright'));}catch{}
let w,server,base,browser;
before(async()=>{assert.ok(chromium,'Playwright required');w=await world();server=createApp(w.db,w.blobs);await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;browser=await chromium.launch({headless:true,executablePath:process.env.FIDO_TEST_CHROMIUM_PATH||undefined,args:['--no-sandbox']});});
after(async()=>{await browser?.close();server?.close();await w?.db.close();});
async function page(actor,viewport={width:1440,height:900}){
  const ctx=await browser.newContext({viewport});
  assert.equal((await ctx.request.post(base+'/app/sign-in',{headers:{origin:base},form:{person:person(actor),firm:firm('juniper')},maxRedirects:0})).status(),303);
  const p=await ctx.newPage();
  assert.equal((await p.goto(base+'/app/admin/clauses')).status(),200);
  return {ctx,p};
}
test('clause draft, independent review, publication and matter assembly use real routes; responsive legal workspace',async()=>{
  const manager=await page('priya');
  const p=manager.p;
  await p.getByLabel('Stable clause key').fill('sample_scope');
  await p.getByLabel('Title',{exact:true}).fill('Synthetic scope');
  await p.getByLabel('Clause text').fill('SAMPLE ONLY: {{matter.number}}.');
  await p.locator('[name=practice_area]').selectOption('estate_flat_fee');
  await p.locator('[name=jurisdiction]').selectOption('US');
  await p.getByRole('button',{name:'Save draft'}).click();
  await p.getByText('Draft version saved.',{exact:false}).waitFor();
  assert.equal(await p.getByRole('button',{name:'Publish reviewed version'}).count(),0);
  const reviewer=await page('ortega',{width:390,height:850});
  await reviewer.p.locator('details').filter({hasText:'Synthetic scope'}).locator('summary').click();
  await reviewer.p.getByLabel('I independently reviewed this exact text and scope.').check();
  await reviewer.p.getByRole('button',{name:'Record attorney review'}).click();
  await reviewer.p.getByText('Attorney review recorded for the exact version.',{exact:false}).waitFor();
  await p.reload();
  await p.locator('details').filter({hasText:'Synthetic scope'}).locator('summary').click();
  await p.getByRole('button',{name:'Publish reviewed version'}).click();
  await p.getByText('Reviewed clause published.',{exact:false}).waitFor();
  for(const width of [1440,768,390,320]){
    await p.setViewportSize({width,height:900});
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'library overflow '+width);
  }
  const url=base+'/app/matters/'+matter('m1005')+'/assemble';
  assert.equal((await reviewer.p.goto(url)).status(),200);
  await reviewer.p.getByLabel('Synthetic scope · v1').check();
  await reviewer.p.getByLabel('Draft document title').fill('Synthetic assembled scope');
  await reviewer.p.getByRole('button',{name:'Assemble draft'}).click();
  assert.match(reviewer.p.url(),/\/app\/matters\//);
  assert.ok(!reviewer.p.url().includes('/assemble'));
  await reviewer.p.getByText('Synthetic assembled scope (assembled draft)',{exact:false}).first().waitFor();
  await reviewer.ctx.close();await manager.ctx.close();
});
