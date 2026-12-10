// Seeded workspaces — SYNTHETIC DATA ONLY. Every firm, person, client and document is fictional.
// Domains use the reserved .example TLD. Days are offsets from the seed date.
// Two firms exist so cross-firm isolation can be exercised on every path.

export type Role = 'owner' | 'manager' | 'lawyer' | 'intake' | 'paralegal' | 'finance';
export type AssignmentKind = 'responsible' | 'reviewing' | 'assigned' | 'backup' | 'intake' | 'team';

export const FIXTURE_VERSION = 1;

export const firms = [
  { key: 'juniper', name: 'Juniper Row Law · Sample', timezone: 'America/Chicago' },
  { key: 'cedar', name: 'Cedar Point Legal · Sample', timezone: 'America/Denver' },
] as const;

type Membership = { roles: Role[]; title: string; bar?: string; notifications?: 'digest' | 'instant' | 'minimal'; timezone?: string };
export const persons: { key: string; name: string; email: string; firms: Record<string, Membership> }[] = [
  { key: 'dana', name: 'Dana Whitfield', email: 'dana@juniper-row.example', firms: { juniper: { roles: ['owner', 'lawyer'], title: 'Founding partner', bar: 'SAMPLE-IL-0001' } } },
  { key: 'priya', name: 'Priya Raman', email: 'priya@juniper-row.example', firms: { juniper: { roles: ['manager'], title: 'Practice manager', notifications: 'instant' } } },
  { key: 'ortega', name: 'Marisol Ortega', email: 'marisol@juniper-row.example', firms: { juniper: { roles: ['lawyer'], title: 'Associate', bar: 'SAMPLE-IL-0002' } } },
  { key: 'sam', name: 'Sam Okafor', email: 'sam@juniper-row.example', firms: { juniper: { roles: ['lawyer'], title: 'Senior associate', bar: 'SAMPLE-IL-0003' } } },
  { key: 'lee', name: 'Lee Tanaka', email: 'lee@juniper-row.example', firms: { juniper: { roles: ['lawyer'], title: 'Associate', bar: 'SAMPLE-IL-0004', timezone: 'America/Los_Angeles' } } },
  { key: 'jordan', name: 'Jordan Ellis', email: 'jordan@juniper-row.example', firms: { juniper: { roles: ['intake'], title: 'Intake coordinator' } } },
  { key: 'ava', name: 'Ava Brooks', email: 'ava@juniper-row.example', firms: { juniper: { roles: ['paralegal'], title: 'Paralegal', notifications: 'minimal' } } },
  { key: 'rosa', name: 'Rosa Delgado', email: 'rosa@juniper-row.example', firms: { juniper: { roles: ['finance'], title: 'Finance lead' } } },
  { key: 'hank', name: 'Hank Moreau', email: 'hank@cedar-point.example', firms: { cedar: { roles: ['owner', 'lawyer'], title: 'Principal', bar: 'SAMPLE-CO-0001' } } },
  { key: 'ines', name: 'Ines Park', email: 'ines@cedar-point.example', firms: { cedar: { roles: ['lawyer'], title: 'Associate', bar: 'SAMPLE-CO-0002' } } },
];

export const groups = [
  { key: 'estate', firm: 'juniper', name: 'Estate planning', members: ['dana', 'ortega', 'sam', 'lee', 'ava'] },
  { key: 'cedar-estate', firm: 'cedar', name: 'Estate planning', members: ['hank', 'ines'] },
];

const estateDefinition = {
  stages: ['inquiry', 'triage', 'conflict_review', 'engagement', 'opening', 'active', 'closing', 'closed'],
  gates: {
    conflict_review: 'lawyer decision against current party list',
    engagement: 'lawyer authorization on signed current revision',
    opening: 'one atomic transaction',
    critical_deadline: 'lawyer confirmation',
    payment: 'finance verification',
    closure: 'responsible lawyer',
  },
  evidence: ['inquiry notes', 'conflict search', 'engagement agreement (signed)', 'signer log', 'invoice', 'payment verification', 'delivery receipt'],
  fee: 'flat',
};
export const templates = [
  { key: 'estate_flat_fee', version: 1, name: 'Estate planning, flat fee (fictional)', status: 'pilot', definition: estateDefinition },
  { key: 'immigration', version: 1, name: 'Immigration (illustrative)', status: 'illustrative', definition: { stages: [], note: 'Illustrative only; not a pilot workflow' } },
  { key: 'civil_litigation', version: 1, name: 'Civil litigation (illustrative)', status: 'illustrative', definition: { stages: [], note: 'Illustrative only; not a pilot workflow' } },
] as const;

