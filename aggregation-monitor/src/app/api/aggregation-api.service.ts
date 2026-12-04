import { Injectable, inject } from '@angular/core';

import { and, eq, inList, isNull } from './filters';
import { classifyTask, createdMs, newestFirst } from '../shared/task-kind';
import { IscApiError } from './isc-api-error';
import { IscApiService } from './isc-api.service';
import {
  type AggregationKind,
  type LoadAccountsResult,
  type LoadEntitlementsResult,
  type ManagedCluster,
  type OrgConfig,
  type ScheduleType,
  type Source,
  type SourceDataset,
  type SourceSchedule,
  type SourceSchema,
  type TaskResultDetails,
  type TaskStatus,
} from './models';

export interface StartAggregationOptions {
  /** CSV for delimited-file sources. */
  readonly file?: File;
}

/** The started task, normalized across the two trigger response shapes. */
export interface StartedAggregation {
  readonly taskId: string;
  readonly kind: AggregationKind;
}

const MAX_PAGE = 250;
/** Upper bound for fleet-wide listings: 20 pages of 250. */
const MAX_LISTED_SOURCES = 5000;
const MAX_LISTED_DATASETS = 1000;

/** Feature-facing calls for aggregations. All requests go through `IscApiService`. */
@Injectable({ providedIn: 'root' })
export class AggregationApiService {
  private readonly api = inject(IscApiService);

  /**
   * Every source, paged at the API maximum. Stops at `MAX_LISTED_SOURCES`. A Source Sub-Admin
   * must send `for-subadmin=me` (the sources they administer), or the list answers 403.
   */
  async listAllSources(options: { forSubadmin?: boolean } = {}): Promise<Source[]> {
    const all: Source[] = [];
    for (let offset = 0; offset < MAX_LISTED_SOURCES; offset += MAX_PAGE) {
      const response = await this.api.request<Source[], 'listSources'>('listSources', {
        query: { offset, limit: MAX_PAGE, count: true, sorters: 'name', 'for-subadmin': options.forSubadmin ? 'me' : undefined },
      });
      const page = response.data ?? [];
      all.push(...page);
      if (page.length < MAX_PAGE || (response.totalCount !== undefined && all.length >= response.totalCount)) {
        break;
      }
    }
    return all;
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

  /** Every schema of a source: the account schema, group (entitlement) schemas and any others. */
  async listSourceSchemas(sourceId: string): Promise<SourceSchema[]> {
    const response = await this.api.request<SourceSchema[], 'listSourceSchemas'>('listSourceSchemas', { params: { sourceId } });
    return Array.isArray(response.data) ? response.data : [];
  }

  /**
   * Datasets of a source (experimental), paged at 250. A source without datasets answers `[]`.
   * Every failure is thrown, so the caller can show the datasets as unavailable.
   */
  async listSourceDatasets(sourceId: string): Promise<SourceDataset[]> {
    const all: SourceDataset[] = [];
    for (let offset = 0; offset < MAX_LISTED_DATASETS; offset += MAX_PAGE) {
      const response = await this.api.request<SourceDataset[], 'listSourceDatasets'>('listSourceDatasets', {
        params: { sourceId },
        query: { offset, limit: MAX_PAGE },
      });
      const page = Array.isArray(response.data) ? response.data : [];
      all.push(...page);
      if (page.length < MAX_PAGE) {
        break;
      }
    }
    return all;
  }

  /** Starts one dataset's aggregation (experimental). The body is empty: no connector `config`. */
  async startDatasetAggregation(sourceId: string, datasetId: string): Promise<StartedAggregation> {
    const response = await this.api.request<TaskResultDetails, 'startDatasetAggregation'>('startDatasetAggregation', {
      params: { sourceId, datasetId },
    });
    return { taskId: response.data?.id ?? '', kind: 'dataset' };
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
      body: multipartOrEmpty(options.file),
    });
    return { taskId: response.data.task.id, kind: 'account' };
  }

  async startEntitlementAggregation(sourceId: string, options: StartAggregationOptions = {}): Promise<StartedAggregation> {
    const response = await this.api.request<LoadEntitlementsResult, 'startEntitlementAggregation'>('startEntitlementAggregation', {
      params: { sourceId },
      body: multipartOrEmpty(options.file),
    });
    return { taskId: response.data.id, kind: 'entitlement' };
  }
}

/**
 * Direct-connection sources take no body at all; a Content-Type without a body
 * is rejected. File sources need multipart with the CSV.
 */
function multipartOrEmpty(file: File | undefined): FormData | undefined {
  if (!file) {
    return undefined;
  }
  const form = new FormData();
  form.append('file', file, file.name);
  return form;
}
