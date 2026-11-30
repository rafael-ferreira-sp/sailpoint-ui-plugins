import { TestBed } from '@angular/core/testing';

import { AggregationApiService } from './aggregation-api.service';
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
});
