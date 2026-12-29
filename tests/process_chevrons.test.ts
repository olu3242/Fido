// B34: presentational lifecycle standard, truthful progress and responsive geometry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { configurationProcess, matterProcess, processChevrons } from '../src/http/process_chevrons.ts';
import { practiceAdmin, practicePreview } from '../src/http/views_practice.ts';
import { STARTERS } from '../src/practice/starters.ts';

const draft = { id: '12345678-1234-4234-8234-123456789abc', key: 'estate_flat_fee', name: 'Estate Planning & Probate',
  version: 1, status: 'draft', practice_area: 'estate_flat_fee', jurisdiction: 'US-TX', definition_hash: 'a'.repeat(64),
  reviewed_hash: null as string | null, definition: STARTERS.estate_flat_fee, enabled: true };

test('configuration lifecycle labels and recorded state do not invent approval or validation evidence', () => {
  const guide = configurationProcess().__html;
  const order = [...guide.matchAll(/class="process-label">([^<]+)</g)].map(m => m[1]);
  assert.deepEqual(order,['Draft','Edit','Preview','Validate','Independent review','Publish','Retire']);
  assert.doesNotMatch(guide,/aria-current="step"/);
  const selected = configurationProcess(draft).__html;
  assert.equal((selected.match(/aria-current="step"/g) ?? []).length,1);
  assert.match(selected,/data-state="current" aria-current="step"[^>]*>[^]*?class="process-label">Draft/);
  assert.match(selected,/class="process-label">Independent review<\/span><\/span><span class="process-status">Required/);
  assert.doesNotMatch(selected,/class="process-label">Validate<\/span><\/span><span class="process-status">Recorded/);
  const review = configurationProcess({...draft, reviewed_hash:draft.definition_hash}).__html;
  assert.match(review,/class="process-label">Independent review<\/span><\/span><span class="process-status">Recorded/);
  assert.doesNotMatch(configurationProcess({...draft,reviewed_hash:'stale'}).__html,/Independent review<\/span><\/span><span class="process-status">Recorded/);
  const preview = configurationProcess({...draft,status:'published'},true).__html;
  assert.equal((preview.match(/aria-current="step"/g) ?? []).length,1);
  assert.match(preview,/class="process-label">Preview<\/span><\/span><span class="process-status">Viewing/);
  assert.match(preview,/class="process-label">Publish<\/span><\/span><span class="process-status">Published/);
  assert.match(configurationProcess({...draft,status:'retired'}).__html,/class="process-label">Retire<\/span><\/span><span class="process-status">Retired/);
});

test('chevrons escape labels, do not expose mutation links, and represent lifecycle exceptions', () => {
  const view = processChevrons('Synthetic process',[{label:'<script>unsafe</script>',href:'javascript:alert(1)'},
    {label:'Profile',href:'#profile',status:'Required',state:'attention'}]).__html;
  assert.doesNotMatch(view,/<script>|javascript:/);
  assert.match(view,/&lt;script&gt;/);
  assert.match(view,/href="#profile"/);
  assert.match(matterProcess('reopened').__html,/Active work<\/span><\/span><span class="process-status">Reopened/);
  assert.match(matterProcess('declined').__html,/Matter declined/);
  assert.doesNotMatch(matterProcess('declined').__html,/aria-current="step"/);
  assert.equal(matterProcess('unrecognized').__html,'');
});

test('practice UI preserves actual POST commands, read-only versions and role boundaries', () => {
  const owner = practiceAdmin([draft],'csrf-test',{roles:['owner']},draft).__html;
  const manager = practiceAdmin([draft],'csrf-test',{roles:['manager']},draft).__html;
  assert.match(owner,/method='post' action='\/app\/admin\/practices\/publish'/);
  assert.match(owner,/method='post' action='\/app\/admin\/practices\/review'/);
  assert.match(owner,/name='expected_hash' value='a{64}'/);
  assert.match(owner,/aria-current="true"/);
  assert.doesNotMatch(manager,/action='\/app\/admin\/practices\/(publish|review|retire)'/);
  const published=practiceAdmin([{...draft,status:'published'}],'csrf-test',{roles:['owner']},{...draft,status:'published'}).__html;
  assert.match(published,/action='\/app\/admin\/practices\/retire'/);
  assert.doesNotMatch(published,/action='\/app\/admin\/practices\/(publish|review|identity)'/);
  assert.match(practicePreview(draft,'csrf-test',{roles:['manager']}).__html,/Preview changes no matter and grants no authority/);
});

