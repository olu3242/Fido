import { X509Certificate } from 'node:crypto';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { world, as, firm, type World } from './helpers.ts';
import * as F from '../src/admin/firm.ts';
import * as WT from '../src/workflow/templates.ts';
import { isJurisdiction, isWorkflowJurisdiction, US_JURISDICTIONS, validTimezone } from '../src/domain/reference_data.ts';
import { jurisdictionPicklist, timezonePicklist } from '../src/http/reference_fields.ts';
import { pinnedPgConfig, supabaseTargetProblems } from '../src/db/supabase_target.ts';
import { adminView } from '../src/http/views_admin.ts';

let w: World;
before(async () => { w = await world(); });
after(async () => { await w?.db.close(); });
test('canonical jurisdiction field: complete codes, explicit federal scope, placeholder and legacy warning', () => {
  assert.equal(Object.keys(US_JURISDICTIONS).length, 56);
  for (const key of Object.keys(US_JURISDICTIONS)) assert.ok(isJurisdiction(key));
  for (const bogus of ['US-ZZ','US-XX','US','TX','US-TX-more','__proto__',null]) assert.equal(isJurisdiction(bogus),false);
  assert.ok(isWorkflowJurisdiction('US'));
  const html = jurisdictionPicklist('US-TX').__html;
  assert.match(html, /<select name="jurisdiction"/);
  assert.match(html, /value="US-TX" selected>Texas \(TX\)/);
  assert.doesNotMatch(html,/value="US"/);
  assert.match(jurisdictionPicklist(null,true).__html,/value="US"/);
  assert.match(jurisdictionPicklist('US-XX').__html,/update|not recognized/);
  const landing = readFileSync('landing/tour.html','utf8');
  for (const code of Object.keys(US_JURISDICTIONS)) assert.ok(landing.includes('value="'+code+'"'));
});
test('timezone list supplements actual IANA validation, including current valid aliases', () => {
  for (const tz of ['America/Chicago','America/Indiana/Indianapolis','US/Central','Etc/UTC']) assert.ok(validTimezone(tz));
  for (const tz of ['America/Nowhere','not/a/zone','',null]) assert.equal(validTimezone(tz),false);
  assert.match(timezonePicklist('US/Central').__html,/value="US\/Central" selected/);
  assert.throws(() => WT.validateDefinition({...WT.STARTER,timezone:'America/Nowhere'}),/timezone/);
});
test('firm and office forms use required selects, owner can save, manager cannot forge', async () => {
  const o = await as(w,'dana',(q,a)=>F.overview(q,a));
  const owner = adminView(o,{id:'owner',owner:true},'csrf').__html;
  const profile = owner.split('id="profile"')[1].split('</section>')[0];
  const offices = owner.split('id="offices"')[1].split('</section>')[0];
  for (const html of [profile,offices]) {
    assert.match(html,/<select name="jurisdiction"/); assert.match(html,/<select name="timezone"/);
    assert.doesNotMatch(html,/<input name="jurisdiction"/); assert.doesNotMatch(html,/<input name="timezone"/);
  }
  const form = {name:'Sample law firm',jurisdiction:'US-TX',timezone:'America/Chicago'};
  await as(w,'dana',(q,a)=>F.updateFirm(q,a,form));
  await as(w,'dana',(q,a)=>F.addOffice(q,a,{...form,name:'Sample Texas office'}));
  await assert.rejects(as(w,'priya',(q,a)=>F.updateFirm(q,a,form)),/Only a firm owner/);
  for(const invalid of ['US-ZZ','US','US-XX']) {
    await assert.rejects(as(w,'dana',(q,a)=>F.updateFirm(q,a,{...form,jurisdiction:invalid})),/listed/);
    await assert.rejects(as(w,'dana',(q,a)=>F.addOffice(q,a,{...form,jurisdiction:invalid})),/listed/);
  }
  await assert.rejects(as(w,'dana',(q,a)=>F.updateFirm(q,a,{...form,timezone:'America/Nowhere'})),/timezone/);
  assert.equal((await w.db.admin.query('select jurisdiction from firms where id=$1',[firm('juniper')]))[0].jurisdiction,'US-TX');
});
test('database guard rejects invalid firm/office and workflow jurisdiction independently of UI', async () => {
  await assert.rejects(w.db.admin.query('update firms set jurisdiction=$1 where id=$2',['US-ZZ',firm('juniper')]),/jurisdiction_catalog_check/);
  await assert.rejects(w.db.admin.query("insert into offices(id,firm_id,name,jurisdiction,timezone) values(gen_random_uuid(),$1,'Invalid sample','US-XX','America/Chicago')",[firm('juniper')]),/jurisdiction_catalog_check/);
  await assert.rejects(as(w,'dana',(q,a)=>WT.createDraft(q,a,{key:'invalid_jurisdiction',name:'Invalid jurisdiction',practiceArea:'estate_flat_fee',jurisdiction:'US-ZZ',definition:WT.STARTER})),/listed/);
  const constraints=await w.db.admin.query("select conname,pg_get_constraintdef(oid) as definition from pg_constraint where conname like '%_jurisdiction_catalog_check'");
  assert.equal(constraints.length,4);
  for(const c of constraints) for(const code of Object.keys(US_JURISDICTIONS)) assert.ok(c.definition.includes(code),c.conname+' lacks '+code);
});

