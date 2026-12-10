// Source profiles map a source system's export columns to Fido's staging fields.
// universal_csv is Fido's own documented template. clio_csv uses ASSUMED column names that have
// not been verified against a real Clio export; it is labeled as such wherever it is offered.
// No affiliation with any other platform is implied.
export type Entity = 'client' | 'matter' | 'trust_balance';
export type Profile = { key: 'clio_csv' | 'universal_csv'; label: string; verified: boolean; columns: Record<Entity, Record<string, string[]>> };

const universal: Profile['columns'] = {
  client: { source_id: ['source_id'], name: ['name'], email: ['email'] },
  matter: { source_id: ['source_id'], client_source_id: ['client_source_id'], number: ['number'], title: ['title'], status: ['status'],
    parties: ['parties'], adverse_parties: ['adverse_parties'], opened_on: ['opened_on'], closed_on: ['closed_on'] },
  trust_balance: { source_id: ['source_id'], matter_source_id: ['matter_source_id'], balance: ['balance'], as_of: ['as_of'] },
};
export const PROFILES: Record<Profile['key'], Profile> = {
  universal_csv: { key: 'universal_csv', label: 'Universal CSV (Fido template)', verified: true, columns: universal },
  clio_csv: { key: 'clio_csv', label: 'Clio CSV export (assumed columns; pending format verification)', verified: false, columns: {
    client: { source_id: ['id', 'contact id', ...universal.client.source_id], name: ['name', 'display name'], email: ['primary email address', 'email', 'email address'] },
    matter: { source_id: ['id', 'matter id', 'source_id'], client_source_id: ['client id', 'client_source_id'], number: ['display number', 'matter number', 'number'],
      title: ['description', 'matter description', 'title'], status: ['status', 'matter status'], parties: ['parties', 'related contacts'], adverse_parties: ['adverse parties', 'adverse_parties'],
      opened_on: ['open date', 'opened_on'], closed_on: ['close date', 'closed_on'] },
    trust_balance: { source_id: ['id', 'source_id'], matter_source_id: ['matter id', 'matter_source_id'], balance: ['trust balance', 'balance'], as_of: ['as of', 'as_of', 'date'] },
  } },
};

/** Resolve each field to a column index; missing required columns are reported, not guessed. */
export function mapHeaders(p: Profile, entity: Entity, headers: string[]) {
  const idx: Record<string, number> = {};
  for (const [field, names] of Object.entries(p.columns[entity])) {
    const i = headers.findIndex(h => names.includes(h));
    if (i >= 0) idx[field] = i;
  }
  const required: Record<Entity, string[]> = { client: ['source_id', 'name'], matter: ['source_id', 'client_source_id', 'title', 'status'], trust_balance: ['source_id', 'matter_source_id', 'balance', 'as_of'] };
  const missing = required[entity].filter(f => !(f in idx));
  return { idx, missing };
}
