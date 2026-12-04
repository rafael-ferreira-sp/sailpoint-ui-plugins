import type { Source, SourceDataset, SourceSchedule, SourceSchema, TaskStatus } from '../../api/models';
import { describeCron, cronHourBuckets, firesDaily, parseCron, type CronDescription } from '../../shared/cron';
import { healthState, isFileSource, type HealthState } from '../../shared/display';
import { classifyTask, newestFirst, resourceTypeDetail, resourceTypeOf } from '../../shared/task-kind';
import { fixedZone, ianaZone, isValidTimeZone, type Zone } from '../../shared/time-zone';
import { ROW_KINDS, SCHEDULE_TYPE_BY_KIND, type ConfigurableKind, type RowKind } from './aggregation-types';
import { inferObserved, type ObservedSchedule } from './observed';
import { typicalDuration, type TypicalDuration } from './typical-duration';

/** Scheduled or Unscheduled for accounts and entitlements; Auto or Disabled for datasets (`aggregationEnabled`). */
export type RowMode = 'scheduled' | 'unscheduled' | 'auto' | 'disabled';

export type Loadable<T> =
  | { readonly status: 'pending' }
  | { readonly status: 'loaded'; readonly value: T }
  | { readonly status: 'error'; readonly message: string };

/** Error message of a part the user's level does not allow loading. */
export const NOT_PERMITTED = 'not-permitted';

/** What was loaded per source. Missing entries are pending. */
export interface SourceDetail {
  readonly schedules?: Loadable<readonly SourceSchedule[]>;
  readonly schemas?: Loadable<readonly SourceSchema[]>;
  readonly datasets?: Loadable<readonly SourceDataset[]>;
}

/** Whether task history has been read: `unavailable` when it is not readable or failed. */
export type HistoryState = 'pending' | 'loaded' | 'unavailable';

/** `none`: history was read and holds no run in its 90 days. `unknown`: history is unavailable. */
export type RunState = 'pending' | 'found' | 'none' | 'unknown';

export interface ZoneContext {
  /** IANA org time zone, when it could be read. */
  readonly orgTimeZone: string | null;
  /** Fixed GMT offset in minutes by managed cluster id. */
  readonly clusterOffsets: ReadonlyMap<string, number>;
}

export interface MonitorRow {
  readonly key: string;
  readonly source: Source;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly health: HealthState;
  readonly kind: RowKind;
  /** Schema name (`account`, `group`, …) or dataset name. Empty for a row named after its kind. */
  readonly label: string;
  /** Dataset id, shown under the name. */
  readonly detail?: string;
  /** Names of the dataset's resources. */
  readonly resources: readonly string[];
  /** Every group schema of the source. One entitlement aggregation covers them all. */
  readonly groupSchemas: readonly string[];
  readonly dataset?: SourceDataset;
  /** A dataset seen only in task history, not in the source's dataset list. */
  readonly unmatched?: boolean;
  /** Stands in for the datasets of a source whose dataset list could not be read. */
  readonly datasetsUnavailable?: boolean;
  /** Absent while the schedule is loading or could not be read. */
  readonly mode?: RowMode;
  readonly scheduleState: 'pending' | 'loaded' | 'error';
  readonly scheduleError?: string;
  readonly cron?: string;
  readonly description?: CronDescription;
  readonly observed?: ObservedSchedule;
  /** Zone the source evaluates its cron in. */
  readonly executionZone: Zone;
  /** False when the source's zone could not be determined, so the cron hours are shown unshifted. */
  readonly zoneKnown: boolean;
  readonly runState: RunState;
  readonly lastRun?: TaskStatus;
  readonly typical?: TypicalDuration;
  /** Hours (0-23, display zone) in which the row's schedule fires or it typically runs. */
  readonly hours: readonly number[];
  readonly daily: boolean;
  /** Counted in the hour chart. The entitlement rows of a source share one schedule, counted once. */
  readonly inChart: boolean;
}

