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

  it('lists sources by registry key with paging, count, sort and escaped filters', async () => {
    request.mockResolvedValue({ data: [{ id: '1', name: 'AD' }], totalCount: 7 });
    const page = await service.listSources({ offset: 50, limit: 500, sort: '-name', nameContains: ' HR "x" ', health: 'unhealthy' });

    expect(request).toHaveBeenCalledWith('listSources', {
      query: {
        offset: 50,
        limit: 250,
        count: true,
        sorters: '-name',
        filters: 'name co "HR \\"x\\"" and status ne "SOURCE_STATE_HEALTHY"',
      },
    });
    expect(page).toEqual({ items: [{ id: '1', name: 'AD' }], total: 7 });
  });

  it('omits filters when none apply', async () => {
    request.mockResolvedValue({ data: [] });
    await service.listSources({ offset: 0, limit: 25 });
    expect(request.mock.calls[0][1].query.filters).toBeUndefined();
  });

  it('queries recent aggregations per kind for a page of sources', async () => {
    request.mockResolvedValue({ data: [] });
    await service.listRecentAggregations('entitlement', ['a', 'b']);
    expect(request).toHaveBeenCalledWith('listTaskStatus', {
      query: { limit: 250, sorters: '-created', filters: 'type eq "CLOUD_GROUP_AGGREGATION" and sourceId in ("a","b")' },
    });
    await expect(service.listRecentAggregations('account', [])).resolves.toEqual([]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('queries running aggregations with completionStatus isnull', async () => {
    request.mockResolvedValue({ data: [] });
    await service.listRunningAggregations('account', 's1');
    expect(request.mock.calls[0][1].query.filters).toBe(
      'completionStatus isnull and type eq "CLOUD_ACCOUNT_AGGREGATION" and sourceId eq "s1"',
    );
  });

  it('starts a direct-source account aggregation without a body', async () => {
    request.mockResolvedValue({ data: { success: true, task: { id: 'task-1' } } });
    await expect(service.startAccountAggregation('s1')).resolves.toEqual({ taskId: 'task-1', kind: 'account' });
    expect(request).toHaveBeenCalledWith('startAccountAggregation', { params: { id: 's1' }, body: undefined });
  });

  it('sends disableOptimization and the CSV as multipart', async () => {
    request.mockResolvedValue({ data: { task: { id: 'task-2' } } });
    const file = new File(['id,name'], 'accounts.csv', { type: 'text/csv' });
    await service.startAccountAggregation('s1', { file, disableOptimization: true });

    const body = request.mock.calls[0][1].body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('disableOptimization')).toBe('true');
    expect((body.get('file') as File).name).toBe('accounts.csv');
  });

  it('starts an entitlement aggregation and normalizes the task id', async () => {
    request.mockResolvedValue({ data: { id: 'task-3' } });
    await expect(service.startEntitlementAggregation('s1')).resolves.toEqual({ taskId: 'task-3', kind: 'entitlement' });
    expect(request).toHaveBeenCalledWith('startEntitlementAggregation', { params: { sourceId: 's1' }, body: undefined });
  });

  it('reads task and account aggregation status by id', async () => {
    request.mockResolvedValueOnce({ data: { id: 't' } }).mockResolvedValueOnce({ data: { status: 'STARTED' } });
    await service.getTaskStatus('t');
    await service.getAccountAggregationStatus('t');
    expect(request.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ['getTaskStatus', { params: { id: 't' } }],
      ['getAccountAggregationStatus', { params: { id: 't' } }],
    ]);
  });

  describe('scheduled aggregations', () => {
    const apiError = (status: number, endpoint: string) => new IscApiError({ status, endpoint, method: 'GET', url: '/x', body: undefined });

    it('lists every source page', async () => {
      const page = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: `S${i}` }));
      request.mockResolvedValueOnce({ data: page(250), totalCount: 300 }).mockResolvedValueOnce({ data: page(50), totalCount: 300 });
      await expect(service.listAllSources()).resolves.toHaveLength(300);
      expect(request.mock.calls.map((c) => c[1].query.offset)).toEqual([0, 250]);
    });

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

    it('queries tasks by type with newest first and stops once past the window', async () => {
      const full = (created: string) => Array.from({ length: 250 }, (_, i) => ({ id: `t${i}`, created }));
      request.mockResolvedValueOnce({ data: full('2026-11-30T00:00:00Z') }).mockResolvedValueOnce({ data: full('2026-01-01T00:00:00Z') });
      const tasks = await service.listTasksByTypes(['A', 'B'], { sinceMs: Date.parse('2026-11-01T00:00:00Z') });
      expect(tasks).toHaveLength(500);
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls[0][1].query).toEqual({ limit: 250, offset: 0, sorters: '-created', filters: 'type in ("A","B")' });
    });

    it('queries each type alone when the combined filter is rejected, skipping rejected types', async () => {
      request
        .mockRejectedValueOnce(apiError(400, 'listTaskStatus'))
        .mockResolvedValueOnce({ data: [{ id: 'a', created: '2026-01-01T00:00:00Z' }] })
        .mockRejectedValueOnce(apiError(400, 'listTaskStatus'))
        .mockResolvedValueOnce({ data: [{ id: 'c', created: '2026-02-01T00:00:00Z' }] });
      const tasks = await service.listTasksByTypes(['A', 'B', 'C']);
      expect(tasks.map((t) => t.id)).toEqual(['c', 'a']);
      expect(request.mock.calls.slice(1).map((c) => c[1].query.filters)).toEqual(['type in ("A")', 'type in ("B")', 'type in ("C")']);
    });

    it('lists recent tasks of any type without a filter, bounded by pages and the window', async () => {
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

    it('rethrows errors other than a rejected type value', async () => {
      request.mockRejectedValueOnce(apiError(403, 'listTaskStatus'));
      await expect(service.listTasksByTypes(['A', 'B'])).rejects.toBeInstanceOf(IscApiError);
      await expect(service.listTasksByTypes([])).resolves.toEqual([]);
    });
  });
});
