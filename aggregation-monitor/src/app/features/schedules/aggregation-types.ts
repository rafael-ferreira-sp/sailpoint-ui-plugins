import type { ScheduleType } from '../../api/models';
import type { TaskKind } from '../../shared/task-kind';

/** Aggregation types with a schedule the sources `/schedules` API can read and write. */
export type ConfigurableKind = 'account' | 'entitlement';

/** Aggregation types that cannot be scheduled through the API; their schedule is inferred from runs. */
export type ObservedKind = 'dataset' | 'discovery';

export type ScheduleKind = ConfigurableKind | ObservedKind;

export const SCHEDULE_KINDS: readonly ScheduleKind[] = ['account', 'entitlement', 'dataset', 'discovery'];

export const SCHEDULE_TYPE_BY_KIND: Readonly<Record<ConfigurableKind, ScheduleType>> = {
  account: 'ACCOUNT_AGGREGATION',
  entitlement: 'GROUP_AGGREGATION',
};

export function isConfigurable(kind: ScheduleKind): kind is ConfigurableKind {
  return kind === 'account' || kind === 'entitlement';
}

export function isObserved(kind: TaskKind): kind is ObservedKind {
  return kind === 'dataset' || kind === 'discovery';
}

/**
 * Launchers that mean the platform started the run. Anything else is treated as
 * a person starting it by hand. UNVERIFIED: check the `launcher` of automatic
 * dataset and discovery runs in a tenant.
 */
export const AUTOMATIC_LAUNCHER_PATTERN = /system|schedul|automat|cron|quartz|spadmin/i;

export function isAutomaticLauncher(launcher: string | undefined | null): boolean {
  return !launcher || AUTOMATIC_LAUNCHER_PATTERN.test(launcher);
}
