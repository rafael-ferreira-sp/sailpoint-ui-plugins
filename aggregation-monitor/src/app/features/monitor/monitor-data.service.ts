import { Injectable, inject, signal } from '@angular/core';

import { AggregationApiService } from '../../api/aggregation-api.service';
import type { EndpointKey } from '../../api/endpoints';
import type { ManagedCluster, ScheduleType, Source, SourceSchedule, TaskStatus } from '../../api/models';
import { mapWithConcurrency } from '../../core/concurrency';
import { PermissionsService } from '../../core/permissions.service';
import { TtlCache } from '../../core/ttl-cache';
import { classifyTask } from '../../shared/task-kind';
import { parseGmtOffset } from '../../shared/time-zone';
import { errorMessage } from '../../shared/trigger-aggregation-dialog.component';
import { OBSERVED_WINDOW_DAYS } from './observed';
import {
  NOT_PERMITTED,
  aggregatableSchemas,
  isMonitored,
  latestRunsBySource,
  type HistoryState,
  type Loadable,
  type SourceDetail,
} from './monitor-rows';

/** Requests in flight at once. `IscHttpClient` also caps starts at 80 per 10 s. */
export const LOAD_CONCURRENCY = 4;
export const CACHE_TTL_MS = 5 * 60_000;
const RUN_CHUNK = 20;
/** Pages of 250 tasks read by the scan that finds every run; `created` cannot be filtered, so this bounds it. */
const SCAN_PAGES = 8;

/** A part of the picture that could not be loaded; the page degrades instead of failing. */
export type MonitorWarning = 'orgTimeZone' | 'managedClusters' | 'history' | 'schedules' | 'schemas' | 'datasets';

export const MONITOR_WARNINGS: readonly MonitorWarning[] = [
  'orgTimeZone',
  'managedClusters',
  'history',
  'schedules',
  'schemas',
  'datasets',
];

export interface LoadProgress {
  readonly done: number;
  readonly total: number;
}

type DetailPart = keyof SourceDetail;

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/**
 * Loads what the monitor shows, progressively: the source list first (rows appear at once),
 * then per source, in name order, its schedules, schemas and datasets, next to one scan of
 * recent task status (no `type` filter) classified by parent name. Sources and datasets the
 * scan has no run for get a `sourceId`-filtered lookup. Requests share a small worker pool,
 * results are cached for a few minutes, and a forced load bypasses the cache. The dataset
 * endpoints are experimental: their failures only mark that source's datasets unavailable.
 */
@Injectable({ providedIn: 'root' })
export class MonitorDataService {
  private readonly api = inject(AggregationApiService);
  private readonly permissions = inject(PermissionsService);
  private readonly cache = new TtlCache(CACHE_TTL_MS);
  /** Sources whose dataset list came back empty. Kept across refreshes for the session. */
  private readonly withoutDatasets = new Set<string>();
  private loadSeq = 0;

  readonly sources = signal<readonly Source[]>([]);
  readonly details = signal<ReadonlyMap<string, SourceDetail>>(new Map());
  /** Account, entitlement and dataset tasks, newest first, without duplicates. */
  readonly tasks = signal<readonly TaskStatus[]>([]);
  readonly history = signal<HistoryState>('pending');
  /** Task ids of dataset runs started from the plugin, by dataset row key. */
  readonly startedDatasetRuns = signal<ReadonlyMap<string, string>>(new Map());
  readonly orgTimeZone = signal<string | null>(null);
  readonly clusterOffsets = signal<ReadonlyMap<string, number>>(new Map());
  readonly warnings = signal<ReadonlySet<MonitorWarning>>(new Set());
  readonly loading = signal(false);
  readonly progress = signal<LoadProgress>({ done: 0, total: 0 });
  readonly error = signal<string | null>(null);
  /** When the data on screen was assembled, for a stable "now" in computations. */
  readonly loadedAt = signal(Date.now());

