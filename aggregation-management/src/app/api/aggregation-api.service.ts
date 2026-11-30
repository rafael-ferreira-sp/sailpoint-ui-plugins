import { Injectable, inject } from '@angular/core';

import { and, co, eq, inList, isNull, ne } from './filters';
import { IscApiService } from './isc-api.service';
import {
  TASK_TYPE_BY_KIND,
  type AccountAggregationStatus,
  type AggregationKind,
  type LoadAccountsResult,
  type LoadEntitlementsResult,
  type Page,
  type Source,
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

  async getSource(id: string): Promise<Source> {
    return (await this.api.request<Source, 'getSource'>('getSource', { params: { id } })).data;
  }

  /** Most recent aggregation tasks of one kind for the given sources, newest first. */
  async listRecentAggregations(kind: AggregationKind, sourceIds: readonly string[], limit = MAX_PAGE): Promise<TaskStatus[]> {
    if (sourceIds.length === 0) {
      return [];
    }
    const response = await this.api.request<TaskStatus[], 'listTaskStatus'>('listTaskStatus', {
      query: {
        limit: Math.min(limit, MAX_PAGE),
        sorters: '-created',
        filters: and(
          eq('type', TASK_TYPE_BY_KIND[kind]),
          sourceIds.length === 1 ? eq('sourceId', sourceIds[0]) : inList('sourceId', sourceIds),
        ),
      },
    });
    return response.data ?? [];
  }

  /** In-progress aggregation tasks, tenant-wide or for one source. */
  async listRunningAggregations(kind: AggregationKind, sourceId?: string): Promise<TaskStatus[]> {
    const response = await this.api.request<TaskStatus[], 'listTaskStatus'>('listTaskStatus', {
      query: {
        limit: MAX_PAGE,
        sorters: '-created',
        filters: and(isNull('completionStatus'), eq('type', TASK_TYPE_BY_KIND[kind]), sourceId ? eq('sourceId', sourceId) : undefined),
      },
    });
    return response.data ?? [];
  }

  async getTaskStatus(id: string): Promise<TaskStatus> {
    return (await this.api.request<TaskStatus, 'getTaskStatus'>('getTaskStatus', { params: { id } })).data;
  }

  async getAccountAggregationStatus(id: string): Promise<AccountAggregationStatus> {
    return (
      await this.api.request<AccountAggregationStatus, 'getAccountAggregationStatus'>('getAccountAggregationStatus', { params: { id } })
    ).data;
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