export interface BuildRowsInput {
  readonly sources: readonly Source[];
  readonly details: ReadonlyMap<string, SourceDetail>;
  /** Account, entitlement and dataset tasks, any order. */
  readonly tasks: readonly TaskStatus[];
  readonly history: HistoryState;
  /** Task ids of dataset runs started from the plugin, by `datasetKey`. */
  readonly startedDatasetRuns?: ReadonlyMap<string, string>;
  readonly zones: ZoneContext;
  readonly display: Zone;
  readonly now: number;
}

/** File sources cannot be scheduled, and `NO_AGGREGATION` sources have nothing to aggregate. */
export function isMonitored(source: Source): boolean {
  return !isFileSource(source) && !source.features?.includes('NO_AGGREGATION');
}

export function datasetKey(sourceId: string, datasetId: string): string {
  return `${sourceId}:dataset:${datasetId}`;
}

/**
 * The zone a source evaluates its cron in: the VA cluster's fixed offset for
 * VA-connected sources, otherwise the org time zone. `known` is false when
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

/** Source ids of tasks, matched on `target.id`, falling back to `target.name`. */
function sourceMatcher(sources: readonly Source[]): (task: TaskStatus) => string | undefined {
  const byId = new Set(sources.map((s) => s.id));
  const byName = new Map(sources.map((s) => [s.name, s.id]));
  return (task) =>
    (task.target?.id && byId.has(task.target.id) ? task.target.id : undefined) ??
    (task.target?.name ? byName.get(task.target.name) : undefined);
}

/** Picks the newest task per source, matched on `target.id`, falling back to `target.name`. */
export function latestRunsBySource(sources: readonly Source[], tasks: readonly TaskStatus[]): Map<string, TaskStatus> {
  const sourceOf = sourceMatcher(sources);
  const latest = new Map<string, TaskStatus>();
  for (const task of newestFirst(tasks)) {
    const sourceId = sourceOf(task);
    if (sourceId && !latest.has(sourceId)) {
      latest.set(sourceId, task);
    }
  }
  return latest;
}

const ACCOUNT_SCHEMA = 'account';
const GROUP_SCHEMA = 'group';

const sameName = (a: string | undefined, b: string) => a?.trim().toLowerCase() === b;

export interface AggregatableSchemas {
  /** Name of the account schema, if the source has one. */
  readonly account?: string;
  /** Names of the group (entitlement) schemas, sorted. */
  readonly groups: readonly string[];
}

/**
 * The account schema and the group schemas: those the account schema's attributes point to,
 * or a schema named `group` when none are referenced. Other schemas (dataset resources) are
 * left to the dataset list. Until the schemas are loaded, the source list's references stand in.
 */
export function aggregatableSchemas(source: Source, schemas: Loadable<readonly SourceSchema[]> | undefined): AggregatableSchemas {
  if (schemas?.status !== 'loaded') {
    const refs = source.schemas ?? [];
    const account = refs.length === 0 ? ACCOUNT_SCHEMA : refs.find((r) => sameName(r.name, ACCOUNT_SCHEMA))?.name;
    const groups = refs.filter((r) => sameName(r.name, GROUP_SCHEMA)).map((r) => r.name ?? GROUP_SCHEMA);
    return { account, groups };
  }
  const account = schemas.value.find((s) => sameName(s.name, ACCOUNT_SCHEMA));
  const refIds = new Set<string>();
  const refNames = new Set<string>();
  for (const attribute of account?.attributes ?? []) {
    if (attribute.schema?.id) {
      refIds.add(attribute.schema.id);
    }
    if (attribute.schema?.name) {
      refNames.add(attribute.schema.name);
    }
  }
  const others = schemas.value.filter((s) => s !== account);
  let groups = others.filter((s) => refIds.has(s.id) || refNames.has(s.name));
  if (groups.length === 0) {
    groups = others.filter((s) => sameName(s.name, GROUP_SCHEMA));
  }
  return { account: account?.name, groups: groups.map((s) => s.name).sort((a, b) => a.localeCompare(b)) };
}