test('chevron layout is readable on desktop, tablet and phone; real anchors are keyboard accessible', async () => {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch(process.env.FIDO_TEST_CHROMIUM_PATH ? { executablePath: process.env.FIDO_TEST_CHROMIUM_PATH } : {});
  const css = readFileSync(join(import.meta.dirname,'../app/app.css'),'utf8')+'\n'+readFileSync(join(import.meta.dirname,'../app/practice.css'),'utf8');
  const evidence = join(import.meta.dirname,'../dist/b34-chevron-ui'); mkdirSync(evidence,{recursive:true});
  try {
    for (const width of [1440, 1024, 768, 390, 320]) {
      const page = await browser.newPage({viewport:{width,height:950},javaScriptEnabled:false});
      const body = practiceAdmin([draft],'csrf-test',{roles:['owner']},draft).__html;
      await page.setContent('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body class="app"><aside class="side"><h2>Fido</h2><nav><a href="#main">Practice configuration</a></nav></aside><main class="main" id="main">'+body+'</main></body></html>');
      const flow = page.getByRole('list',{name:'Configuration lifecycle'});
      await flow.waitFor();
      const dims = await flow.evaluate((el: HTMLElement) => {
        const steps = [...el.querySelectorAll<HTMLElement>('.process-step')];
        return steps.map(step => {
          const r=step.getBoundingClientRect(), face=step.querySelector<HTMLElement>('.process-face')!, labels=[...step.querySelectorAll<HTMLElement>('.process-label,.process-status')];
          return { x:r.x,y:r.y,right:r.right,width:r.width,height:r.height,stepOverflow:face.scrollWidth > face.clientWidth + 1,
            textOutside:labels.some(l=>{const b=l.getBoundingClientRect();return b.left<r.left-1 || b.right>r.right+1 || b.bottom>r.bottom+1})};
        });
      });
      assert.equal(dims.length,7);
      assert.ok(dims.every((d: any)=>!d.stepOverflow && !d.textOutside && d.right<=width+1 && d.x>=0),JSON.stringify({width,dims}));
      assert.equal(await flow.locator('[aria-current="step"]').count(),1);
      if(width===1440) assert.ok(dims.every((d:any)=>Math.abs(d.y-dims[0].y)<2),'desktop rail is horizontal');
      if(width<=390) assert.ok(dims.every((d:any,i:number)=>i===0 || d.y>=dims[i-1].y+dims[i-1].height),'mobile rail is stacked without overlap');
      if (width===1440 || width===390) await page.locator('.process-card').first().screenshot({path:join(evidence,'configuration-'+width+'.png')});
      await page.close();
    }
    const links = await browser.newPage({viewport:{width:390,height:800}});
    await links.setContent('<style>'+css+'</style>'+processChevrons('Firm setup',[{label:'Set jurisdiction',href:'#profile',state:'attention',status:'Required'},{label:'Team',href:'#team',state:'optional',status:'Optional'}]).__html+'<section id="profile"><h2>Profile</h2></section><section id="team"><h2>Team</h2></section>');
    await links.keyboard.press('Tab');
    assert.equal(await links.evaluate(()=>document.activeElement?.getAttribute('href')),'#profile');
    await links.keyboard.press('Enter'); await links.waitForFunction(() => location.hash === '#profile'); assert.match(links.url(),/#profile$/);
    await links.close();
  } finally { await browser.close(); }
});
