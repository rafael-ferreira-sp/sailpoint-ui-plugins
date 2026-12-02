import { Injectable, inject, signal } from '@angular/core';

import { AggregationApiService } from '../../api/aggregation-api.service';
import type { ManagedCluster, ScheduleType, Source, SourceSchedule, TaskStatus } from '../../api/models';
import { mapWithConcurrency } from '../../core/concurrency';
import { PermissionsService } from '../../core/permissions.service';
import { TtlCache } from '../../core/ttl-cache';
import { latestRunsBySource } from '../fleet/fleet.component';
import { errorMessage } from '../../shared/trigger-aggregation-dialog.component';
import { parseGmtOffset } from '../../shared/time-zone';
import { classifyTask } from '../../shared/task-kind';
import { isObserved, type ConfigurableKind } from './aggregation-types';
import { OBSERVED_WINDOW_DAYS } from './observed';
import { isScheduleEligible, type LastRuns, type SchedulesState } from './schedule-rows';

/** Requests in flight at once. The gateway allows 100 per 10 s per client. */
export const LOAD_CONCURRENCY = 4;
export const CACHE_TTL_MS = 5 * 60_000;
const RUN_CHUNK = 20;
/** Pages of 250 tasks read by the scan that finds every run; `created` cannot be filtered, so this bounds it. */
const SCAN_PAGES = 8;

/** A part of the picture that could not be loaded; the page degrades instead of failing. */
export type ScheduleWarning = 'orgTimeZone' | 'managedClusters' | 'history' | 'schedules';

export interface LoadProgress {
  readonly done: number;
  readonly total: number;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/**
 * Loads and holds everything the Scheduled aggregations tab shows: the sources,
 * their schedules and last runs, observed dataset and discovery runs, and the
 * time zone inputs. Runs come from one scan of recent task status (no `type`
 * filter) classified by parent name; sources the scan has no run for get a
 * `sourceId`-filtered lookup. Requests share a small worker pool, results are
 * cached for a few minutes and a forced load bypasses the cache.
 */
@Injectable({ providedIn: 'root' })
export class SchedulesDataService {
  private readonly api = inject(AggregationApiService);
  private readonly permissions = inject(PermissionsService);
  private readonly cache = new TtlCache(CACHE_TTL_MS);
  private loadSeq = 0;

  readonly sources = signal<readonly Source[]>([]);
  readonly schedules = signal<ReadonlyMap<string, SchedulesState>>(new Map());
  readonly lastRuns = signal<ReadonlyMap<string, LastRuns>>(new Map());
  readonly observedTasks = signal<readonly TaskStatus[]>([]);
  readonly orgTimeZone = signal<string | null>(null);
  readonly clusterOffsets = signal<ReadonlyMap<string, number>>(new Map());
  readonly warnings = signal<ReadonlySet<ScheduleWarning>>(new Set());
  readonly loading = signal(false);
  readonly progress = signal<LoadProgress>({ done: 0, total: 0 });
  readonly error = signal<string | null>(null);
  /** When the data on screen was assembled, for stable "now" in computations. */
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
      const sources = await this.cache.getOrLoad('sources', () => this.api.listAllSources());
      if (stale()) {
        return;
      }
      this.sources.set(sources);
      this.schedules.set(new Map());
      this.lastRuns.set(new Map());
      this.observedTasks.set([]);
      this.loadedAt.set(Date.now());

      const eligible = sources.filter(isScheduleEligible);
      const canReadHistory = this.permissions.can('listTaskStatus');
      if (!canReadHistory) {
        this.warn('history');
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
        ...eligible.map((source) => () => this.loadSchedules(source.id, stale)),
      ];
      this.progress.set({ done: 0, total: jobs.length });
      const run = (list: (() => Promise<void>)[], doneBefore: number, total: number) =>
        mapWithConcurrency(list, LOAD_CONCURRENCY, (job) => job(), {
          isCancelled: stale,
          onSettled: (done) => {
            if (!stale()) {
              this.progress.set({ done: doneBefore + done, total });
            }
          },
        });
      await run(jobs, 0, jobs.length);