/** The resource type in a resource aggregation's name, e.g. `azure:foundry`. */
export function datasetToken(task: TaskStatus): string | undefined {
  return resourceTypeDetail(resourceTypeOf(task))?.toLowerCase();
}

/** A dataset matches a run whose resource type is the dataset id or one of its resource ids (unverified which). */
export function datasetMatches(dataset: SourceDataset, token: string | undefined): boolean {
  if (!token) {
    return false;
  }
  return dataset.id.toLowerCase() === token || (dataset.resources ?? []).some((r) => r.id?.toLowerCase() === token);
}

function runStateOf(history: HistoryState, lastRun: TaskStatus | undefined): RunState {
  if (lastRun) {
    return 'found';
  }
  return history === 'loaded' ? 'none' : history === 'pending' ? 'pending' : 'unknown';
}

const KIND_ORDER = new Map(ROW_KINDS.map((kind, index) => [kind, index]));

/**
 * Rows from the inventory, not from runs: per monitored source an Accounts row, one row per
 * group schema and one row per dataset, each with its schedule (or Auto/Disabled), last run,
 * result and typical run time. Datasets that never ran still get a row.
 */
export function buildRows(input: BuildRowsInput): MonitorRow[] {
  const { sources, details, history, zones, display, now } = input;
  const monitored = sources.filter(isMonitored);
  const sourceOf = sourceMatcher(monitored);
  const started = new Map([...(input.startedDatasetRuns ?? [])].map(([key, taskId]) => [taskId, key]));

  const bySource = new Map<string, Record<RowKind, TaskStatus[]>>();
  for (const task of newestFirst(input.tasks)) {
    const kind = classifyTask(task);
    const sourceId = sourceOf(task);
    if (!sourceId || (kind !== 'account' && kind !== 'entitlement' && kind !== 'dataset')) {
      continue;
    }
    const lists = bySource.get(sourceId) ?? { account: [], entitlement: [], dataset: [] };
    lists[kind].push(task);
    bySource.set(sourceId, lists);
  }

  const rows: MonitorRow[] = [];
  for (const source of monitored) {
    const detail = details.get(source.id) ?? {};
    const tasks = bySource.get(source.id) ?? { account: [], entitlement: [], dataset: [] };
    const exec = executionZoneFor(source, zones, display);
    const base = {
      source,
      sourceId: source.id,
      sourceName: source.name,
      health: healthState(source),
      executionZone: exec.zone,
      zoneKnown: exec.known,
      resources: [] as string[],
      groupSchemas: [] as string[],
    };
    const schemas = aggregatableSchemas(source, detail.schemas);

    const configurableRow = (kind: ConfigurableKind, label: string, inChart: boolean): MonitorRow => {
      const state = detail.schedules ?? { status: 'pending' };
      const schedule = state.status === 'loaded' ? state.value.find((s) => s.type === SCHEDULE_TYPE_BY_KIND[kind]) : undefined;
      const parsed = schedule ? parseCron(schedule.cronExpression) : null;
      const runs = tasks[kind];
      return {
        ...base,
        key: `${source.id}:${kind}:${label}`,
        kind,
        label,
        groupSchemas: kind === 'entitlement' ? schemas.groups : [],
        mode: state.status === 'loaded' ? (schedule ? 'scheduled' : 'unscheduled') : undefined,
        scheduleState: state.status,
        scheduleError: state.status === 'error' ? state.message : undefined,
        cron: schedule?.cronExpression,
        description: schedule ? describeCron(schedule.cronExpression) : undefined,
        runState: runStateOf(history, runs[0]),
        lastRun: runs[0],
        typical: typicalDuration(runs, now),
        hours: parsed ? cronHourBuckets(parsed, exec.zone, display, now) : [],
        daily: parsed ? firesDaily(parsed) : false,
        inChart,
      };
    };

    if (schemas.account) {
      rows.push(configurableRow('account', schemas.account, true));
    }
    let groups = schemas.groups;
    const schedules = detail.schedules?.status === 'loaded' ? detail.schedules.value : [];
    if (groups.length === 0 && detail.schemas?.status === 'error') {
      const hasEntitlements = tasks.entitlement.length > 0 || schedules.some((s) => s.type === SCHEDULE_TYPE_BY_KIND.entitlement);
      groups = hasEntitlements ? [''] : [];
    }
    groups.forEach((name, index) => rows.push(configurableRow('entitlement', name, index === 0)));

    const datasetRow = (
      fields: Partial<MonitorRow> & Pick<MonitorRow, 'key' | 'label'>,
      runs: TaskStatus[],
      enabled: boolean,
    ): MonitorRow => {
      const observed = runs.length > 0 ? inferObserved(runs, display, { now }) : undefined;
      return {
        ...base,
        kind: 'dataset',
        mode: enabled ? 'auto' : 'disabled',
        scheduleState: 'loaded',
        observed,
        runState: runStateOf(history, runs[0]),
        lastRun: runs[0],
        typical: typicalDuration(runs, now),
        hours: enabled && observed ? observed.hours : [],
        daily: true,
        inChart: enabled,
        ...fields,
      };
    };

    const datasets = detail.datasets;
    if (datasets?.status === 'pending' || datasets === undefined) {
      continue;
    }
    const unmatched = new Map<string, TaskStatus[]>();
    const claimed = new Set<TaskStatus>();
    if (datasets.status === 'loaded') {
      for (const dataset of datasets.value) {
        const key = datasetKey(source.id, dataset.id);
        const runs = tasks.dataset.filter((task) => started.get(task.id) === key || datasetMatches(dataset, datasetToken(task)));
        runs.forEach((task) => claimed.add(task));
        rows.push(
          datasetRow(
            {
              key,
              label: dataset.name || dataset.id,
              detail: dataset.id,
              resources: (dataset.resources ?? []).map((r) => r.name || r.id || '').filter(Boolean),
              dataset,
            },
            runs,
            dataset.aggregationEnabled === true,
          ),
        );
      }
    } else if (datasets.message !== NOT_PERMITTED) {
      rows.push({
        ...base,
        key: `${source.id}:dataset:unavailable`,
        kind: 'dataset',
        label: '',
        datasetsUnavailable: true,
        scheduleState: 'error',
        scheduleError: datasets.message,
        runState: 'unknown',
        hours: [],
        daily: false,
        inChart: false,
      });
    }
    for (const task of tasks.dataset) {
      if (!claimed.has(task)) {
        const token = datasetToken(task) ?? resourceTypeOf(task);
        unmatched.set(token, [...(unmatched.get(token) ?? []), task]);
      }
    }
    for (const [token, runs] of unmatched) {
      rows.push(datasetRow({ key: `${source.id}:dataset:seen:${token}`, label: token, unmatched: true }, runs, true));
    }
  }

  return rows.sort(
    (a, b) =>
      a.sourceName.localeCompare(b.sourceName) ||
      a.sourceId.localeCompare(b.sourceId) ||
      (KIND_ORDER.get(a.kind) ?? 0) - (KIND_ORDER.get(b.kind) ?? 0) ||
      Number(!!a.unmatched) - Number(!!b.unmatched) ||
      a.label.localeCompare(b.label),
  );
}

export interface HourBucket {
  readonly hour: number;
  readonly configured: number;
  readonly observed: number;
}

/** Jobs active in each of the 24 hours: scheduled rows and auto (observed) datasets counted separately. */
export function buildHourBuckets(rows: readonly MonitorRow[], options: { dailyOnly?: boolean } = {}): HourBucket[] {
  const configured = new Array<number>(24).fill(0);
  const observed = new Array<number>(24).fill(0);
  for (const row of rows) {
    if (!row.inChart || (options.dailyOnly && !row.daily)) {
      continue;
    }
    const target = row.mode === 'auto' ? observed : row.mode === 'scheduled' ? configured : null;
    for (const hour of row.hours) {
      if (target) {
        target[hour]++;
      }
    }
  }
  return configured.map((count, hour) => ({ hour, configured: count, observed: observed[hour] }));
}
