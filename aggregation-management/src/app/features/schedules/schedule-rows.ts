import type { Source, SourceSchedule, TaskStatus } from '../../api/models';
import { describeCron, cronHourBuckets, firesDaily, parseCron, type CronDescription } from '../../shared/cron';
import { healthState, isFileSource, type HealthState } from '../../shared/display';
import { fixedZone, ianaZone, isValidTimeZone, type Zone } from '../../shared/time-zone';
import {
  SCHEDULE_KINDS,
  SCHEDULE_TYPE_BY_KIND,
  isObserved,
  type ConfigurableKind,
  type ObservedKind,
  type ScheduleKind,
} from './aggregation-types';
import { classifyTask } from '../../shared/task-kind';
import { inferObserved, type ObservedSchedule } from './observed';

export type ScheduleMode = 'scheduled' | 'observed' | 'unscheduled';

export type SchedulesState =
  { readonly status: 'loaded'; readonly schedules: readonly SourceSchedule[] } | { readonly status: 'error'; readonly message: string };

export type LastRuns = Partial<Record<ConfigurableKind, TaskStatus>>;

export interface ZoneContext {
  /** IANA org time zone, when it could be read. */
  readonly orgTimeZone: string | null;
  /** Fixed GMT offset in minutes by managed cluster id. */
  readonly clusterOffsets: ReadonlyMap<string, number>;
}

export interface ScheduleRow {
  readonly key: string;
  readonly source: Source;
  readonly sourceName: string;
  readonly health: HealthState;
  readonly kind: ScheduleKind;
  /** Meaningful once `scheduleState` is `loaded`, or for observed rows. */
  readonly mode: ScheduleMode;
  readonly scheduleState: 'pending' | 'loaded' | 'error';
  readonly scheduleError?: string;
  readonly cron?: string;
  readonly description?: CronDescription;
  readonly observed?: ObservedSchedule;
  /** Zone the source evaluates its cron in. */
  readonly executionZone: Zone;
  /** False when the source's zone could not be determined, so the cron hours are shown unshifted. */
  readonly zoneKnown: boolean;
  readonly lastRun?: TaskStatus;
  /** Hours (0-23) of the display zone in which this row's schedule fires or typically runs. */
  readonly hours: readonly number[];
  /** Fires every day, so it counts fully toward a daily peak. */
  readonly daily: boolean;
}

export interface BuildRowsInput {
  readonly sources: readonly Source[];
  readonly schedules: ReadonlyMap<string, SchedulesState>;
  readonly lastRuns: ReadonlyMap<string, LastRuns>;
  /** Newest first. Only dataset and discovery tasks are used. */
  readonly observedTasks: readonly TaskStatus[];
  readonly zones: ZoneContext;
  readonly display: Zone;
  readonly now: number;
  /** Also list an unscheduled entitlement row for sources with no entitlement history. */
  readonly showAllEntitlement?: boolean;
}

/** File sources cannot be scheduled, and `NO_AGGREGATION` sources have nothing to aggregate. */
export function isScheduleEligible(source: Source): boolean {
  return !isFileSource(source) && !source.features?.includes('NO_AGGREGATION');
}

/**
 * The zone a source evaluates its cron in: the VA cluster's fixed offset for
 * VA-connected sources, otherwise the org time zone. `zoneKnown` is false when
 * that zone is not available, in which case the display zone stands in.
 */
export function executionZoneFor(source: Source, zones: ZoneContext, display: Zone): { zone: Zone; known: boolean } {
  const clusterId = source.cluster?.id;
  if (clusterId) {
    const offset = zones.clusterOffsets.get(clusterId);
    return offset === undefined ? { zone: display, known: false } : { zone: fixedZone(offset), known: true };
  }
  return isValidTimeZone(zones.orgTimeZone) ? { zone: ianaZone(zones.orgTimeZone), known: true } : { zone: display, known: false };
}

function sourceIdOf(task: TaskStatus, byId: ReadonlyMap<string, string>, byName: ReadonlyMap<string, string>): string | undefined {
  return (task.target?.id && byId.get(task.target.id)) || (task.target?.name && byName.get(task.target.name)) || undefined;
}

