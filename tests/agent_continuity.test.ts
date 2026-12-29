import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateHandoff, planRecovery, resumeCheckpoint, type Handoff, type HandoffPolicy, type Checkpoint } from '../src/agents/continuity.ts';

const uid = '550e8400-e29b-41d4-a716-446655440000';
const runId = '550e8400-e29b-41d4-a716-446655440001';
const h: Handoff = { handoffId: uid, sourceRunId: runId, correlationId: 'corr_1234',
  sourceAgentId: 'FIDO-AGT-INT-001', targetAgentId: 'FIDO-AGT-CFL-001',
  firmId: 'firm_a', matterId: 'matter_a', trigger: 'inquiry.created', kind: 'analysis',
  hop: 1, maxHops: 4, evidenceVersion: 'rev2', policyVersion: 'policy2',
  approvedBy: null, approvedProposalHash: null };
const p: HandoffPolicy = { sourceAgentId: h.sourceAgentId, targetAgentId: h.targetAgentId,
  firmId: h.firmId, matterId: h.matterId, allowedTargets: [h.targetAgentId],
  currentEvidenceVersion: 'rev2', currentPolicyVersion: 'policy2',
  active: true, paused: false, targetRevoked: false, restricted: false,
  actorCanAccessMatter: true, requireHumanForExecution: true };
test('handoff: scoped analysis passes; cross-tenant, restricted, revoked and looped routes fail closed', () => {
  assert.equal(validateHandoff(h,p).allowed,true);
  const cases: Array<[Partial<Handoff>,Partial<HandoffPolicy>]> = [
    [{firmId:'firm_b'}, {}], [{matterId:'matter_b'}, {}],
    [{hop:5}, {}], [{maxHops:9}, {}], [{evidenceVersion:'rev1'}, {}],
    [{policyVersion:'policy1'}, {}], [{targetAgentId:h.sourceAgentId}, {}],
    [{}, {restricted:true}], [{}, {targetRevoked:true}], [{}, {paused:true}],
    [{}, {actorCanAccessMatter:false}], [{}, {allowedTargets:[]}],
  ];
  for(const [hc,pc] of cases) assert.equal(validateHandoff({...h,...hc},{...p,...pc}).allowed,false,JSON.stringify([hc,pc]));
});
test('handoff: execution needs exact recorded human authorization, never inferred from role', () => {
  assert.equal(validateHandoff({...h,kind:'execution'},p).allowed,false);
  assert.equal(validateHandoff({...h,kind:'execution',approvedBy:uid,approvedProposalHash:'a'.repeat(64)},p).allowed,true);
  assert.equal(validateHandoff({...h,kind:'review'},p).next,'escalated');
});
test('recovery: bounded transient retries, no unsafe replay and no permission self-healing', () => {
  const x={failure:'transient' as const,attempt:1,maxAttempts:3,paused:false,revoked:false,
    policyCurrent:true,evidenceCurrent:true,leaseCurrent:true,idempotent:true};
  assert.deepEqual(planRecovery(x).action,'retry');
  assert.equal(planRecovery({...x,attempt:3}).action,'escalate');
  assert.equal(planRecovery({...x,failure:'permission'}).action,'escalate');
  assert.equal(planRecovery({...x,failure:'budget'}).action,'escalate');
  assert.equal(planRecovery({...x,idempotent:false}).action,'escalate');
  assert.equal(planRecovery({...x,leaseCurrent:false}).action,'escalate');
  assert.equal(planRecovery({...x,revoked:true}).action,'cancel');
  assert.equal(planRecovery({...x,paused:true}).action,'cancel');
});
test('continuity: ordered checkpoint can resume only with current evidence/policy and unchanged approval', () => {
  const prev:Checkpoint={runId,sequence:3,state:'retry_wait',evidenceVersion:'rev2',
    policyVersion:'policy2',lastCompletedStep:'read',approvedProposalHash:null};
  const next:Checkpoint={...prev,sequence:4,state:'ready',lastCompletedStep:'validate'};
  const current={evidenceVersion:'rev2',policyVersion:'policy2',approvalHash:null};
  assert.equal(resumeCheckpoint(prev,next,current).allowed,true);
  assert.equal(resumeCheckpoint(prev,{...next,sequence:6},current).allowed,false);
  assert.equal(resumeCheckpoint(prev,next,{...current,evidenceVersion:'rev3'}).allowed,false);
  assert.equal(resumeCheckpoint({...prev,state:'complete'},next,current).allowed,false);
  assert.equal(resumeCheckpoint(prev,{...next,approvedProposalHash:'a'.repeat(64)},current).allowed,false);
});
