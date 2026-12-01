import type { AggregationKind, ScheduleType, TaskStatus } from '../../api/models';

/** Aggregation types with a schedule the sources `/schedules` API can read and write. */
export type ConfigurableKind = AggregationKind;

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

/**
 * Task-status `type` values of the aggregations that cannot be scheduled manually.
 * This is the one place to correct them once checked in a tenant.
 *
 * UNVERIFIED. Documented enum values are listed first. The trailing candidates are
 * guesses: the docs do not name a dataset or resource aggregation type. A tenant
 * that rejects an unknown value with 400 is handled by querying each value on its own.
 */
export const OBSERVED_TASK_TYPES: Readonly<Record<ObservedKind, readonly string[]>> = {
  dataset: ['MACHINE_IDENTITY_AGGREGATION', 'AI_AGENT_AGGREGATION', 'DATASET_AGGREGATION', 'RESOURCE_AGGREGATION'],
  discovery: ['SOURCE_APPLICATION_DISCOVERY', 'APPLICATION_DISCOVERY'],
};

export const ALL_OBSERVED_TASK_TYPES: readonly string[] = Object.values(OBSERVED_TASK_TYPES).flat();

/** Keyword fallbacks for task names that are not in the lists above. */
const OBSERVED_KEYWORDS: Readonly<Record<ObservedKind, RegExp>> = {
  dataset: /DATASET|RESOURCE_AGG|MACHINE_IDENTITY|AI_AGENT/i,
  discovery: /DISCOVER/i,
};

/**
 * Launchers that mean the platform started the run. Anything else is treated as
 * a person starting it by hand. UNVERIFIED: check the `launcher` of automatic
 * dataset and discovery runs in a tenant.
 */
export const AUTOMATIC_LAUNCHER_PATTERN = /system|schedul|automat|cron|quartz|spadmin/i;

export function isAutomaticLauncher(launcher: string | undefined | null): boolean {
  return !launcher || AUTOMATIC_LAUNCHER_PATTERN.test(launcher);
}

function taskLabels(task: TaskStatus): string[] {
  return [
    task.type,
    task.uniqueName,
    task.parentName,
    task.taskDefinitionSummary?.uniqueName,
    task.taskDefinitionSummary?.parentName,
  ].filter((v): v is string => typeof v === 'string' && v.length > 0);
}

/** Which observed aggregation a task belongs to, or `null` for any other task. Tolerant of unverified type values. */
export function classifyTask(task: TaskStatus): ObservedKind | null {
  const labels = taskLabels(task);
  for (const kind of ['discovery', 'dataset'] as const) {
    if (labels.some((label) => OBSERVED_TASK_TYPES[kind].includes(label))) {
      return kind;
    }
  }
  for (const kind of ['discovery', 'dataset'] as const) {
    if (labels.some((label) => OBSERVED_KEYWORDS[kind].test(label))) {
      return kind;
    }
  }
  return null;
}
