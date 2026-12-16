// One contract for the deployed Schedule and the invocation-freshness check. A successful
// invocation is operational evidence, not proof that a recurring scheduler is enabled.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_CRON_SCHEDULE = '17 7 * * *';
export type SchedulerContract = { name: 'fido-worker'; path: '/cron/tick'; requestMethod: 'GET'; schedule: string; maxAgeS: number };
const BAKED = join(import.meta.dirname, '../../worker-schedule.json');
const field = (value: string, min: number, max: number) => value.split(',').every(part => {
  const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
  if (!m || (m[2] && (Number(m[2]) < 1 || Number(m[2]) > max - min + 1))) return false;
  if (m[1] === '*') return true;
  const bounds = m[1].split('-').map(Number);
  return bounds.every(n => n >= min && n <= max) && (bounds.length === 1 || bounds[0] <= bounds[1]);
});

export function schedulerContract(env: NodeJS.ProcessEnv = process.env): SchedulerContract {
  const schedule = (env.FIDO_CRON_SCHEDULE?.trim() || DEFAULT_CRON_SCHEDULE).split(/\s+/).join(' ');
  const parts = schedule.split(/\s+/), limits = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];
  if (parts.length !== 5 || !parts.every((p, i) => field(p, limits[i][0], limits[i][1]))) throw new Error('FIDO_CRON_SCHEDULE must be a valid numeric five-field cron expression');
  const age = env.FIDO_CRON_MAX_AGE_S?.trim();
  if (!age && schedule !== DEFAULT_CRON_SCHEDULE) throw new Error('Custom FIDO_CRON_SCHEDULE requires FIDO_CRON_MAX_AGE_S');
  const maxAgeS = age ? Number(age) : 90_000; // daily cadence plus one hour of allowed delay
  if (!Number.isInteger(maxAgeS) || maxAgeS < 60 || maxAgeS > 2_764_800) throw new Error('FIDO_CRON_MAX_AGE_S must be an integer from 60 to 2764800 seconds');
  if (schedule === DEFAULT_CRON_SCHEDULE && maxAgeS < 86_400) throw new Error('FIDO_CRON_MAX_AGE_S is shorter than the configured daily cadence');
  return { name: 'fido-worker', path: '/cron/tick', requestMethod: 'GET', schedule: parts.join(' '), maxAgeS };
}

export const schedulesConfig = (c: SchedulerContract) => ({ [c.name]: { schedule: c.schedule, path: c.path, requestMethod: c.requestMethod } });

/** The build ships nonsecret scheduling metadata alongside the function. Runtime overrides must
 * agree with it, so a different build-time schedule cannot silently change the freshness window. */
export function runtimeSchedulerContract(env: NodeJS.ProcessEnv = process.env): SchedulerContract {
  if (!existsSync(BAKED)) return schedulerContract(env); // direct Node/test execution
  const baked = JSON.parse(readFileSync(BAKED, 'utf8'));
  if (baked.schema !== 1 || baked.name !== 'fido-worker' || baked.path !== '/cron/tick' || baked.requestMethod !== 'GET') throw new Error('Baked worker schedule metadata is invalid');
  const recorded = schedulerContract({ FIDO_CRON_SCHEDULE: baked.schedule, FIDO_CRON_MAX_AGE_S: String(baked.maxAgeS) });
  const effective = schedulerContract({ ...env, FIDO_CRON_SCHEDULE: env.FIDO_CRON_SCHEDULE?.trim() || recorded.schedule, FIDO_CRON_MAX_AGE_S: env.FIDO_CRON_MAX_AGE_S?.trim() || String(recorded.maxAgeS) });
  if (effective.schedule !== recorded.schedule || effective.maxAgeS !== recorded.maxAgeS) throw new Error('Runtime worker schedule differs from the baked contract; rebuild the deployment');
  return recorded;
}
