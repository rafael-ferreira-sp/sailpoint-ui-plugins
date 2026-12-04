import type { TaskStatus } from '../../api/models';

export const TYPICAL_WINDOW_DAYS = 30;
/** Newest runs considered. */
export const TYPICAL_MAX_RUNS = 10;
/** Below this many runs the value is shown with its run count. */
export const TYPICAL_MIN_RUNS = 3;

export interface TypicalDuration {
  /** Median run time in ms. */
  readonly medianMs: number;
  readonly minMs: number;
  readonly maxMs: number;
  readonly samples: number;
}

const COUNTED = new Set(['SUCCESS', 'WARNING']);

/** `completed − (launched ?? created)`; resource runs report `launched: null`. */
export function runDurationMs(task: TaskStatus): number | undefined {
  const end = Date.parse(task.completed ?? '');
  const start = Date.parse(task.launched ?? task.created ?? '');
  return Number.isFinite(end) && Number.isFinite(start) && end >= start ? end - start : undefined;
}

/**
 * Median run time of the newest (up to 10) successful or warning runs created in the last
 * 30 days. Failed, terminated and running tasks are left out. `undefined` with no such run.
 */
export function typicalDuration(tasks: readonly TaskStatus[], now: number): TypicalDuration | undefined {
  const since = now - TYPICAL_WINDOW_DAYS * 86_400_000;
  const durations = tasks
    .filter((task) => COUNTED.has(task.completionStatus ?? '') && Date.parse(task.created ?? '') >= since)
    .sort((a, b) => Date.parse(b.created ?? '') - Date.parse(a.created ?? ''))
    .map(runDurationMs)
    .filter((ms): ms is number => ms !== undefined)
    .slice(0, TYPICAL_MAX_RUNS)
    .sort((a, b) => a - b);
  if (durations.length === 0) {
    return undefined;
  }
  const mid = Math.floor(durations.length / 2);
  const medianMs = durations.length % 2 ? durations[mid] : Math.round((durations[mid - 1] + durations[mid]) / 2);
  return { medianMs, minMs: durations[0], maxMs: durations[durations.length - 1], samples: durations.length };
}

/** "47 s", "3 min 20 s", "1 h 05 min". */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    const rest = seconds % 60;
    return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
  }
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}