export const clients = [
  { key: 'alvarez', firm: 'juniper', name: 'Elena Alvarez (sample)', email: 'elena.alvarez@client.example' },
  { key: 'rivera', firm: 'juniper', name: 'Ana and Ben Rivera (sample)', email: 'rivera.family@client.example' },
  { key: 'chen', firm: 'juniper', name: 'Grace Chen (sample)', email: 'grace.chen@client.example' },
  { key: 'okoro', firm: 'juniper', name: 'Samuel Okoro (sample)', email: 'samuel.okoro@client.example' },
  { key: 'patel', firm: 'juniper', name: 'Nisha Patel (sample)', email: 'nisha.patel@client.example' },
  { key: 'nguyen', firm: 'juniper', name: 'Linh Nguyen (sample)', email: 'linh.nguyen@client.example' },
  { key: 'whitaker', firm: 'juniper', name: 'Whitaker family (sample, restricted)', email: 'whitaker@client.example' },
  { key: 'brooksfam', firm: 'juniper', name: 'Harold Brooks (sample)', email: 'harold.brooks@client.example' },
  { key: 'carla', firm: 'cedar', name: 'Carla Rivera (sample)', email: 'carla.rivera@client.example' },
];

type Rev = { day: number; by: string; note: string; text: string };
type Doc = { key: string; kind: string; title: string; revisions: Rev[] };
type Task = { title: string; assignee: string; dueDay?: number; status?: 'open' | 'done'; next?: boolean };
type Assign = { person: string; kind: AssignmentKind; day: number; by?: string; ended?: { day: number; reason: string } };
type Action = {
  key: string; kind: string; payload: Record<string, unknown>; evidence: [doc: string, rev: number][];
  trig: string; submittedBy?: string; agent?: string; rationale: string; day: number;
  status: 'proposed' | 'approved' | 'invalidated' | 'executed'; statusReason?: string;
  approvals?: { by: string; decision: 'approve' | 'reject' | 'return'; day: number; note?: string; superseded?: { day: number; reason: string } }[];
};
export type MatterFixture = {
  key: string; firm: string; number: string; client: string; title: string; template: string;
  parties: string[]; adverse?: string[]; stage: string; billing?: string; restricted?: boolean; hold?: string;
  createdDay: number; openedDay?: number; closedDay?: number;
  intakeKey?: string;
  assignments: Assign[]; tasks: Task[]; documents: Doc[];
  conflict?: { day: number; parties: string[]; hits: { party: string; matched: string; matter: string; role: string }[]; status: 'pending_decision' | 'cleared'; decidedBy?: string };
  deadlines?: { title: string; due: number | string; status: 'candidate' | 'verified'; source: 'agent' | 'manual'; doc?: string; rev?: number; location?: string; excerpt?: string; verifiedBy?: string }[];
  actions?: Action[];
  invoices?: { number: string; amount: number; description: string; status: string; day: number; payment?: { mode: 'mock'; ref: string; status: 'reported' | 'simulated'; verifiedBy?: string; day: number } }[];
  trust?: { authority: string; balance: number; day: number }[];
  /** Mock signing-provider envelopes (simulated evidence; demo firms only). */
  envelopes?: { doc: string; rev: number; signers: string[]; day: number; status: 'completed' | 'voided' }[];
};

// Fixed calendar date used inside synthetic letters so the candidate deadline cites a stable page.
export const LETTER_DEADLINE = '2027-01-18';

