import { TASK_TYPE_BY_KIND, type AggregationKind, type ScheduleType, type TaskStatus } from '../../api/models';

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
 * Documented task-status `type` values of the aggregations that cannot be scheduled
 * manually. They are used to fetch those runs by type and to classify them.
 *
 * The real `type` of a dataset or resource aggregation run is NOT known and is not
 * listed: guessed values (`DATASET_AGGREGATION`, `RESOURCE_AGGREGATION`) never matched
 * a tenant's runs. Those runs are found by scanning recent tasks and classifying them
 * by name instead, see `OBSERVED_KEYWORDS`.
 */
export const OBSERVED_TASK_TYPES: Readonly<Record<ObservedKind, readonly string[]>> = {
  dataset: ['MACHINE_IDENTITY_AGGREGATION', 'AI_AGENT_AGGREGATION'],
  discovery: ['SOURCE_APPLICATION_DISCOVERY', 'APPLICATION_DISCOVERY'],
};

export const ALL_OBSERVED_TASK_TYPES: readonly string[] = Object.values(OBSERVED_TASK_TYPES).flat();

/**
 * Case-insensitive name matches for runs whose `type` is not one of the tokens above.
 * Applied to `taskDefinitionSummary.uniqueName`, `uniqueName`, `parentName` and `type`.
 * Dataset/resource runs read "Resource Aggregation" or "Dataset Aggregation".
 */
export const OBSERVED_KEYWORDS: Readonly<Record<ObservedKind, RegExp>> = {
  dataset: /dataset|resource|machine[\s_-]*identity|ai[\s_-]*agent/i,
  discovery: /discover/i,
};

/** Task types of the account and entitlement aggregations, which have their own rows and are never observed. */
const CONFIGURABLE_TASK_TYPES: readonly string[] = Object.values(TASK_TYPE_BY_KIND);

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

/**
 * Which observed aggregation a task belongs to, or `null` for any other task. Matches the
 * documented `type` tokens first, then the names by keyword, so a run is found whatever its
 * `type` value is.
 */
export function classifyTask(task: TaskStatus): ObservedKind | null {
  if (task.type && CONFIGURABLE_TASK_TYPES.includes(task.type)) {
    return null;
  }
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
