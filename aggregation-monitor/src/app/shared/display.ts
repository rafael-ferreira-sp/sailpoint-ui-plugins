import type { CompletionStatus, Source, TaskStatus } from '../api/models';

export type TagSeverity = 'success' | 'info' | 'warn' | 'danger' | 'secondary' | 'contrast';

export type HealthState = 'healthy' | 'unhealthy' | 'unchecked';

export function healthState(source: Pick<Source, 'healthy' | 'status'>): HealthState {
  if (source.status?.includes('UNCHECKED')) {
    return 'unchecked';
  }
  if (source.healthy === true || source.status === 'SOURCE_STATE_HEALTHY') {
    return 'healthy';
  }
  if (source.healthy === false || source.status) {
    return 'unhealthy';
  }
  return 'unchecked';
}

export const HEALTH_SEVERITY: Readonly<Record<HealthState, TagSeverity>> = {
  healthy: 'success',
  unhealthy: 'danger',
  unchecked: 'secondary',
};

export function completionKey(task: Pick<TaskStatus, 'completionStatus'>): CompletionStatus | 'RUNNING' {
  return task.completionStatus ?? 'RUNNING';
}

export function completionSeverity(task: Pick<TaskStatus, 'completionStatus'>): TagSeverity {
  switch (task.completionStatus) {
    case 'SUCCESS':
      return 'success';
    case 'WARNING':
      return 'warn';
    case 'ERROR':
    case 'TERMINATED':
      return 'danger';
    case 'TEMPERROR':
    case 'TEMP_ERROR':
      return 'warn';
    default:
      return 'info';
  }
}

/** A count given as a number or a numeric string. */
/** A non-negative count from a task attribute (attributes are strings in real payloads). */
export function countValue(value: unknown): number | undefined {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 ? number : undefined;
}

const OBJECT_COUNT_ATTRIBUTES = ['total', 'totalObjects', 'objectsAggregated', 'count'] as const;

/**
 * Number of objects a run aggregated: `attributes.total` (a string in real payloads,
 * for account, entitlement and resource runs), or `undefined` when a run reports none.
 */
export function objectCount(task: Pick<TaskStatus, 'returns' | 'attributes'>): number | undefined {
  const attributes = task.attributes ?? {};
  for (const name of OBJECT_COUNT_ATTRIBUTES) {
    const value = countValue(attributes[name]);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

export function isFileSource(source: Pick<Source, 'connectionType'>): boolean {
  return source.connectionType?.toLowerCase() === 'file';
}