export const matters: MatterFixture[] = [
  {
    key: 'm1001', firm: 'juniper', number: 'M-1001', client: 'alvarez', title: 'Alvarez estate plan', template: 'estate_flat_fee',
    parties: ['Elena Alvarez'], stage: 'inquiry', createdDay: -1, intakeKey: 'web-form:sample-alvarez-001',
    assignments: [{ person: 'jordan', kind: 'intake', day: -1 }],
    tasks: [{ title: 'Route the intake draft to an available lawyer', assignee: 'priya', dueDay: 1, next: true }],
    documents: [{ key: 'notes', kind: 'inquiry_notes', title: 'Inquiry notes', revisions: [{ day: -1, by: 'jordan', note: 'Web inquiry', text: 'SAMPLE INQUIRY (fictional)\nCaller: Elena Alvarez\nRequest: simple will and powers of attorney.\nUrgency: routine.' }] }],
    actions: [{ key: 'summary', kind: 'intake_summary', payload: { summary: 'Requests a simple will and powers of attorney; routine urgency.', parties: ['Elena Alvarez'] }, evidence: [['notes', 1]], trig: 'intake.received', agent: 'intake-agent (mock)', rationale: 'Summarized inquiry notes revision 1; extracted one party name.', day: -1, status: 'proposed' }],
  },
  {
    key: 'm1002', firm: 'juniper', number: 'M-1002', client: 'rivera', title: 'Rivera family trust', template: 'estate_flat_fee',
    parties: ['Ana Rivera', 'Ben Rivera'], stage: 'conflict_review', createdDay: -4, intakeKey: 'web-form:sample-rivera-001',
    assignments: [{ person: 'jordan', kind: 'intake', day: -4 }, { person: 'ortega', kind: 'responsible', day: -3, by: 'priya' }],
    tasks: [{ title: 'Record conflict decision against current party list', assignee: 'ortega', dueDay: 2, next: true }],
    documents: [{ key: 'notes', kind: 'inquiry_notes', title: 'Inquiry notes', revisions: [{ day: -4, by: 'jordan', note: 'Phone inquiry', text: 'SAMPLE INQUIRY (fictional)\nCallers: Ana Rivera, Ben Rivera\nRequest: revocable family trust.' }] }],
    conflict: { day: -3, parties: ['Ana Rivera', 'Ben Rivera'], status: 'pending_decision', hits: [{ party: 'Ben Rivera', matched: 'Benjamin Rivera', matter: 'M-1008', role: 'adverse party (closed matter)' }] },
  },
  {
    // PRD §7 demo: Lawyer A approved revision 1, evidence replaced, opening blocked, Lawyer B reviews revision 2.
    key: 'm1003', firm: 'juniper', number: 'M-1003', client: 'chen', title: 'Chen estate plan', template: 'estate_flat_fee',
    parties: ['Grace Chen', 'David Chen'], stage: 'engagement', createdDay: -12,
    assignments: [
      { person: 'jordan', kind: 'intake', day: -12, ended: { day: -9, reason: 'Intake complete' } },
      { person: 'ortega', kind: 'responsible', day: -11, by: 'priya' },
      { person: 'lee', kind: 'reviewing', day: -8, by: 'priya', ended: { day: -2, reason: 'Leave coverage: review handed to Sam Okafor' } },
      { person: 'sam', kind: 'reviewing', day: -2, by: 'priya' },
      { person: 'ava', kind: 'team', day: -11, by: 'priya' },
    ],
    conflict: { day: -10, parties: ['Grace Chen', 'David Chen'], status: 'cleared', decidedBy: 'ortega', hits: [] },
    tasks: [
      { title: 'Review signed agreement, revision 2', assignee: 'sam', dueDay: 1, next: true },
      { title: 'Collect signed engagement agreement', assignee: 'ava', dueDay: -5, status: 'done' },
    ],
    documents: [
      { key: 'agreement', kind: 'engagement_agreement', title: 'Signed engagement agreement', revisions: [
        { day: -6, by: 'ava', note: 'Signed by Grace Chen', text: 'SAMPLE ENGAGEMENT AGREEMENT (fictional) — revision 1\nClient: Grace Chen\nScope: estate plan, flat fee.\nSigned: Grace Chen' },
        { day: -3, by: 'ava', note: 'Replaced: co-client David Chen added as signer', text: 'SAMPLE ENGAGEMENT AGREEMENT (fictional) — revision 2\nClients: Grace Chen, David Chen\nScope: estate plan, flat fee.\nSigned: Grace Chen, David Chen' },
      ] },
      { key: 'signers', kind: 'signer_log', title: 'Signer log', revisions: [
        { day: -6, by: 'ava', note: 'Mock signing provider log', text: 'SAMPLE SIGNER LOG (mock provider)\n1 signer: Grace Chen' },
        { day: -3, by: 'ava', note: 'Mock signing provider log', text: 'SAMPLE SIGNER LOG (mock provider)\n2 signers: Grace Chen, David Chen' },
      ] },
    ],
    actions: [
      { key: 'open-r1', kind: 'open_matter', payload: { matter: 'M-1003', fee: 'flat', scope: 'estate plan' }, evidence: [['agreement', 1], ['signers', 1]],
        trig: 'engagement.signed', submittedBy: 'ortega', rationale: 'Signed agreement revision 1 and signer log revision 1 support opening.', day: -6,
        status: 'invalidated', statusReason: 'Evidence changed after approval: signed agreement revision 2 replaced revision 1',
        approvals: [{ by: 'lee', decision: 'approve', day: -5, note: 'Reviewed revision 1.', superseded: { day: -3, reason: 'Evidence changed: signed agreement revision 2 replaced revision 1' } }] },
      { key: 'open-r2', kind: 'open_matter', payload: { matter: 'M-1003', fee: 'flat', scope: 'estate plan' }, evidence: [['agreement', 2], ['signers', 2]],
        trig: 'evidence.revised', submittedBy: 'ortega', rationale: 'Resubmitted against signed agreement revision 2 and signer log revision 2.', day: -3, status: 'proposed' },
    ],
    envelopes: [
      { doc: 'agreement', rev: 1, signers: ['Grace Chen'], day: -6, status: 'completed' },
      { doc: 'agreement', rev: 2, signers: ['Grace Chen', 'David Chen'], day: -3, status: 'completed' },
    ],
  },
  {
    key: 'm1004', firm: 'juniper', number: 'M-1004', client: 'okoro', title: 'Okoro will update', template: 'estate_flat_fee',
    parties: ['Samuel Okoro'], stage: 'active', createdDay: -30, openedDay: -24,
    assignments: [
      { person: 'dana', kind: 'responsible', day: -29, by: 'priya' },
      { person: 'lee', kind: 'assigned', day: -24, by: 'priya' },
      { person: 'ava', kind: 'team', day: -24, by: 'priya' },
    ],
    tasks: [
      { title: 'Confirm the candidate deadline from its source page', assignee: 'dana', dueDay: 2, next: true },
      { title: 'Draft will update', assignee: 'lee', dueDay: -6, status: 'done' },
      { title: 'Prepare signing packet', assignee: 'ava', dueDay: 6 },
    ],
    documents: [{ key: 'letter', kind: 'correspondence', title: 'Letter from plan administrator (sample)', revisions: [{ day: -2, by: 'ava', note: 'Scanned mail', text: `SAMPLE LETTER (fictional plan administrator)\nPage 1\n\nRe: Samuel Okoro, beneficiary designation\n\nPlease return the signed beneficiary designation form by January 18, 2027.\nForms received after that date will not be processed.` }] }],
    deadlines: [
      { title: 'Return beneficiary designation form', due: LETTER_DEADLINE, status: 'candidate', source: 'agent', doc: 'letter', rev: 1, location: 'p. 1, para. 2', excerpt: 'Please return the signed beneficiary designation form by January 18, 2027.' },
      { title: 'Signing meeting with client', due: 9, status: 'verified', source: 'manual', verifiedBy: 'dana' },
    ],
  },
  {
    key: 'm1005', firm: 'juniper', number: 'M-1005', client: 'patel', title: 'Patel estate plan', template: 'estate_flat_fee',
    parties: ['Nisha Patel'], stage: 'active', billing: 'payment_pending_verification', createdDay: -40, openedDay: -35,
    assignments: [{ person: 'ortega', kind: 'responsible', day: -39, by: 'priya' }, { person: 'ava', kind: 'team', day: -35, by: 'priya' }],
    tasks: [{ title: 'Verify payment against invoice INV-0005', assignee: 'rosa', dueDay: 0, next: true }],
    documents: [{ key: 'agreement', kind: 'engagement_agreement', title: 'Signed engagement agreement', revisions: [{ day: -36, by: 'ava', note: 'Signed', text: 'SAMPLE ENGAGEMENT AGREEMENT (fictional)\nClient: Nisha Patel\nFlat fee.' }] }],
    invoices: [{ number: 'INV-0005', amount: 240000, description: 'Estate plan, flat fee (sample)', status: 'sent', day: -5,
      payment: { mode: 'mock', ref: 'mock_pay_0005', status: 'reported', day: -1 } }],
  },
  {
    key: 'm1006', firm: 'juniper', number: 'M-1006', client: 'nguyen', title: 'Nguyen trust amendment', template: 'estate_flat_fee',
    parties: ['Linh Nguyen'], stage: 'closing', billing: 'paid_simulated', createdDay: -70, openedDay: -64,
    assignments: [{ person: 'sam', kind: 'responsible', day: -69, by: 'priya' }, { person: 'ava', kind: 'team', day: -64, by: 'priya' }],
    tasks: [
      { title: 'Deliver final documents to client', assignee: 'ava', dueDay: -1, next: true },
      { title: 'Resolve trust balance with external authority', assignee: 'rosa', dueDay: 3 },
    ],
    documents: [{ key: 'amendment', kind: 'work_product', title: 'Trust amendment (executed)', revisions: [{ day: -8, by: 'sam', note: 'Executed', text: 'SAMPLE TRUST AMENDMENT (fictional)\nSettlor: Linh Nguyen' }] }],
    invoices: [{ number: 'INV-0006', amount: 180000, description: 'Trust amendment, flat fee (sample)', status: 'paid_simulated', day: -20,
      payment: { mode: 'mock', ref: 'mock_pay_0006', status: 'simulated', verifiedBy: 'rosa', day: -15 } }],
    trust: [{ authority: 'External trust authority (mock)', balance: 15000, day: -1 }],
  },
  {
    key: 'm1007', firm: 'juniper', number: 'M-1007', client: 'whitaker', title: 'Whitaker estate plan', template: 'estate_flat_fee',
    parties: ['R. Whitaker'], stage: 'active', restricted: true, createdDay: -18, openedDay: -14,
    assignments: [{ person: 'sam', kind: 'responsible', day: -17, by: 'priya' }, { person: 'ava', kind: 'team', day: -14, by: 'sam' }],
    tasks: [{ title: 'Draft trust provisions', assignee: 'sam', dueDay: 5, next: true }],
    documents: [{ key: 'memo', kind: 'work_product', title: 'Confidential family memo', revisions: [{ day: -10, by: 'sam', note: 'Restricted', text: 'SAMPLE RESTRICTED MEMO (fictional)\nVisible only to assigned team.' }] }],
  },
  {
    key: 'm1008', firm: 'juniper', number: 'M-1008', client: 'brooksfam', title: 'Brooks estate plan', template: 'estate_flat_fee',
    parties: ['Harold Brooks'], adverse: ['Benjamin Rivera'], stage: 'closed', billing: 'paid_simulated', createdDay: -200, openedDay: -190, closedDay: -60,
    assignments: [{ person: 'ortega', kind: 'responsible', day: -199, by: 'priya' }],
    tasks: [], documents: [],
  },
  {
    key: 'm2001', firm: 'cedar', number: 'C-2001', client: 'carla', title: 'Rivera estate plan', template: 'estate_flat_fee',
    parties: ['Carla Rivera'], stage: 'active', createdDay: -20, openedDay: -15,
    assignments: [{ person: 'ines', kind: 'responsible', day: -19, by: 'hank' }],
    tasks: [{ title: 'Draft pour-over will', assignee: 'ines', dueDay: 4, next: true }],
    documents: [{ key: 'notes', kind: 'inquiry_notes', title: 'Inquiry notes', revisions: [{ day: -20, by: 'ines', note: 'Inquiry', text: 'SAMPLE INQUIRY (fictional, Cedar Point)\nClient: Carla Rivera' }] }],
  },
];