  async load(force = false): Promise<void> {
    if (force) {
      this.cache.clear();
    }
    const seq = ++this.loadSeq;
    const stale = () => seq !== this.loadSeq;
    this.loading.set(true);
    this.error.set(null);
    this.warnings.set(new Set());
    this.progress.set({ done: 0, total: 0 });
    try {
      const forSubadmin = this.permissions.isSourceSubadminOnly();
      const sources = await this.cache.getOrLoad(`sources:${forSubadmin}`, () => this.api.listAllSources({ forSubadmin }));
      if (stale()) {
        return;
      }
      const monitored = sources.filter(isMonitored);
      this.sources.set(sources);
      this.details.set(new Map());
      this.tasks.set([]);
      this.loadedAt.set(Date.now());

      const canReadHistory = this.permissions.can('listTaskStatus');
      this.history.set(canReadHistory ? 'pending' : 'unavailable');
      if (!canReadHistory) {
        this.warn('history');
      }
      const canDatasets = this.permissions.can('listSourceDatasets');
      if (!canDatasets) {
        this.warn('datasets');
      }
      let scanned = false;
      const jobs: (() => Promise<void>)[] = [
        () => this.loadOrgTimeZone(stale),
        () => this.loadManagedClusters(stale),
        ...(canReadHistory
          ? [
              async () => {
                scanned = await this.loadScan(stale);
              },
            ]
          : []),
        ...monitored.flatMap((source) => this.detailJobs(source.id, canDatasets, stale)),
      ];
      const run = (list: (() => Promise<void>)[], doneBefore: number, total: number) =>
        mapWithConcurrency(list, LOAD_CONCURRENCY, (job) => job(), {
          isCancelled: stale,
          onSettled: (done) => {
            if (!stale()) {
              this.progress.set({ done: doneBefore + done, total });
            }
          },
        });
      this.progress.set({ done: 0, total: jobs.length });
      await run(jobs, 0, jobs.length);

      // The scan only reaches back so far. Sources it found a run missing for are looked up by `sourceId`.
      const fallback = canReadHistory && scanned && !stale() ? this.fallbackJobs(monitored, stale) : [];
      if (fallback.length > 0) {
        const total = jobs.length + fallback.length;
        this.progress.set({ done: jobs.length, total });
        await run(fallback, jobs.length, total);
      }
      if (!stale()) {
        this.loadedAt.set(Date.now());
      }
    } catch (err) {
      if (!stale()) {
        this.permissions.recordDenied(err);
        this.error.set(errorMessage(err));
      }
    } finally {
      if (!stale()) {
        this.loading.set(false);
      }
    }
  }

  /** Reflects a saved schedule in the table and the cache without reloading the source. */
  applySchedule(sourceId: string, type: ScheduleType, cronExpression: string): void {
    const current = this.details().get(sourceId)?.schedules;
    const existing = current?.status === 'loaded' ? current.value : [];
    const next: SourceSchedule[] = existing.some((s) => s.type === type)
      ? existing.map((s) => (s.type === type ? { ...s, cronExpression } : s))
      : [...existing, { type, cronExpression }];
    this.cache.set(`schedules:${sourceId}`, next);
    this.setDetail(sourceId, 'schedules', { status: 'loaded', value: next });
  }

  /** Remembers a dataset run started from the plugin, so its task matches the row even if its name does not. */
  recordDatasetRun(rowKey: string, taskId: string): void {
    if (taskId) {
      this.startedDatasetRuns.update((map) => new Map(map).set(rowKey, taskId));
    }
  }

  private warn(warning: MonitorWarning): void {
    this.warnings.update((set) => new Set(set).add(warning));
  }

  private setDetail<P extends DetailPart>(sourceId: string, part: P, value: SourceDetail[P]): void {
    this.details.update((map) => new Map(map).set(sourceId, { ...map.get(sourceId), [part]: value }));
  }

  private detailJobs(sourceId: string, canDatasets: boolean, stale: () => boolean): (() => Promise<void>)[] {
    const jobs: (() => Promise<void>)[] = [];
    const part = <T>(name: DetailPart, endpoint: EndpointKey, load: () => Promise<T>, warning: MonitorWarning) => {
      if (!this.permissions.can(endpoint)) {
        this.setDetail(sourceId, name, { status: 'error', message: NOT_PERMITTED });
        return;
      }
      jobs.push(async () => {
        let state: Loadable<T>;
        try {
          state = { status: 'loaded', value: await this.cache.getOrLoad(`${name}:${sourceId}`, load) };
        } catch (err) {
          // Dataset failures stay scoped to the source: no session-wide denial.
          if (name !== 'datasets') {
            this.permissions.recordDenied(err);
          }
          state = { status: 'error', message: errorMessage(err) };
          if (!stale()) {
            this.warn(warning);
          }
        }
        if (!stale()) {
          this.setDetail(sourceId, name, state as SourceDetail[typeof name]);
        }
      });
    };
    part('schedules', 'listSourceSchedules', () => this.api.listSourceSchedules(sourceId), 'schedules');
    part('schemas', 'listSourceSchemas', () => this.api.listSourceSchemas(sourceId), 'schemas');
    if (!canDatasets) {
      this.setDetail(sourceId, 'datasets', { status: 'error', message: NOT_PERMITTED });
    } else if (this.withoutDatasets.has(sourceId)) {
      this.setDetail(sourceId, 'datasets', { status: 'loaded', value: [] });
    } else {
      part(
        'datasets',
        'listSourceDatasets',
        async () => {
          const datasets = await this.api.listSourceDatasets(sourceId);
          if (datasets.length === 0) {
            this.withoutDatasets.add(sourceId);
          }
          return datasets;
        },
        'datasets',
      );
    }
    return jobs;
  }

