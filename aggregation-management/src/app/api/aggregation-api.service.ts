import { Injectable, inject } from '@angular/core';

import { and, co, eq, inList, isNull, ne } from './filters';
import { classifyTask, createdMs, newestFirst } from '../shared/task-kind';
import { IscApiError } from './isc-api-error';
import { IscApiService } from './isc-api.service';
import {
  type AccountAggregationStatus,
  type AggregationKind,
  type LoadAccountsResult,
  type LoadEntitlementsResult,
  type ManagedCluster,
  type OrgConfig,
  type Page,
  type ScheduleType,
  type Source,
  type SourceSchedule,
  type TaskStatus,
} from './models';

export interface SourceQuery {
  readonly offset: number;
  readonly limit: number;
  readonly nameContains?: string;
  /** e.g. `name` or `-modified`. */
  readonly sort?: string;
  readonly health?: 'healthy' | 'unhealthy';
}

export interface StartAggregationOptions {
  /** CSV for delimited-file sources. */
  readonly file?: File;
  /** Reprocess every account, not only changed ones. Account aggregation only. */
  readonly disableOptimization?: boolean;
}

/** The started task, normalized across the two trigger response shapes. */
export interface StartedAggregation {
  readonly taskId: string;
  readonly kind: AggregationKind;
}

const MAX_PAGE = 250;
/** Upper bound for the full task-status listing: 40 pages of 250. */
export const MAX_LISTED_TASKS = 10_000;
/** Upper bound for fleet-wide listings: 20 pages of 250. */
const MAX_LISTED_SOURCES = 5000;
const HEALTHY = 'SOURCE_STATE_HEALTHY';

/** Feature-facing calls for aggregations. All requests go through `IscApiService`. */
@Injectable({ providedIn: 'root' })
export class AggregationApiService {
  private readonly api = inject(IscApiService);

  async listSources(query: SourceQuery): Promise<Page<Source>> {
    const response = await this.api.request<Source[], 'listSources'>('listSources', {
      query: {
        offset: query.offset,
        limit: Math.min(query.limit, MAX_PAGE),
        count: true,
        sorters: query.sort,
        filters: and(
          query.nameContains?.trim() ? co('name', query.nameContains.trim()) : undefined,
          query.health === 'healthy' ? eq('status', HEALTHY) : undefined,
          query.health === 'unhealthy' ? ne('status', HEALTHY) : undefined,
        ),
      },
    });
    return { items: response.data ?? [], total: response.totalCount };
  }

  /** Every source, paged at the API maximum. Stops at `MAX_LISTED_SOURCES`. */
  async listAllSources(): Promise<Source[]> {
    const all: Source[] = [];
    for (let offset = 0; offset < MAX_LISTED_SOURCES; offset += MAX_PAGE) {
      const page = await this.listSources({ offset, limit: MAX_PAGE, sort: 'name' });
      all.push(...page.items);
      if (page.items.length < MAX_PAGE || (page.total !== undefined && all.length >= page.total)) {
        break;
      }
    }
    return all;
  }

  async getSource(id: string): Promise<Source> {
    return (await this.api.request<Source, 'getSource'>('getSource', { params: { id } })).data;
  }

  /**
   * Every task from `GET /task-status/v1`, paged at the API maximum with `limit`, `offset` and
   * `count=true` (for `X-Total-Count`). No filter, `type` or sort is sent. Stops once the total is
   * reached, or at `maxTasks` (`truncated` says tasks were left behind).
   */
  async listAllTaskStatus(maxTasks = MAX_LISTED_TASKS): Promise<{ items: TaskStatus[]; total?: number; truncated: boolean }> {
    const items: TaskStatus[] = [];
    let total: number | undefined;
    for (let offset = 0; offset < maxTasks; offset += MAX_PAGE) {
      const response = await this.api.request<TaskStatus[], 'listTaskStatus'>('listTaskStatus', {
        query: { limit: MAX_PAGE, offset, count: true },
      });
      const page = response.data ?? [];
      items.push(...page);
      total = response.totalCount ?? total;
      if (page.length < MAX_PAGE || (total !== undefined && items.length >= total)) {
        return { items, total, truncated: false };
      }
    }
    return { items, total, truncated: true };
  }

  /**
   * Most recent aggregation tasks of one kind for the given sources, newest first. Task status is
   * never filtered by `type`: the sources' recent tasks are read and classified by parent name.
   */
  async listRecentAggregations(kind: AggregationKind, sourceIds: readonly string[], limit = MAX_PAGE): Promise<TaskStatus[]> {
    if (sourceIds.length === 0) {
      return [];
    }
    const tasks = await this.listRecentTasks({ sourceIds, maxPages: 1 });
    return tasks.filter((task) => classifyTask(task) === kind).slice(0, limit);
  }

  /** In-progress aggregation tasks of one kind, tenant-wide or for one source. */
  async listRunningAggregations(kind: AggregationKind, sourceId?: string): Promise<TaskStatus[]> {
    const response = await this.api.request<TaskStatus[], 'listTaskStatus'>('listTaskStatus', {
      query: {
        limit: MAX_PAGE,
        sorters: '-created',
        filters: and(isNull('completionStatus'), sourceId ? eq('sourceId', sourceId) : undefined),
      },
    });
    return newestFirst((response.data ?? []).filter((task) => classifyTask(task) === kind));
  }

