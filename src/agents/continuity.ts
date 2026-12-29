/**
 * B30 agent continuity policy. Pure, fail-closed decisions used to validate future
 * dispatch handoffs; this module does not enqueue, authorize, or execute an action.
 */
export type ContinuityState = 'ready' | 'running' | 'waiting_human' | 'retry_wait' | 'escalated' | 'complete' | 'cancelled';
export type FailureCategory = 'transient' | 'lease_lost' | 'timeout' | 'permission' | 'policy' | 'evidence_stale' | 'budget' | 'unknown';
export type HandoffKind = 'analysis' | 'review' | 'execution';
export type Handoff = Readonly<{
  handoffId: string; correlationId: string; sourceRunId: string;
  sourceAgentId: string; targetAgentId: string; firmId: string; matterId: string | null;
  trigger: string; kind: HandoffKind; hop: number; maxHops: number;
  evidenceVersion: string; policyVersion: string;
  approvedBy: string | null; approvedProposalHash: string | null;
}>;
export type HandoffPolicy = Readonly<{
  sourceAgentId: string; targetAgentId: string; firmId: string; matterId: string | null;
  allowedTargets: readonly string[]; currentEvidenceVersion: string; currentPolicyVersion: string;
  active: boolean; paused: boolean; targetRevoked: boolean; restricted: boolean;
  actorCanAccessMatter: boolean; requireHumanForExecution: boolean;
}>;
export type Decision = Readonly<{ allowed: boolean; reason: string; next: ContinuityState }>;
const deny = (reason: string): Decision => ({ allowed: false, reason, next: 'escalated' });
const VALID_TOKEN = /^[A-Za-z0-9:_-]{4,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function validateHandoff(h: Handoff, p: HandoffPolicy): Decision {
  if (!UUID.test(h.handoffId) || !UUID.test(h.sourceRunId) ||
      !VALID_TOKEN.test(h.correlationId)) return deny('missing or malformed trace identity');
  if (!h.firmId || h.firmId !== p.firmId || h.matterId !== p.matterId)
    return deny('cross-tenant or cross-matter handoff');
  if (h.sourceAgentId !== p.sourceAgentId || h.targetAgentId !== p.targetAgentId ||
      h.sourceAgentId === h.targetAgentId || !p.allowedTargets.includes(h.targetAgentId))
    return deny('target is not explicitly permitted');
  if (!Number.isSafeInteger(h.hop) || !Number.isSafeInteger(h.maxHops) ||
      h.hop < 1 || h.maxHops > 8 || h.hop > h.maxHops)
    return deny('handoff depth exceeded');
  if (!p.active || p.paused || p.targetRevoked || !p.actorCanAccessMatter || p.restricted)
    return deny('authorization, restriction, or suspension boundary');
  if (!h.evidenceVersion || h.evidenceVersion !== p.currentEvidenceVersion ||
      !h.policyVersion || h.policyVersion !== p.currentPolicyVersion)
    return deny('source evidence or policy has changed');
  if (h.kind === 'execution' || (p.requireHumanForExecution && h.kind !== 'analysis')) {
    if (!h.approvedBy || !UUID.test(h.approvedBy) ||
        !h.approvedProposalHash || !/^[0-9a-f]{64}$/i.test(h.approvedProposalHash))
      return deny('human authorization bound to exact proposal required');
    // A caller must still verify the human's current role, independent identity,
    // approved hash and scoped authority inside the runtime transaction.
  }
  return { allowed: true, reason: 'handoff envelope validated; runtime authorization still required',
    next: h.kind === 'review' ? 'waiting_human' : 'ready' };
}
export type RecoveryInput = Readonly<{
  failure: FailureCategory; attempt: number; maxAttempts: number;
  paused: boolean; revoked: boolean; policyCurrent: boolean;
  evidenceCurrent: boolean; leaseCurrent: boolean; idempotent: boolean;
}>;
export type RecoveryDecision = Readonly<{
  action: 'retry' | 'escalate' | 'cancel'; next: ContinuityState; delaySeconds: number; reason: string;
}>;
/** No automatic approval, failover to a broader principal or replay of non-idempotent effects. */
export function planRecovery(s: RecoveryInput): RecoveryDecision {
  const hold = (action: 'escalate' | 'cancel', reason: string): RecoveryDecision =>
    ({ action, next: action === 'cancel' ? 'cancelled' : 'escalated', delaySeconds: 0, reason });
  if (s.revoked || s.paused) return hold('cancel', 'revoked or paused');
  if (!s.policyCurrent || !s.evidenceCurrent || !s.leaseCurrent)
    return hold('escalate', 'policy, source evidence or lease must be revalidated');
  if (!Number.isSafeInteger(s.attempt) || !Number.isSafeInteger(s.maxAttempts) ||
      s.attempt < 1 || s.maxAttempts < 1 || s.maxAttempts > 20)
    return hold('escalate', 'invalid retry budget');
  if (!s.idempotent) return hold('escalate', 'non-idempotent action cannot be replayed');
  if (['permission','policy','evidence_stale','budget','unknown'].includes(s.failure))
    return hold('escalate', 'non-transient failure requires human investigation');
  if (s.attempt >= s.maxAttempts) return hold('escalate', 'retry budget exhausted');
  return { action: 'retry', next: 'retry_wait',
    delaySeconds: Math.min(300, 2 ** Math.min(s.attempt, 8)),
    reason: 'bounded retry for verified transient failure' };
}
export type Checkpoint = Readonly<{
  runId: string; sequence: number; state: ContinuityState; evidenceVersion: string;
  policyVersion: string; lastCompletedStep: string; approvedProposalHash: string | null;
}>;
export function resumeCheckpoint(previous: Checkpoint, next: Checkpoint, current: {
  evidenceVersion: string; policyVersion: string; approvalHash: string | null;
}): Decision {
  if (previous.runId !== next.runId || next.sequence !== previous.sequence + 1)
    return deny('checkpoint lineage or sequence mismatch');
  if (previous.state === 'complete' || previous.state === 'cancelled')
    return deny('terminal checkpoints cannot resume');
  if (!next.lastCompletedStep || !next.evidenceVersion || !next.policyVersion ||
      next.evidenceVersion !== current.evidenceVersion ||
      next.policyVersion !== current.policyVersion)
    return deny('checkpoint provenance is stale');
  if (previous.approvedProposalHash !== next.approvedProposalHash ||
      next.approvedProposalHash !== current.approvalHash)
    return deny('approval scope drifted');
  return { allowed: true, reason: 'checkpoint lineage valid; reacquire lease and reauthorize before execution', next: next.state };
}