const KIND_ORDER = new Map(SCHEDULE_KINDS.map((kind, index) => [kind, index]));

/** One row per source and aggregation type, in source name then type order. */
export function buildRows(input: BuildRowsInput): ScheduleRow[] {
  const { sources, schedules, lastRuns, zones, display, now } = input;
  const byId = new Map(sources.map((s) => [s.id, s.id]));
  const byName = new Map(sources.map((s) => [s.name, s.id]));
  const rows: ScheduleRow[] = [];

  const base = (source: Source, kind: ScheduleKind) => {
    const exec = executionZoneFor(source, zones, display);
    return {
      key: `${source.id}:${kind}`,
      source,
      sourceName: source.name,
      health: healthState(source),
      kind,
      executionZone: exec.zone,
      zoneKnown: exec.known,
    };
  };

  for (const source of sources) {
    if (!isScheduleEligible(source)) {
      continue;
    }
    const state = schedules.get(source.id);
    const runs = lastRuns.get(source.id) ?? {};
    for (const kind of ['account', 'entitlement'] as const) {
      const schedule = state?.status === 'loaded' ? state.schedules.find((s) => s.type === SCHEDULE_TYPE_BY_KIND[kind]) : undefined;
      if (kind === 'entitlement' && !schedule && !runs.entitlement && !input.showAllEntitlement) {
        continue;
      }
      const row = base(source, kind);
      const parsed = schedule ? parseCron(schedule.cronExpression) : null;
      rows.push({
        ...row,
        mode: schedule ? 'scheduled' : 'unscheduled',
        scheduleState: state?.status === 'loaded' ? 'loaded' : (state?.status ?? 'pending'),
        scheduleError: state?.status === 'error' ? state.message : undefined,
        cron: schedule?.cronExpression,
        description: schedule ? describeCron(schedule.cronExpression) : undefined,
        lastRun: runs[kind],
        hours: parsed ? cronHourBuckets(parsed, row.executionZone, display, now) : [],
        daily: parsed ? firesDaily(parsed) : false,
      });
    }
  }

  const groups = new Map<string, { source: Source; kind: ObservedKind; tasks: TaskStatus[] }>();
  const sourcesById = new Map(sources.map((s) => [s.id, s]));
  for (const task of input.observedTasks) {
    const kind = classifyTask(task);
    const sourceId = kind && isObserved(kind) && sourceIdOf(task, byId, byName);
    const source = sourceId ? sourcesById.get(sourceId) : undefined;
    if (!kind || !isObserved(kind) || !source || isFileSource(source)) {
      continue;
    }
    const key = `${source.id}:${kind}`;
    const group = groups.get(key) ?? { source, kind, tasks: [] };
    group.tasks.push(task);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const observed = inferObserved(group.tasks, display, { now });
    rows.push({
      ...base(group.source, group.kind),
      mode: 'observed',
      scheduleState: 'loaded',
      observed,
      lastRun: group.tasks[0],
      hours: observed.hours,
      daily: true,
    });
  }

  return rows.sort((a, b) => a.sourceName.localeCompare(b.sourceName) || (KIND_ORDER.get(a.kind) ?? 0) - (KIND_ORDER.get(b.kind) ?? 0));
}

export interface HourBucket {
  readonly hour: number;
  readonly configured: number;
  readonly observed: number;
}

/** Jobs active in each of the 24 hours: configured schedules and observed ones counted separately. */
export function buildHourBuckets(rows: readonly ScheduleRow[], options: { dailyOnly?: boolean } = {}): HourBucket[] {
  const configured = new Array<number>(24).fill(0);
  const observed = new Array<number>(24).fill(0);
  for (const row of rows) {
    if (options.dailyOnly && !row.daily) {
      continue;
    }
    const target = row.mode === 'observed' ? observed : row.mode === 'scheduled' ? configured : null;
    row.hours.forEach((hour) => {
      if (target) {
        target[hour]++;
      }
    });
  }
  return configured.map((count, hour) => ({ hour, configured: count, observed: observed[hour] }));
}
