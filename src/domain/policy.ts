// Role and eligibility rules shared by read models (step 2) and commands (step 3+).
// Visibility itself lives in SQL (can_see_matter + RLS); this file decides who may act.
import type { Role } from '../../fixtures/workspaces.ts';
export type { Role };

export type Workspace = 'owner' | 'manager' | 'lawyer' | 'intake' | 'paralegal' | 'finance';
export const WORKSPACES: Record<Workspace, { role: Role; label: string }> = {
  owner: { role: 'owner', label: 'Owner dashboard' },
  manager: { role: 'manager', label: 'Practice manager dashboard' },
  lawyer: { role: 'lawyer', label: 'Lawyer workspace' },
  intake: { role: 'intake', label: 'Intake queue' },
  paralegal: { role: 'paralegal', label: 'Paralegal tasks' },
  finance: { role: 'finance', label: 'Finance queue' },
};
export const workspacesFor = (roles: Role[]): Workspace[] =>
  (Object.keys(WORKSPACES) as Workspace[]).filter(w => roles.includes(WORKSPACES[w].role));

/** Staff-side portal tools and commitments also require full matter access. */
export const canManagePortal = (a: { roles: readonly Role[] }) =>
  a.roles.some(r => ['owner', 'manager', 'lawyer', 'paralegal'].includes(r));

export type Assignment = { person_id: string; kind: string; ended_at: string | null };
export type ActionLike = { kind: string; submitted_by: string | null; proposed_by_agent: string | null; status: string };
export type PersonRoles = Map<string, Role[]>;

/**
 * Who may decide a proposed action. Independence is by person ID: the submitter is never
 * eligible, whatever other roles they hold. Eligibility also requires a current role grant.
 */
export function eligibleReviewers(a: ActionLike, assignments: Assignment[], roles: PersonRoles): string[] {
  if (a.status !== 'proposed') return [];
  const current = assignments.filter(x => !x.ended_at);
  const has = (p: string, r: Role) => (roles.get(p) ?? []).includes(r);
  const notSubmitter = (p: string) => p !== a.submitted_by;
  let pool: string[];
  switch (a.kind) {
    case 'open_matter': {
      const reviewers = current.filter(x => x.kind === 'reviewing').map(x => x.person_id);
      pool = (reviewers.length ? reviewers : current.filter(x => x.kind === 'responsible').map(x => x.person_id))
        .filter(p => has(p, 'lawyer'));
      break;
    }
    case 'intake_summary':
      pool = current.filter(x => (x.kind === 'intake' && has(x.person_id, 'intake')) || (x.kind === 'responsible' && has(x.person_id, 'lawyer'))).map(x => x.person_id);
      break;
    default:
      pool = current.filter(x => x.kind === 'responsible' && has(x.person_id, 'lawyer')).map(x => x.person_id);
  }
  return [...new Set(pool.filter(notSubmitter))];
}

/** Candidate deadlines are confirmed by a lawyer on the matter (responsible first). */
export function deadlineConfirmers(assignments: Assignment[], roles: PersonRoles): string[] {
  const current = assignments.filter(x => !x.ended_at && ['responsible', 'assigned', 'reviewing'].includes(x.kind));
  return [...new Set(current.filter(x => (roles.get(x.person_id) ?? []).includes('lawyer'))
    .sort((a, b) => (a.kind === 'responsible' ? -1 : 0) - (b.kind === 'responsible' ? -1 : 0)).map(x => x.person_id))];
}

export const OPEN_STAGES = ['inquiry', 'triage', 'conflict_review', 'engagement', 'opening', 'active', 'closing', 'reopened'];
export const PRE_ROUTING = ['inquiry', 'triage'];