  private async loadOrgTimeZone(stale: () => boolean): Promise<void> {
    if (!this.permissions.can('getOrgConfig')) {
      this.orgTimeZone.set(null);
      this.warn('orgTimeZone');
      return;
    }
    try {
      const config = await this.cache.getOrLoad('orgConfig', () => this.api.getOrgConfig());
      if (!stale()) {
        this.orgTimeZone.set(config.timeZone ?? null);
        if (!config.timeZone) {
          this.warn('orgTimeZone');
        }
      }
    } catch (err) {
      this.permissions.recordDenied(err);
      if (!stale()) {
        this.orgTimeZone.set(null);
        this.warn('orgTimeZone');
      }
    }
  }

  private async loadManagedClusters(stale: () => boolean): Promise<void> {
    if (!this.permissions.can('listManagedClusters')) {
      this.clusterOffsets.set(new Map());
      this.warn('managedClusters');
      return;
    }
    try {
      const clusters = await this.cache.getOrLoad('managedClusters', () => this.api.listManagedClusters());
      if (!stale()) {
        this.clusterOffsets.set(clusterOffsetsOf(clusters));
      }
    } catch (err) {
      this.permissions.recordDenied(err);
      if (!stale()) {
        this.clusterOffsets.set(new Map());
        this.warn('managedClusters');
      }
    }
  }

  /** One scan of recent task status, newest first, with no `type` filter. Returns false when it failed. */
  private async loadScan(stale: () => boolean): Promise<boolean> {
    try {
      const sinceMs = Date.now() - OBSERVED_WINDOW_DAYS * 86_400_000;
      const tasks = await this.cache.getOrLoad('scan', () => this.api.listRecentTasks({ sinceMs, maxPages: SCAN_PAGES }));
      if (!stale()) {
        this.mergeTasks(tasks);
        this.history.set('loaded');
      }
      return true;
    } catch (err) {
      this.permissions.recordDenied(err);
      if (!stale()) {
        this.history.set('unavailable');
        this.warn('history');
      }
      return false;
    }
  }

  private mergeTasks(tasks: readonly TaskStatus[]): void {
    const relevant = tasks.filter((task) => {
      const kind = classifyTask(task);
      return kind === 'account' || kind === 'entitlement' || kind === 'dataset';
    });
    this.tasks.update((current) => {
      const seen = new Set(current.map((t) => t.id));
      return [...current, ...relevant.filter((t) => !seen.has(t.id))];
    });
  }

  /**
   * Lookups for sources the scan has no account run for, no entitlement run despite group
   * schemas or a group schedule, or datasets without a run.
   */
  private fallbackJobs(monitored: readonly Source[], stale: () => boolean): (() => Promise<void>)[] {
    const tasks = this.tasks();
    const latest = (kind: 'account' | 'entitlement' | 'dataset') =>
      latestRunsBySource(
        monitored,
        tasks.filter((t) => classifyTask(t) === kind),
      );
    const accounts = latest('account');
    const entitlements = latest('entitlement');
    const datasets = latest('dataset');
    const missing = monitored.filter((source) => {
      const detail = this.details().get(source.id) ?? {};
      const schemas = aggregatableSchemas(source, detail.schemas);
      const groupSchedule = detail.schedules?.status === 'loaded' && detail.schedules.value.some((s) => s.type === 'GROUP_AGGREGATION');
      const hasDatasets = detail.datasets?.status === 'loaded' && detail.datasets.value.length > 0;
      return (
        (!!schemas.account && !accounts.has(source.id)) ||
        ((schemas.groups.length > 0 || groupSchedule) && !entitlements.has(source.id)) ||
        (hasDatasets && !datasets.has(source.id))
      );
    });
    return chunk(missing, RUN_CHUNK).map((sources) => async () => {
      const ids = sources.map((source) => source.id);
      try {
        const found = await this.cache.getOrLoad(`recent:${ids.join(',')}`, () =>
          this.api.listRecentTasks({ sourceIds: ids, maxPages: 1 }),
        );
        if (!stale()) {
          this.mergeTasks(found);
        }
      } catch (err) {
        this.permissions.recordDenied(err);
        if (!stale()) {
          this.warn('history');
        }
      }
    });
  }
}

export function clusterOffsetsOf(clusters: readonly ManagedCluster[]): Map<string, number> {
  const offsets = new Map<string, number>();
  for (const cluster of clusters) {
    const minutes = parseGmtOffset(cluster.configuration?.['gmtOffset']);
    if (cluster.id && minutes !== undefined) {
      offsets.set(cluster.id, minutes);
    }
  }
  return offsets;
}
