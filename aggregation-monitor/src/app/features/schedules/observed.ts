import type { TaskStatus } from '../../api/models';
import { hourInZone, type Zone } from '../../shared/time-zone';
import { hasRunSuffix } from '../../shared/task-kind';
import { isAutomaticLauncher } from './aggregation-types';

export const OBSERVED_WINDOW_DAYS = 30;
/** Fewer runs than this say nothing about a pattern. */
export const MIN_OBSERVED_SAMPLES = 3;
/** An hour is "typical" when it holds at least this share of the runs (and at least two runs). */
const TYPICAL_HOUR_SHARE = 0.1;
/** More typical hours than this means there is no steady schedule to report. */
const MAX_REGULAR_HOURS = 6;

export type ObservedStatus = 'regular' | 'irregular' | 'insufficient';

export interface ObservedSchedule {
  readonly status: ObservedStatus;
  /** Runs the inference used. */
  readonly samples: number;
  readonly windowDays: number;
  /**
   * Hours of the day (0-23, in the display zone) in which runs typically start. For `insufficient`,
   * the hours of the few runs there are (at least the newest run), so a single run still shows up.
   * Empty for `irregular`.
   */
  readonly hours: readonly number[];
  /** Manual runs could not be told apart, so every run was used. */
  readonly includesManual: boolean;
}

export interface InferOptions {
  readonly now?: number;
  readonly windowDays?: number;
}

/** `created` is the observed execution time; resource runs report `launched: null`. */
function startOf(task: TaskStatus): number {
  return Date.parse(task.created ?? task.launched ?? '');
}

/**
 * A run the platform started. A ` - <32 hex>` suffix on `uniqueName` marks a run started by hand;
 * without a `uniqueName` the launcher decides.
 */
export function isAutomaticRun(task: TaskStatus): boolean {
  return task.uniqueName ? !hasRunSuffix(task) : isAutomaticLauncher(task.launcher);
}

/**
 * Infers when an aggregation that cannot be scheduled through the API usually
 * runs, from the start (`created`) times of its recent runs. Runs started by a
 * person are left out when they can be told apart; if that leaves too few runs, all
 * runs are used and `includesManual` says so. This is an estimate, never a
 * configured schedule.
 */
export function inferObserved(runs: readonly TaskStatus[], zone: Zone, options: InferOptions = {}): ObservedSchedule {
  const windowDays = options.windowDays ?? OBSERVED_WINDOW_DAYS;
  const since = (options.now ?? Date.now()) - windowDays * 86_400_000;
  const recent = runs.filter((run) => {
    const start = startOf(run);
    return Number.isFinite(start) && start >= since;
  });
  const automatic = recent.filter(isAutomaticRun);
  const useAll = automatic.length < MIN_OBSERVED_SAMPLES && recent.length >= MIN_OBSERVED_SAMPLES;
  const used = useAll ? recent : automatic;
  const base = { samples: used.length, windowDays, includesManual: useAll && automatic.length !== recent.length };

  if (used.length < MIN_OBSERVED_SAMPLES) {
    const seen = recent.length > 0 ? recent : newestRun(runs);
    const hours = [...new Set(seen.map((run) => hourInZone(startOf(run), zone)))].sort((a, b) => a - b);
    return { samples: seen.length, windowDays, includesManual: seen.some((run) => !isAutomaticRun(run)), status: 'insufficient', hours };
  }
  const counts = new Array<number>(24).fill(0);
  for (const run of used) {
    counts[hourInZone(startOf(run), zone)]++;
  }
  const hours = counts.flatMap((count, hour) => (count >= 2 && count / used.length >= TYPICAL_HOUR_SHARE ? [hour] : []));
  if (hours.length === 0 || hours.length > MAX_REGULAR_HOURS) {
    return { ...base, status: 'irregular', hours: [] };
  }
  return { ...base, status: 'regular', hours };
}

function newestRun(runs: readonly TaskStatus[]): TaskStatus[] {
  const dated = runs.filter((run) => Number.isFinite(startOf(run)));
  const newest = dated.reduce<TaskStatus | undefined>((best, run) => (!best || startOf(run) > startOf(best) ? run : best), undefined);
  return newest ? [newest] : [];
}
