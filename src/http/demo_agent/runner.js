// Internal Fido Demo Agent: deterministic, synthetic-only. No network requests, credentials or writes.
const ROLES=[
 ['platform','Platform Administrator',['audit','agents','migration','command']],
 ['owner','Firm Owner',['command','intake','engagement','matter','billing','agents','audit']],
 ['manager','Practice Manager',['command','intake','matter','documents','agents','audit']],
 ['lawyer','Lawyer',['command','conflict','engagement','matter','documents','deadline','portal','agents']],
 ['paralegal','Paralegal',['matter','documents','deadline','portal','agents']],
 ['intake','Intake Specialist',['intake','conflict','matter','agents']],
 ['finance','Finance Administrator',['billing','command','audit','agents']],
 ['client','Portal Client',['portal','documents']]
];
const FEATURES=[
 ['command','Practice Command Center','Source-linked priorities, tasks and governed next actions','firm_intelligence','Owner or manager review','command.review'],
 ['intake','Client Intake','Inquiry qualification and routing','intake','Manager assigns; lawyer reviews conflict','inquiry.created'],
 ['conflict','Conflict Review','Potential party match review','conflict','Lawyer decides conflict','conflict.searched'],
 ['engagement','Engagement','Draft revision and signing prerequisites','engagement','Lawyer reviews the exact revision','conflict.cleared'],
 ['matter','Matter & Tasks','Assignments, workflow stage gates and blockers','matter','Authorized staff executes permitted changes','matter.opened'],
 ['documents','Documents & Evidence','Revisions, access scopes and evidence history','document','Authorized reviewer verifies access','document.revised'],
 ['deadline','Deadlines & Calendar','Candidate dates tied to source revision','deadline','Lawyer confirms source and date','document.uploaded'],
 ['billing','Billing & Trust','Simulated invoices and trust controls','billing','Independent authorized financial review','invoice.drafted'],
 ['portal','Client Portal','Scoped shares and revocation','portal','Staff authorizes client access','portal.share.proposed'],
 ['agents','AI Workforce','Governed proposals and review queues','compliance','Human review before effect','agent.proposed'],
 ['migration','Migration Readiness','Synthetic mapping and reconciliation','matter','Owner approves import','migration.preview'],
 ['audit','Audit & Security','Allowed actions, refusals and review evidence','compliance','Platform operator reviews exceptions','audit.review']
];
// Stable identifiers for illustrative agent capabilities, not live runtime registrations.
// When onboarding runtime agents, authoritative IDs must come from the governed registry.
const DEMO_AGENT_IDENTITIES=Object.freeze({
 command:Object.freeze({id:'FIDO-AGT-CMD-001',key:'fido.command.demo',version:'1.0.0-demo'}),
 intake:Object.freeze({id:'FIDO-AGT-INT-001',key:'fido.intake.demo',version:'1.0.0-demo'}),
 conflict:Object.freeze({id:'FIDO-AGT-CFL-001',key:'fido.conflict.demo',version:'1.0.0-demo'}),
 engagement:Object.freeze({id:'FIDO-AGT-ENG-001',key:'fido.engagement.demo',version:'1.0.0-demo'}),
 matter:Object.freeze({id:'FIDO-AGT-MAT-001',key:'fido.matter.demo',version:'1.0.0-demo'}),
 documents:Object.freeze({id:'FIDO-AGT-DOC-001',key:'fido.documents.demo',version:'1.0.0-demo'}),
 deadline:Object.freeze({id:'FIDO-AGT-DDL-001',key:'fido.deadline.demo',version:'1.0.0-demo'}),
 billing:Object.freeze({id:'FIDO-AGT-BIL-001',key:'fido.billing.demo',version:'1.0.0-demo'}),
 portal:Object.freeze({id:'FIDO-AGT-PRT-001',key:'fido.portal.demo',version:'1.0.0-demo'}),
 agents:Object.freeze({id:'FIDO-AGT-GOV-001',key:'fido.agents.demo',version:'1.0.0-demo'}),
 migration:Object.freeze({id:'FIDO-AGT-MIG-001',key:'fido.migration.demo',version:'1.0.0-demo'}),
 audit:Object.freeze({id:'FIDO-AGT-AUD-001',key:'fido.audit.demo',version:'1.0.0-demo'}),
});
const PRACTICES={estate:['Estate Planning / Probate','fictional estate checklist'],immigration:['Immigration','fictional immigration packet'],civil:['Civil Litigation','fictional pleadings'],family:['Family Law','fictional disclosures and orders'],crim:['Criminal Defense','fictional charge and discovery records'],pi:['Personal Injury','fictional claim records'],corp:['Corporate','fictional governance records'],re:['Real Estate','fictional transaction records']};
const $=id=>document.getElementById(id),role=$('role'),practice=$('practice'),feature=$('feature'),trigger=$('trigger');
const fmap=new Map(FEATURES.map(f=>[f[0],f]));let step=0,timer=null;
for(const r of ROLES){let o=document.createElement('option');o.value=r[0];o.textContent=r[1];role.append(o);
 const card=document.createElement('article');card.className='coverage-card';
 const h=document.createElement('h3');h.textContent=r[1];const p=document.createElement('p');p.textContent='Scope: '+r[2].map(id=>fmap.get(id)[1]).join(', ');
 const b=document.createElement('button');b.type='button';b.textContent='Configure persona';b.addEventListener('click',()=>{role.value=r[0];updateRole();$('studio').scrollIntoView({block:'start',behavior:'auto'});$('studio-title').setAttribute('tabindex','-1');$('studio-title').focus({preventScroll:true})});card.append(h,p,b);$('coverage-grid').append(card);
}
function stop(){if(timer!==null){clearInterval(timer);timer=null}$('run').disabled=false}
function currentRole(){return ROLES.find(r=>r[0]===role.value)||ROLES[0]}
function currentFeature(){return fmap.get(feature.value)||FEATURES[0]}
function steps(){const r=currentRole(),f=currentFeature(),pr=PRACTICES[practice.value],identity=DEMO_AGENT_IDENTITIES[f[0]];return [
 ['Authorize simulation','Internal platform administrator selected '+r[1]+' as a fictional persona.','No impersonation or tenant access was created.'],
 ['Match configured trigger','Dry-run trigger '+f[5]+' for '+pr[0]+' using '+pr[1]+'.','Manual selection only; no runtime event was emitted.'],
 ['Simulate proposal','Illustrative '+identity.id+' ('+identity.key+') explores: '+f[2]+'.','No AI call, API call, matter edit or persisted event.'],
 ['Enforce review boundary',f[4]+'. All real actions remain governed by role and matter authorization.','No legal/financial approval was granted.']
]}
function render(){const f=currentFeature(),st=steps();
 $('feature-title').textContent=f[1];$('feature-summary').textContent=f[2];$('agent-id').textContent=DEMO_AGENT_IDENTITIES[f[0]].id;$('agent-key').textContent=DEMO_AGENT_IDENTITIES[f[0]].key;$('agent-version').textContent=DEMO_AGENT_IDENTITIES[f[0]].version;$('feature-tag').textContent=currentRole()[1].toUpperCase()+' · DRY RUN';
 $('sample-matter').textContent=PRACTICES[practice.value][0]+' · Sample';$('sample-firm').textContent='Juniper Law · Fictional';
 $('run-count').textContent=step+' / 4';$('run-state').textContent=timer?'Running local simulation':step===4?'Complete · no side effects':step?'Step '+step+' completed':'Ready to run';
 $('progress').setAttribute('aria-valuenow',String(step));$('progress-fill').style.width=step*25+'%';
 $('timeline').replaceChildren();st.forEach((s,i)=>{let li=document.createElement('li');li.className=i<step?'done':i===step?'current':'';
 let n=document.createElement('span');n.className='num';n.textContent=i<step?'✓':String(i+1);
 let h=document.createElement('strong');h.textContent=s[0];let p=document.createElement('p');p.textContent=s[1];let small=document.createElement('small');small.textContent=s[2];
 li.append(n,h,p,small);$('timeline').append(li)});
 $('outcome').hidden=step!==4;$('outcome-text').textContent='All four illustrative steps completed for '+currentRole()[1]+' / '+f[1]+'. No services or records changed.';
 $('next').disabled=step===4;
}
function updateRole(){stop();feature.replaceChildren();for(const id of currentRole()[2]){const f=fmap.get(id),o=document.createElement('option');o.value=id;o.textContent=f[1];feature.append(o)}updateFeature()}
function updateFeature(){stop();trigger.replaceChildren();const f=currentFeature(),o=document.createElement('option');o.value=f[5];o.textContent=f[5]+' · manual dry run';trigger.append(o);step=0;render()}
role.addEventListener('change',updateRole);feature.addEventListener('change',updateFeature);practice.addEventListener('change',()=>{stop();step=0;render()});
$('reset').addEventListener('click',()=>{stop();step=0;render()});
$('next').addEventListener('click',()=>{stop();step=Math.min(4,step+1);render()});
$('run').addEventListener('click',()=>{stop();step=0;$('run').disabled=true;render();
 timer=setInterval(()=>{step=Math.min(4,step+1);if(step===4){clearInterval(timer);timer=null;$('run').disabled=false}render()},matchMedia('(prefers-reduced-motion: reduce)').matches?100:650)
});
updateRole();
