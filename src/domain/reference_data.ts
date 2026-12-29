// Canonical U.S. jurisdictions for structured profile and workflow fields.
// Federal/nationwide is only a workflow scope, not a firm's primary jurisdiction.
export const US_JURISDICTIONS = {
  'US-AL': 'Alabama', 'US-AK': 'Alaska', 'US-AZ': 'Arizona', 'US-AR': 'Arkansas',
  'US-CA': 'California', 'US-CO': 'Colorado', 'US-CT': 'Connecticut', 'US-DE': 'Delaware',
  'US-DC': 'District of Columbia', 'US-FL': 'Florida', 'US-GA': 'Georgia', 'US-HI': 'Hawaii',
  'US-ID': 'Idaho', 'US-IL': 'Illinois', 'US-IN': 'Indiana', 'US-IA': 'Iowa', 'US-KS': 'Kansas',
  'US-KY': 'Kentucky', 'US-LA': 'Louisiana', 'US-ME': 'Maine', 'US-MD': 'Maryland',
  'US-MA': 'Massachusetts', 'US-MI': 'Michigan', 'US-MN': 'Minnesota', 'US-MS': 'Mississippi',
  'US-MO': 'Missouri', 'US-MT': 'Montana', 'US-NE': 'Nebraska', 'US-NV': 'Nevada',
  'US-NH': 'New Hampshire', 'US-NJ': 'New Jersey', 'US-NM': 'New Mexico', 'US-NY': 'New York',
  'US-NC': 'North Carolina', 'US-ND': 'North Dakota', 'US-OH': 'Ohio', 'US-OK': 'Oklahoma',
  'US-OR': 'Oregon', 'US-PA': 'Pennsylvania', 'US-RI': 'Rhode Island', 'US-SC': 'South Carolina',
  'US-SD': 'South Dakota', 'US-TN': 'Tennessee', 'US-TX': 'Texas', 'US-UT': 'Utah',
  'US-VT': 'Vermont', 'US-VA': 'Virginia', 'US-WA': 'Washington', 'US-WV': 'West Virginia',
  'US-WI': 'Wisconsin', 'US-WY': 'Wyoming', 'US-AS': 'American Samoa', 'US-GU': 'Guam',
  'US-MP': 'Northern Mariana Islands', 'US-PR': 'Puerto Rico', 'US-VI': 'U.S. Virgin Islands',
} as const;
export const isJurisdiction = (v: unknown): v is keyof typeof US_JURISDICTIONS =>
  typeof v === 'string' && Object.hasOwn(US_JURISDICTIONS, v);
export const isWorkflowJurisdiction = (v: unknown) => v === 'US' || isJurisdiction(v);
export const jurisdictionLabel = (v: string | null | undefined) => v == null ? 'Not set' :
  v === 'US' ? 'United States (nationwide)' : isJurisdiction(v) ? US_JURISDICTIONS[v] : 'Unrecognized jurisdiction — update required';
export const US_TIMEZONES = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix',
  'America/Los_Angeles', 'America/Anchorage', 'America/Adak', 'Pacific/Honolulu',
  'America/Puerto_Rico', 'Pacific/Guam', 'Pacific/Pago_Pago', 'Pacific/Saipan', 'America/St_Thomas'] as const;
export const TIMEZONES = [...new Set([...US_TIMEZONES, 'Etc/UTC', ...Intl.supportedValuesOf('timeZone')])];
export function validTimezone(v: unknown): v is string {
  if (typeof v !== 'string' || !v.includes('/') || !/^[A-Za-z0-9_+/-]+$/.test(v) || v.length > 100) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: v }); return true; } catch { return false; }
}