      // The scan only reaches back so far. Sources it found no run for are looked up by `sourceId`.
      const fallback = canReadHistory && scanned && !stale() ? this.fallbackJobs(eligible, stale) : [];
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
    const current = this.schedules().get(sourceId);
    const existing = current?.status === 'loaded' ? current.schedules : [];
    const next: SourceSchedule[] = existing.some((s) => s.type === type)
      ? existing.map((s) => (s.type === type ? { ...s, cronExpression } : s))
      : [...existing, { type, cronExpression }];
    this.cache.set(`schedules:${sourceId}`, next);
    this.schedules.update((map) => new Map(map).set(sourceId, { status: 'loaded', schedules: next }));
  }

  private warn(warning: ScheduleWarning): void {
    this.warnings.update((set) => new Set(set).add(warning));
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

  /**
   * One scan of recent task status, newest first, with no `type` filter, classified by parent name.
   * Feeds the observed (dataset, discovery) runs and the last account and entitlement run of each
   * source. Returns false when the scan failed.
   */
  private async loadScan(stale: () => boolean): Promise<boolean> {
    try {
      const sinceMs = Date.now() - OBSERVED_WINDOW_DAYS * 86_400_000;
      const scan = await this.cache.getOrLoad('scan', async () => {
        const tasks = await this.api.listRecentTasks({ sinceMs, maxPages: SCAN_PAGES });
        const observed: TaskStatus[] = [];
        const configurable: TaskStatus[] = [];
        for (const task of tasks) {
          const kind = classifyTask(task);
          if (kind) {
            (isObserved(kind) ? observed : configurable).push(task);
          }
        }
        return { observed, configurable };
      });
      if (!stale()) {
        this.observedTasks.set(scan.observed);
        this.mergeLastRuns(scan.configurable, false);
      }
      return true;
    } catch (err) {
      this.permissions.recordDenied(err);
      if (!stale()) {
        this.warn('history');
      }
      return false;
    }
  }

  /** Account and entitlement runs found for each source, newest first, kept per kind. */
  private mergeLastRuns(tasks: readonly TaskStatus[], onlyMissing: boolean): void {
    const sources = this.sources();
    const kinds = ['account', 'entitlement'] as const satisfies readonly ConfigurableKind[];
    const found = kinds.map((kind) =>
      latestRunsBySource(
        sources,
        tasks.filter((task) => classifyTask(task) === kind),
      ),
    );
    this.lastRuns.update((map) => {
      const next = new Map(map);
      for (const source of sources) {
        let runs: LastRuns = next.get(source.id) ?? {};
        kinds.forEach((kind, index) => {
          const run = found[index].get(source.id);
          if (run && !(onlyMissing && runs[kind])) {
            runs = { ...runs, [kind]: run };
          }
        });
        if (runs !== next.get(source.id) && (runs.account || runs.entitlement)) {
          next.set(source.id, runs);
        }
      }
      return next;
    });
  }

  /** Lookups for sources the scan has no account run for, or no entitlement run despite an entitlement schedule. */
  private fallbackJobs(eligible: readonly Source[], stale: () => boolean): (() => Promise<void>)[] {
    const missing = eligible.filter((source) => {
      const runs = this.lastRuns().get(source.id);
      const state = this.schedules().get(source.id);
      const hasGroupSchedule = state?.status === 'loaded' && state.schedules.some((s) => s.type === 'GROUP_AGGREGATION');
      return !runs?.account || (hasGroupSchedule && !runs.entitlement);
    });
    return chunk(missing, RUN_CHUNK).map((sources) => async () => {
      const ids = sources.map((source) => source.id);
      try {
        const tasks = await this.cache.getOrLoad(`recent:${ids.join(',')}`, () =>
          this.api.listRecentTasks({ sourceIds: ids, maxPages: 1 }),
        );
        if (!stale()) {
          this.mergeLastRuns(tasks, true);
        }
      } catch (err) {
        this.permissions.recordDenied(err);
        if (!stale()) {
          this.warn('history');
        }
      }
    });
  }

  private async loadSchedules(sourceId: string, stale: () => boolean): Promise<void> {
    let state: SchedulesState;
    try {
      const schedules = await this.cache.getOrLoad(`schedules:${sourceId}`, () => this.api.listSourceSchedules(sourceId));
      state = { status: 'loaded', schedules };
    } catch (err) {
      this.permissions.recordDenied(err);
      state = { status: 'error', message: errorMessage(err) };
      if (!stale()) {
        this.warn('schedules');
      }
    }
    if (!stale()) {
      this.schedules.update((map) => new Map(map).set(sourceId, state));
    }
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
