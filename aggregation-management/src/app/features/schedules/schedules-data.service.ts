import { Injectable, inject, signal } from '@angular/core';

import { AggregationApiService } from '../../api/aggregation-api.service';
import type { ManagedCluster, ScheduleType, Source, SourceSchedule, TaskStatus } from '../../api/models';
import { mapWithConcurrency } from '../../core/concurrency';
import { PermissionsService } from '../../core/permissions.service';
import { TtlCache } from '../../core/ttl-cache';
import { latestRunsBySource } from '../fleet/fleet.component';
import { errorMessage } from '../../shared/trigger-aggregation-dialog.component';
import { parseGmtOffset } from '../../shared/time-zone';
import { ALL_OBSERVED_TASK_TYPES, SCHEDULE_TYPE_BY_KIND, classifyTask, type ConfigurableKind } from './aggregation-types';
import { OBSERVED_WINDOW_DAYS } from './observed';
import { isScheduleEligible, type LastRuns, type SchedulesState } from './schedule-rows';

/** Requests in flight at once. The gateway allows 100 per 10 s per client. */
export const LOAD_CONCURRENCY = 4;
export const CACHE_TTL_MS = 5 * 60_000;
const RUN_CHUNK = 20;
/** Pages of 250 tasks: by documented type, and the unfiltered scan that finds runs of unknown type. */
const TYPED_PAGES = 4;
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
 * time zone inputs. Requests share a small worker pool, results are cached for
 * a few minutes and a forced load bypasses the cache.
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
      const jobs: (() => Promise<void>)[] = [
        () => this.loadOrgTimeZone(stale),
        () => this.loadManagedClusters(stale),
        ...(canReadHistory ? [() => this.loadObserved(stale)] : []),
        ...eligible.map((source) => () => this.loadSchedules(source.id, stale)),
        ...(canReadHistory ? this.runJobs(eligible, stale) : []),
      ];
      this.progress.set({ done: 0, total: jobs.length });
      await mapWithConcurrency(jobs, LOAD_CONCURRENCY, (job) => job(), {
        isCancelled: stale,
        onSettled: (done, total) => {
          if (!stale()) {
            this.progress.set({ done, total });
          }
        },
      });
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

  private async loadObserved(stale: () => boolean): Promise<void> {
    try {
      const sinceMs = Date.now() - OBSERVED_WINDOW_DAYS * 86_400_000;
      const tasks = await this.cache.getOrLoad('observed', () => this.fetchObservedTasks(sinceMs));
      if (!stale()) {
        this.observedTasks.set(tasks);
      }
    } catch (err) {
      this.permissions.recordDenied(err);
      if (!stale()) {
        this.warn('history');
      }
    }
  }

  /**
   * Dataset/resource and discovery runs, newest first. Runs of the documented types are fetched by
   * `type`; every other run is found by scanning recent tasks of any type and classifying them by
   * name, because the `type` of a resource run is not known. Either source may fail on its own.
   */
  private async fetchObservedTasks(sinceMs: number): Promise<TaskStatus[]> {
    const byId = new Map<string, TaskStatus>();
    let failure: unknown;
    let succeeded = false;
    // One after the other, so the load never exceeds its concurrency bound.
    for (const fetchTasks of [
      () => this.api.listTasksByTypes(ALL_OBSERVED_TASK_TYPES, { sinceMs, maxPages: TYPED_PAGES }),
      () => this.api.listRecentTasks({ sinceMs, maxPages: SCAN_PAGES }),
    ]) {
      try {
        (await fetchTasks()).filter((task) => classifyTask(task) !== null).forEach((task) => byId.set(task.id, task));
        succeeded = true;
      } catch (err) {
        failure ??= err;
      }
    }
    if (!succeeded) {
      throw failure;
    }
    return [...byId.values()].sort((a, b) => (b.created ?? '').localeCompare(a.created ?? ''));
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

  private runJobs(eligible: readonly Source[], stale: () => boolean): (() => Promise<void>)[] {
    const kinds = Object.keys(SCHEDULE_TYPE_BY_KIND) as ConfigurableKind[];
    return chunk(eligible, RUN_CHUNK).flatMap((sources) =>
      kinds.map((kind) => async () => {
        const ids = sources.map((s) => s.id);
        try {
          const tasks = await this.cache.getOrLoad(`runs:${kind}:${ids.join(',')}`, () => this.api.listRecentAggregations(kind, ids));
          if (stale()) {
            return;
          }
          const latest = latestRunsBySource(sources, tasks);
          this.lastRuns.update((map) => {
            const next = new Map(map);
            for (const source of sources) {
              const run = latest.get(source.id);
              if (run) {
                next.set(source.id, { ...next.get(source.id), [kind]: run });
              }
            }
            return next;
          });
        } catch (err) {
          this.permissions.recordDenied(err);
          if (!stale()) {
            this.warn('history');
          }
        }
      }),
    );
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
