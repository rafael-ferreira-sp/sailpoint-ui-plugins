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

export function isTerminal(task: Pick<TaskStatus, 'completionStatus' | 'completed'>): boolean {
  return Boolean(task.completionStatus) || Boolean(task.completed);
}

/** `1h 4m`, `3m 12s`, `45s`. */
export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return '—';
  }
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

export function taskDuration(task: Pick<TaskStatus, 'launched' | 'created' | 'completed'>, now = Date.now()): number | undefined {
  const start = Date.parse(task.launched ?? task.created ?? '');
  if (!Number.isFinite(start)) {
    return undefined;
  }
  const end = task.completed ? Date.parse(task.completed) : now;
  return Number.isFinite(end) ? end - start : undefined;
}

export interface ResultCount {
  readonly label: string;
  readonly value: unknown;
}

const COUNT_ATTRIBUTES = ['total', 'created', 'updated', 'deleted', 'optimized', 'ignored'] as const;

/** Result counters a finished task reports through `returns` + `attributes`. */
export function resultCounts(task: Pick<TaskStatus, 'returns' | 'attributes'>): ResultCount[] {
  const attributes = task.attributes ?? {};
  const fromReturns = (task.returns ?? [])
    .filter((r) => r.attributeName && attributes[r.attributeName] !== undefined && attributes[r.attributeName] !== null)
    .map((r) => ({ label: r.attributeName as string, value: attributes[r.attributeName as string] }));
  if (fromReturns.length > 0) {
    return fromReturns.filter((c) => typeof c.value === 'number' || typeof c.value === 'string');
  }
  return COUNT_ATTRIBUTES.filter((name) => typeof attributes[name] === 'number').map((name) => ({ label: name, value: attributes[name] }));
}

const OBJECT_COUNT_ATTRIBUTES = ['total', 'totalObjects', 'objectsAggregated', 'count'] as const;

/**
 * Number of objects a run aggregated, when it reports one. Account and entitlement
 * runs report `total`; dataset and discovery runs may not, so this returns
 * `undefined` rather than guessing.
 */
export function objectCount(task: Pick<TaskStatus, 'returns' | 'attributes'>): number | undefined {
  const attributes = task.attributes ?? {};
  for (const name of OBJECT_COUNT_ATTRIBUTES) {
    const value = attributes[name];
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof number === 'number' && Number.isFinite(number) && number >= 0) {
      return number;
    }
  }
  return undefined;
}

/** Short `created 4 · updated 2 · deleted 1` summary for tables. */
export function changeSummary(task: Pick<TaskStatus, 'returns' | 'attributes'>): string {
  const counts = resultCounts(task).filter((c) => ['created', 'updated', 'deleted'].includes(c.label));
  return counts.length ? counts.map((c) => `${c.label} ${String(c.value)}`).join(' · ') : '—';
}

export function messageText(message: { localizedText?: { message?: string } | null; key?: string }): string {
  return message.localizedText?.message?.trim() || message.key || '';
}

export function isFileSource(source: Pick<Source, 'connectionType'>): boolean {
  return source.connectionType?.toLowerCase() === 'file';
}
