import { html, raw } from './html.ts';
import { US_JURISDICTIONS, TIMEZONES, US_TIMEZONES, isJurisdiction, isWorkflowJurisdiction, validTimezone } from '../domain/reference_data.ts';

const option = (value: string, label: string, selected: unknown) =>
  html`<option value="${value}" ${value === selected ? raw('selected') : ''}>${label}</option>`;
export function jurisdictionPicklist(selected: unknown, workflow = false, label = 'Practice jurisdiction') {
  const valid = workflow ? isWorkflowJurisdiction(selected) : isJurisdiction(selected);
  return html`<select name="jurisdiction" aria-label="${label}" required>
    <option value="" ${valid ? '' : raw('selected')} disabled>Choose a jurisdiction</option>
    ${workflow ? option('US', 'United States (nationwide)', selected) : ''}
    ${Object.entries(US_JURISDICTIONS).map(([key, name]) => option(key, name + ' (' + key.slice(3) + ')', selected))}
  </select>${selected && !valid ? html`<small class="hint">The saved jurisdiction is not recognized. Choose a valid jurisdiction to update.</small>` : ''}`;
}
export function timezonePicklist(selected: unknown, label = 'Timezone') {
  const valid = validTimezone(selected);
  // Preserve previously saved valid aliases omitted from the current ICU list.
  const other = TIMEZONES.filter(t => !(US_TIMEZONES as readonly string[]).includes(t));
  if (valid && !TIMEZONES.includes(selected)) other.unshift(selected);
  const labels = (t: string) => t.replaceAll('_', ' ');
  return html`<select name="timezone" aria-label="${label}" required>
    <option value="" ${valid ? '' : raw('selected')} disabled>Choose a timezone</option>
    <optgroup label="Common U.S. timezones">${US_TIMEZONES.map(t => option(t, labels(t), selected))}</optgroup>
    <optgroup label="Other IANA timezones">${other.map(t => option(t, labels(t), selected))}</optgroup>
  </select>${selected && !valid ? html`<small class="hint">The saved timezone is not recognized. Choose a valid timezone to update.</small>` : ''}`;
}
