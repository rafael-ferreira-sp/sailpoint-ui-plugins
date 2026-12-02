import type { CompletionStatus, TaskStatus } from '../../api/models';
import { completionKey } from '../../shared/display';

export interface AggregationTaskRow {
  /** All columns but End Time; rows with the same key are the same row. */
  readonly key: string;
  /** `target.name`. */
  readonly source: string | null;
  /** `uniqueName`, as the API sent it. */
  readonly aggregationType: string | null;
  /** `completed`, `null` while the task has none. */
  readonly endTime: string | null;
  /** `completed` in epoch ms. A task with no (or an unreadable) completed time ranks as newest. */
  readonly endMs: number;
  /** `completionStatus`, `null` while running. */
  readonly completionStatus: CompletionStatus | null;
  /** `attributes.total` as a number, `null` when missing or not numeric. */
  readonly total: number | null;
}

/** `attributes.total` arrives as a numeric string; this parses it. */
export function parseTotal(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : null;
}

function endMsOf(completed: string | null | undefined): number {
  const ms = completed ? Date.parse(completed) : NaN;
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
}

export function toRow(task: TaskStatus): AggregationTaskRow {
  const source = task.target?.name ?? null;
  const aggregationType = task.uniqueName ?? null;
  const total = parseTotal(task.attributes?.['total']);
  const status = completionKey(task);
  return {
    key: JSON.stringify([source, aggregationType, status, total]),
    source,
    aggregationType,
    endTime: task.completed ?? null,
    endMs: endMsOf(task.completed),
    completionStatus: task.completionStatus ?? null,
    total,
  };
}

/**
 * One row per task, none filtered out. Rows equal in every column except End Time collapse to the
 * one with the latest `completed` (a missing one counts as latest; on a tie the first stays).
 * Sorted by End Time, newest first, so tasks with no completed time come first.
 */
export function buildTaskRows(tasks: readonly TaskStatus[]): AggregationTaskRow[] {
  const latest = new Map<string, AggregationTaskRow>();
  for (const task of tasks) {
    const row = toRow(task);
    const kept = latest.get(row.key);
    if (!kept || row.endMs > kept.endMs) {
      latest.set(row.key, row);
    }
  }
  return [...latest.values()].sort((a, b) => (a.endMs === b.endMs ? 0 : b.endMs > a.endMs ? 1 : -1));
}
