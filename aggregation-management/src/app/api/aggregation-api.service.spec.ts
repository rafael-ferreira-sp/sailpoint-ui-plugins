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

  it('reads a page of recent tasks for the sources, with no type filter, and keeps the kind by parentName', async () => {
    const task = (id: string, parentName: string, type: string) => ({ id, type, taskDefinitionSummary: { parentName } });
    request.mockResolvedValue({
      data: [
        task('g1', 'Cloud Group Aggregation', 'QUARTZ'),
        task('a1', 'Cloud Account Aggregation', 'QUARTZ'),
        task('r1', 'Resource Aggregation', 'QUARTZ'),
        task('g2', 'cloud group aggregation', 'ANYTHING'),
      ],
    });
    const tasks = await service.listRecentAggregations('entitlement', ['a', 'b']);
    expect(tasks.map((t) => t.id)).toEqual(['g1', 'g2']);
    expect(request).toHaveBeenCalledWith('listTaskStatus', {
      query: { limit: 250, offset: 0, sorters: '-created', filters: 'sourceId in ("a","b")' },
    });
    expect((await service.listRecentAggregations('entitlement', ['a'], 1)).map((t) => t.id)).toEqual(['g1']);
    request.mockClear();
    await expect(service.listRecentAggregations('account', [])).resolves.toEqual([]);
    expect(request).not.toHaveBeenCalled();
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

    it('pages through every task with limit, offset and count only, using X-Total-Count', async () => {
      const page = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `t${from + i}` }));
      request
        .mockResolvedValueOnce({ data: page(250), totalCount: 600 })
        .mockResolvedValueOnce({ data: page(250, 250), totalCount: 600 })
        .mockResolvedValueOnce({ data: page(100, 500), totalCount: 600 });
      const result = await service.listAllTaskStatus();
      expect(result).toMatchObject({ total: 600, truncated: false });
      expect(result.items).toHaveLength(600);
      expect(request.mock.calls.map((c) => [c[0], c[1]])).toEqual([
        ['listTaskStatus', { query: { limit: 250, offset: 0, count: true } }],
        ['listTaskStatus', { query: { limit: 250, offset: 250, count: true } }],
        ['listTaskStatus', { query: { limit: 250, offset: 500, count: true } }],
      ]);
    });

    it('stops at the total, or at a short page when no total is sent', async () => {
      const page = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}` }));
      request.mockResolvedValueOnce({ data: page(250), totalCount: 250 });
      await expect(service.listAllTaskStatus()).resolves.toMatchObject({ truncated: false });
      expect(request).toHaveBeenCalledTimes(1);
      request.mockReset();
      request.mockResolvedValueOnce({ data: page(250) }).mockResolvedValueOnce({ data: page(3) });
      const result = await service.listAllTaskStatus();
      expect(result.items).toHaveLength(253);
      expect(request).toHaveBeenCalledTimes(2);
    });

    it('stops at the bound and says tasks were left behind', async () => {
      request.mockResolvedValue({ data: Array.from({ length: 250 }, (_, i) => ({ id: `t${i}` })), totalCount: 100000 });
      const result = await service.listAllTaskStatus(500);
      expect(result).toMatchObject({ truncated: true, total: 100000 });
      expect(result.items).toHaveLength(500);
      expect(request).toHaveBeenCalledTimes(2);
    });

    it('does not retry on a 400 and lets the error through', async () => {
      request.mockRejectedValueOnce(apiError(400, 'listTaskStatus'));
      await expect(service.listRecentTasks()).rejects.toBeInstanceOf(IscApiError);
      expect(request).toHaveBeenCalledTimes(1);
    });
  });
});
