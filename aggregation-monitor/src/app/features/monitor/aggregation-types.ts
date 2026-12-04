import type { ScheduleType } from '../../api/models';

/** Aggregations with a schedule the sources `/schedules` API can read and write. */
export type ConfigurableKind = 'account' | 'entitlement';

/** What a table row aggregates: the account schema, one group schema, or one dataset. */
export type RowKind = ConfigurableKind | 'dataset';

export const ROW_KINDS: readonly RowKind[] = ['account', 'entitlement', 'dataset'];

export const SCHEDULE_TYPE_BY_KIND: Readonly<Record<ConfigurableKind, ScheduleType>> = {
  account: 'ACCOUNT_AGGREGATION',
  entitlement: 'GROUP_AGGREGATION',
};

export function isConfigurable(kind: RowKind): kind is ConfigurableKind {
  return kind === 'account' || kind === 'entitlement';
}

/**
 * Launchers that mean the platform started the run. Anything else is treated as
 * a person starting it by hand. UNVERIFIED: check the `launcher` of automatic
 * dataset runs in a tenant.
 */
export const AUTOMATIC_LAUNCHER_PATTERN = /system|schedul|automat|cron|quartz|spadmin/i;

export function isAutomaticLauncher(launcher: string | undefined | null): boolean {
  return !launcher || AUTOMATIC_LAUNCHER_PATTERN.test(launcher);
}