test('Supabase target pin refuses Neon, another Supabase project, or an owner request login', () => {
  const ref='abcdefghijklmnopqrst', url='postgresql://postgres.'+ref+':synthetic@aws-0-us-east-1.pooler.supabase.com:6543/postgres';
  const env={FIDO_SUPABASE_DB_REF:ref,DATABASE_URL:url,DATABASE_APP_URL:url.replace('postgres.','fido_staging_runtime.')};
  assert.deepEqual(supabaseTargetProblems(env),[]);
  assert.ok(supabaseTargetProblems({...env,DATABASE_URL:'postgresql://owner:synthetic@legacy.neon.tech/postgres'}).length);
  assert.ok(supabaseTargetProblems({...env,DATABASE_APP_URL:url}).length);
  assert.ok(supabaseTargetProblems({...env,DATABASE_APP_URL:env.DATABASE_APP_URL.replace(ref,'zzzzzzzzzzzzzzzzzzzz')}).length);
});

test('pinned Supabase TLS uses the official CA and rejects query overrides or weaker SSL', () => {
  const ref='abcdefghijklmnopqrst', base='postgresql://fido_admin.'+ref+':synthetic@aws-0-us-east-1.pooler.supabase.com:6543/postgres';
  for (const suffix of ['', '?sslmode=require', '?sslmode=verify-full']) {
    const config=pinnedPgConfig(base+suffix,ref);
    assert.equal(config.host,'aws-0-us-east-1.pooler.supabase.com');
    assert.equal(config.port,6543);
    assert.equal(config.user,'fido_admin.'+ref);
    assert.equal(config.connectionString,undefined);
    const ssl=config.ssl as { ca: string; rejectUnauthorized: boolean; checkServerIdentity?: unknown };
    assert.equal(ssl.rejectUnauthorized,true);
    assert.equal(ssl.checkServerIdentity,undefined);
    assert.match(ssl.ca,/BEGIN CERTIFICATE/);
    const ca = new X509Certificate(ssl.ca);
    assert.ok(ca.ca);
    assert.equal(ca.fingerprint256,'80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA');
    assert.ok(ca.verify(ca.publicKey));
  }
  for (const suffix of ['?sslmode=disable','?sslmode=no-verify','?sslmode=verify-ca','?ssl=false','?host=untrusted.example','?user=postgres','?port=1234','?sslrootcert=/etc/passwd','?sslmode=require&sslmode=no-verify','?uselibpqcompat=true']) {
    assert.throws(()=>pinnedPgConfig(base+suffix,ref),/Invalid pinned Supabase/);
  }
});