  /**
   * Tasks of any kind, sorted client-side by `created`, newest first, up to `maxPages` pages of 250,
   * stopping once a whole page is older than `sinceMs` (`created` cannot be filtered). Only paging and `sorters=-created` are sent,
   * plus a `sourceId` filter when `sourceIds` is given. There is no `type` filter: callers classify
   * the tasks themselves.
   */
  async listRecentTasks(options: { maxPages?: number; sinceMs?: number; sourceIds?: readonly string[] } = {}): Promise<TaskStatus[]> {
    const { sourceIds } = options;
    if (sourceIds && sourceIds.length === 0) {
      return [];
    }
    const filters = sourceIds ? (sourceIds.length === 1 ? eq('sourceId', sourceIds[0]) : inList('sourceId', sourceIds)) : undefined;
    const maxPages = options.maxPages ?? 4;
    const tasks: TaskStatus[] = [];
    for (let page = 0; page < maxPages; page++) {
      const response = await this.api.request<TaskStatus[], 'listTaskStatus'>('listTaskStatus', {
        query: { limit: MAX_PAGE, offset: page * MAX_PAGE, sorters: '-created', filters },
      });
      const items = response.data ?? [];
      tasks.push(...items);
      // The list is not reliably in `created` order, so a page is past the window only when all of it is.
      const newest = Math.max(...items.map(createdMs).filter(Number.isFinite));
      if (items.length < MAX_PAGE || (options.sinceMs !== undefined && Number.isFinite(newest) && newest < options.sinceMs)) {
        break;
      }
    }
    return newestFirst(tasks);
  }

  async getTaskStatus(id: string): Promise<TaskStatus> {
    return (await this.api.request<TaskStatus, 'getTaskStatus'>('getTaskStatus', { params: { id } })).data;
  }

  async getAccountAggregationStatus(id: string): Promise<AccountAggregationStatus> {
    return (
      await this.api.request<AccountAggregationStatus, 'getAccountAggregationStatus'>('getAccountAggregationStatus', { params: { id } })
    ).data;
  }

  /** Configured account and entitlement schedules of a source. A source with none answers `[]` or 404. */
  async listSourceSchedules(sourceId: string): Promise<SourceSchedule[]> {
    try {
      const response = await this.api.request<SourceSchedule[], 'listSourceSchedules'>('listSourceSchedules', { params: { sourceId } });
      return Array.isArray(response.data) ? response.data : [];
    } catch (err) {
      if (err instanceof IscApiError && err.status === 404) {
        return [];
      }
      throw err;
    }
  }

  /** Creates the schedule of a type that has none yet. Use `updateSourceSchedule` when one exists. */
  async createSourceSchedule(sourceId: string, type: ScheduleType, cronExpression: string): Promise<void> {
    await this.api.request<unknown, 'createSourceSchedule'>('createSourceSchedule', {
      params: { sourceId },
      body: { type, cronExpression },
    });
  }

  async updateSourceSchedule(sourceId: string, type: ScheduleType, cronExpression: string): Promise<void> {
    await this.api.request<unknown, 'updateSourceSchedule'>('updateSourceSchedule', {
      params: { sourceId, scheduleType: type },
      body: [{ op: 'replace', path: '/cronExpression', value: cronExpression }],
    });
  }

  async getOrgConfig(): Promise<OrgConfig> {
    return (await this.api.request<OrgConfig, 'getOrgConfig'>('getOrgConfig', {})).data ?? {};
  }

  async listManagedClusters(): Promise<ManagedCluster[]> {
    const response = await this.api.request<ManagedCluster[], 'listManagedClusters'>('listManagedClusters', { query: { limit: MAX_PAGE } });
    return Array.isArray(response.data) ? response.data : [];
  }

  async startAccountAggregation(sourceId: string, options: StartAggregationOptions = {}): Promise<StartedAggregation> {
    const response = await this.api.request<LoadAccountsResult, 'startAccountAggregation'>('startAccountAggregation', {
      params: { id: sourceId },
      body: multipartOrEmpty(options.file, options.disableOptimization ? { disableOptimization: 'true' } : {}),
    });
    return { taskId: response.data.task.id, kind: 'account' };
  }

  async startEntitlementAggregation(sourceId: string, options: Pick<StartAggregationOptions, 'file'> = {}): Promise<StartedAggregation> {
    const response = await this.api.request<LoadEntitlementsResult, 'startEntitlementAggregation'>('startEntitlementAggregation', {
      params: { sourceId },
      body: multipartOrEmpty(options.file, {}),
    });
    return { taskId: response.data.id, kind: 'entitlement' };
  }
}

/**
 * Direct-connection sources take no body at all; a Content-Type without a body
 * is rejected. File sources and the optimization flag need multipart.
 */
function multipartOrEmpty(file: File | undefined, fields: Readonly<Record<string, string>>): FormData | undefined {
  if (!file && Object.keys(fields).length === 0) {
    return undefined;
  }
  const form = new FormData();
  if (file) {
    form.append('file', file, file.name);
  }
  for (const [name, value] of Object.entries(fields)) {
    form.append(name, value);
  }
  return form;
}
