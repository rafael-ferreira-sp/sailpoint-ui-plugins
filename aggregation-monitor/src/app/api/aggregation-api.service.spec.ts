import { TestBed } from '@angular/core/testing';

import { AggregationApiService } from './aggregation-api.service';
import { IscApiError } from './isc-api-error';
import { IscApiService } from './isc-api.service';

describe('AggregationApiService', () => {
  let request: ReturnType<typeof vi.fn>;
  let service: AggregationApiService;

  beforeEach(() => {
    request = vi.fn();
    TestBed.configureTestingModule({ providers: [{ provide: IscApiService, useValue: { request } }] });
    service = TestBed.inject(AggregationApiService);
  });

  it('lists every source page by registry key with paging, count and name sort, and no filters', async () => {
    const page = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: `S${i}` }));
    request.mockResolvedValueOnce({ data: page(250), totalCount: 300 }).mockResolvedValueOnce({ data: page(50), totalCount: 300 });
    await expect(service.listAllSources()).resolves.toHaveLength(300);
    expect(request.mock.calls).toEqual([
      ['listSources', { query: { offset: 0, limit: 250, count: true, sorters: 'name' } }],
      ['listSources', { query: { offset: 250, limit: 250, count: true, sorters: 'name' } }],
    ]);
  });

  it('asks a Source Sub-Admin for the sources they administer', async () => {
    request.mockResolvedValue({ data: [], totalCount: 0 });
    await service.listAllSources({ forSubadmin: true });
    expect(request.mock.calls[0][1].query).toEqual({ offset: 0, limit: 250, count: true, sorters: 'name', 'for-subadmin': 'me' });
    await service.listAllSources({ forSubadmin: false });
    expect(request.mock.calls[1][1].query['for-subadmin']).toBeUndefined();
  });

  it('queries running tasks with completionStatus isnull and no type filter, then classifies', async () => {
    request.mockResolvedValue({
      data: [
        { id: 'a1', taskDefinitionSummary: { parentName: 'Cloud Account Aggregation' } },
        { id: 'r1', taskDefinitionSummary: { parentName: 'Resource Aggregation' } },
      ],
    });
    const tasks = await service.listRunningAggregations('account', 's1');
    expect(tasks.map((t) => t.id)).toEqual(['a1']);
    expect(request.mock.calls[0][1].query.filters).toBe('completionStatus isnull and sourceId eq "s1"');
    await service.listRunningAggregations('account');
    expect(request.mock.calls[1][1].query.filters).toBe('completionStatus isnull');
  });

  it('starts a direct-source account aggregation without a body', async () => {
    request.mockResolvedValue({ data: { success: true, task: { id: 'task-1' } } });
    await expect(service.startAccountAggregation('s1')).resolves.toEqual({ taskId: 'task-1', kind: 'account' });
    expect(request).toHaveBeenCalledWith('startAccountAggregation', { params: { id: 's1' }, body: undefined });
  });

  it('sends the CSV as multipart, with no optimization override', async () => {
    request.mockResolvedValue({ data: { task: { id: 'task-2' } } });
    const file = new File(['id,name'], 'accounts.csv', { type: 'text/csv' });
    await service.startAccountAggregation('s1', { file });

    const body = request.mock.calls[0][1].body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('disableOptimization')).toBeNull();
    expect((body.get('file') as File).name).toBe('accounts.csv');
  });

  it('starts an entitlement aggregation and normalizes the task id', async () => {
    request.mockResolvedValue({ data: { id: 'task-3' } });
    await expect(service.startEntitlementAggregation('s1')).resolves.toEqual({ taskId: 'task-3', kind: 'entitlement' });
    expect(request).toHaveBeenCalledWith('startEntitlementAggregation', { params: { sourceId: 's1' }, body: undefined });
  });

  describe('schemas and datasets', () => {
    const apiError = (status: number, endpoint: string) => new IscApiError({ status, endpoint, method: 'GET', url: '/x', body: undefined });

    it('reads the schemas of a source', async () => {
      request.mockResolvedValue({ data: [{ id: 'a', name: 'account' }] });
      await expect(service.listSourceSchemas('s1')).resolves.toEqual([{ id: 'a', name: 'account' }]);
      expect(request).toHaveBeenCalledWith('listSourceSchemas', { params: { sourceId: 's1' } });
    });

    it('pages the datasets of a source at 250', async () => {
      const page = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `d${from + i}` }));
      request.mockResolvedValueOnce({ data: page(250) }).mockResolvedValueOnce({ data: page(3, 250) });
      await expect(service.listSourceDatasets('s1')).resolves.toHaveLength(253);
      expect(request.mock.calls).toEqual([
        ['listSourceDatasets', { params: { sourceId: 's1' }, query: { offset: 0, limit: 250 } }],
        ['listSourceDatasets', { params: { sourceId: 's1' }, query: { offset: 250, limit: 250 } }],
      ]);
    });

    it('answers an empty list for a source without datasets', async () => {
      request.mockResolvedValue({ data: [] });
      await expect(service.listSourceDatasets('s1')).resolves.toEqual([]);
    });

    it('lets every dataset list failure through, so the page can show the datasets as unavailable', async () => {
      for (const status of [400, 403, 404, 500]) {
        request.mockRejectedValueOnce(apiError(status, 'listSourceDatasets'));
        await expect(service.listSourceDatasets('s1')).rejects.toBeInstanceOf(IscApiError);
      }
    });

    it('starts a dataset aggregation with an empty body', async () => {
      request.mockResolvedValue({ data: { id: 'task-9', completionStatus: null } });
      await expect(service.startDatasetAggregation('s1', 'azure:foundry')).resolves.toEqual({ taskId: 'task-9', kind: 'dataset' });
      expect(request).toHaveBeenCalledWith('startDatasetAggregation', { params: { sourceId: 's1', datasetId: 'azure:foundry' } });
    });
  });

  describe('scheduled aggregations', () => {
    const apiError = (status: number, endpoint: string) => new IscApiError({ status, endpoint, method: 'GET', url: '/x', body: undefined });

    it('reads schedules and treats 404 and an empty body as none', async () => {
      request.mockResolvedValueOnce({ data: [{ type: 'ACCOUNT_AGGREGATION', cronExpression: '0 0 6 * * ?' }] });
      await expect(service.listSourceSchedules('s1')).resolves.toEqual([{ type: 'ACCOUNT_AGGREGATION', cronExpression: '0 0 6 * * ?' }]);
      expect(request).toHaveBeenCalledWith('listSourceSchedules', { params: { sourceId: 's1' } });
      request.mockRejectedValueOnce(apiError(404, 'listSourceSchedules'));
      await expect(service.listSourceSchedules('s2')).resolves.toEqual([]);
      request.mockResolvedValueOnce({ data: undefined });
      await expect(service.listSourceSchedules('s3')).resolves.toEqual([]);
      request.mockRejectedValueOnce(apiError(403, 'listSourceSchedules'));
      await expect(service.listSourceSchedules('s4')).rejects.toBeInstanceOf(IscApiError);
    });

    it('creates a schedule with POST and updates one with a JSON Patch replace', async () => {
      request.mockResolvedValue({ data: {} });
      await service.createSourceSchedule('s1', 'GROUP_AGGREGATION', '0 0 2 * * ?');
      expect(request).toHaveBeenCalledWith('createSourceSchedule', {
        params: { sourceId: 's1' },
        body: { type: 'GROUP_AGGREGATION', cronExpression: '0 0 2 * * ?' },
      });
      await service.updateSourceSchedule('s1', 'ACCOUNT_AGGREGATION', '0 0 3 ? * 2');
      expect(request).toHaveBeenLastCalledWith('updateSourceSchedule', {
        params: { sourceId: 's1', scheduleType: 'ACCOUNT_AGGREGATION' },
        body: [{ op: 'replace', path: '/cronExpression', value: '0 0 3 ? * 2' }],
      });
    });

    it('reads the org config and managed clusters', async () => {
      request.mockResolvedValueOnce({ data: { timeZone: 'America/Toronto' } }).mockResolvedValueOnce({ data: [{ id: 'c1' }] });
      await expect(service.getOrgConfig()).resolves.toEqual({ timeZone: 'America/Toronto' });
      await expect(service.listManagedClusters()).resolves.toEqual([{ id: 'c1' }]);
    });

    it('lists recent tasks with paging and sorters only, bounded by pages and the window', async () => {
      const full = (created: string) => Array.from({ length: 250 }, (_, i) => ({ id: `t${i}`, created }));
      request.mockResolvedValueOnce({ data: full('2026-11-30T00:00:00Z') }).mockResolvedValueOnce({ data: full('2026-01-01T00:00:00Z') });
      const tasks = await service.listRecentTasks({ sinceMs: Date.parse('2026-11-01T00:00:00Z'), maxPages: 8 });
      expect(tasks).toHaveLength(500);
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls[0][1].query).toEqual({ limit: 250, offset: 0, sorters: '-created', filters: undefined });
      expect(request.mock.calls[1][1].query.offset).toBe(250);

      request.mockReset();
      request.mockResolvedValue({ data: full('2026-12-01T00:00:00Z') });
      await service.listRecentTasks({ maxPages: 3 });
      expect(request).toHaveBeenCalledTimes(3);
    });

    it('filters by sourceId only when asked, and sends no type filter in any case', async () => {
      request.mockResolvedValue({ data: [] });
      await service.listRecentTasks({ sourceIds: ['s1'], maxPages: 1 });
      await service.listRecentTasks({ sourceIds: ['s1', 's2'], maxPages: 1 });
      expect(request.mock.calls.map((c) => c[1].query.filters)).toEqual(['sourceId eq "s1"', 'sourceId in ("s1","s2")']);
      request.mockClear();
      await expect(service.listRecentTasks({ sourceIds: [] })).resolves.toEqual([]);
      expect(request).not.toHaveBeenCalled();
    });

    it('sorts tasks by created client-side, since the API does not return them in order', async () => {
      request.mockResolvedValueOnce({
        data: [
          { id: 'mid', created: '2026-11-30T00:00:00Z' },
          { id: 'new', created: '2026-12-01T00:00:00Z' },
          { id: 'old', created: '2026-11-01T00:00:00Z' },
        ],
      });
      expect((await service.listRecentTasks()).map((t) => t.id)).toEqual(['new', 'mid', 'old']);
    });

    it('keeps paging while any task of a page is inside the window, as pages are not in created order', async () => {
      const page = (created: string[]) => Array.from({ length: 250 }, (_, i) => ({ id: `t${i}`, created: created[i % created.length] }));
      request
        .mockResolvedValueOnce({ data: page(['2026-12-01T00:00:00Z', '2026-01-01T00:00:00Z']) })
        .mockResolvedValueOnce({ data: page(['2026-01-02T00:00:00Z', '2026-11-20T00:00:00Z']) })
        .mockResolvedValueOnce({ data: page(['2026-01-03T00:00:00Z']) });
      await service.listRecentTasks({ sinceMs: Date.parse('2026-11-01T00:00:00Z'), maxPages: 8 });
      expect(request).toHaveBeenCalledTimes(3);
    });

    it('does not retry on a 400 and lets the error through', async () => {
      request.mockRejectedValueOnce(apiError(400, 'listTaskStatus'));
      await expect(service.listRecentTasks()).rejects.toBeInstanceOf(IscApiError);
      expect(request).toHaveBeenCalledTimes(1);
    });
  });
});
