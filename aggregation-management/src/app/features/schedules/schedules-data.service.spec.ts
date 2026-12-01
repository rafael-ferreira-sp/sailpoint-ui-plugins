import { TestBed } from '@angular/core/testing';

import { AggregationApiService } from '../../api/aggregation-api.service';
import { IscApiError } from '../../api/isc-api-error';
import type { Source } from '../../api/models';
import { PermissionsService } from '../../core/permissions.service';
import { LOAD_CONCURRENCY, SchedulesDataService, clusterOffsetsOf } from './schedules-data.service';

const forbidden = (endpoint: string) => new IscApiError({ status: 403, endpoint, method: 'GET', url: '/x', body: undefined });

function sources(count: number): Source[] {
  return Array.from({ length: count }, (_, i) => ({ id: `s${i}`, name: `Source ${i}`, connectionType: i === 0 ? 'file' : 'direct' }));
}

describe('SchedulesDataService', () => {
  let api: Record<string, ReturnType<typeof vi.fn>>;
  let allowed: Set<string> | 'all';
  let service: SchedulesDataService;

  beforeEach(() => {
    allowed = 'all';
    api = {
      listAllSources: vi.fn().mockResolvedValue(sources(12)),
      listSourceSchedules: vi.fn().mockResolvedValue([{ type: 'ACCOUNT_AGGREGATION', cronExpression: '0 0 6 * * ?' }]),
      getOrgConfig: vi.fn().mockResolvedValue({ timeZone: 'America/Toronto' }),
      listManagedClusters: vi.fn().mockResolvedValue([{ id: 'c1', configuration: { gmtOffset: '-5' } }]),
      listTasksByTypes: vi.fn().mockResolvedValue([]),
      listRecentAggregations: vi.fn().mockResolvedValue([]),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: AggregationApiService, useValue: api },
        {
          provide: PermissionsService,
          useValue: {
            can: (key: string) => allowed === 'all' || allowed.has(key),
            recordDenied: (err: unknown) => err instanceof IscApiError && err.status === 403,
          },
        },
      ],
    });
    service = TestBed.inject(SchedulesDataService);
  });

  it('loads schedules for schedulable sources only, skipping file sources', async () => {
    await service.load();
    const ids = api['listSourceSchedules'].mock.calls.map((c) => c[0]);
    expect(ids).toHaveLength(11);
    expect(ids).not.toContain('s0');
    expect(service.schedules().size).toBe(11);
    expect(service.orgTimeZone()).toBe('America/Toronto');
    expect(service.clusterOffsets().get('c1')).toBe(-300);
    expect(service.warnings().size).toBe(0);
    expect(service.loading()).toBe(false);
    expect(service.progress().done).toBe(service.progress().total);
  });

  it('keeps at most the concurrency limit of requests in flight', async () => {
    let active = 0;
    let peak = 0;
    const slow = (value: unknown) => async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 3));
      active--;
      return value;
    };
    api['listSourceSchedules'].mockImplementation(slow([]));
    api['getOrgConfig'].mockImplementation(slow({ timeZone: 'UTC' }));
    api['listManagedClusters'].mockImplementation(slow([]));
    api['listRecentAggregations'].mockImplementation(slow([]));
    api['listTasksByTypes'].mockImplementation(slow([]));
    await service.load();
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(LOAD_CONCURRENCY);
    expect(LOAD_CONCURRENCY).toBeGreaterThanOrEqual(4);
    expect(LOAD_CONCURRENCY).toBeLessThanOrEqual(5);
  });

  it('falls back with a warning when the org time zone is forbidden, and still loads the rest', async () => {
    api['getOrgConfig'].mockRejectedValue(forbidden('getOrgConfig'));
    await service.load();
    expect(service.orgTimeZone()).toBeNull();
    expect(service.warnings().has('orgTimeZone')).toBe(true);
    expect(service.warnings().has('managedClusters')).toBe(false);
    expect(service.schedules().size).toBe(11);
    expect(service.error()).toBeNull();
  });

  it('falls back with a warning when managed clusters are forbidden', async () => {
    api['listManagedClusters'].mockRejectedValue(forbidden('listManagedClusters'));
    await service.load();
    expect(service.clusterOffsets().size).toBe(0);
    expect(service.warnings().has('managedClusters')).toBe(true);
    expect(service.warnings().has('orgTimeZone')).toBe(false);
  });

  it('does not call the Org Admin endpoints for users who lack the level', async () => {
    allowed = new Set(['listSources', 'listTaskStatus', 'listSourceSchedules']);
    await service.load();
    expect(api['getOrgConfig']).not.toHaveBeenCalled();
    expect(api['listManagedClusters']).not.toHaveBeenCalled();
    expect([...service.warnings()].sort()).toEqual(['managedClusters', 'orgTimeZone']);
  });

  it('skips task history when the user cannot read it', async () => {
    allowed = new Set(['listSources', 'getOrgConfig', 'listManagedClusters']);
    await service.load();
    expect(api['listTasksByTypes']).not.toHaveBeenCalled();
    expect(api['listRecentAggregations']).not.toHaveBeenCalled();
    expect(service.warnings().has('history')).toBe(true);
  });

  it('marks a source whose schedules failed and warns', async () => {
    api['listSourceSchedules'].mockImplementation(async (id: string) => {
      if (id === 's3') {
        throw new Error('boom');
      }
      return [];
    });
    await service.load();
    expect(service.schedules().get('s3')).toEqual({ status: 'error', message: 'boom' });
    expect(service.warnings().has('schedules')).toBe(true);
  });

  it('serves repeat loads from the cache until forced to refresh', async () => {
    await service.load();
    await service.load();
    expect(api['listAllSources']).toHaveBeenCalledTimes(1);
    expect(api['listSourceSchedules']).toHaveBeenCalledTimes(11);
    await service.load(true);
    expect(api['listAllSources']).toHaveBeenCalledTimes(2);
    expect(api['listSourceSchedules']).toHaveBeenCalledTimes(22);
  });

  it('reflects a saved schedule without reloading it', async () => {
    api['listSourceSchedules'].mockResolvedValue([]);
    await service.load();
    service.applySchedule('s1', 'GROUP_AGGREGATION', '0 0 2 * * ?');
    expect(service.schedules().get('s1')).toEqual({
      status: 'loaded',
      schedules: [{ type: 'GROUP_AGGREGATION', cronExpression: '0 0 2 * * ?' }],
    });
    service.applySchedule('s1', 'GROUP_AGGREGATION', '0 0 4 * * ?');
    expect(service.schedules().get('s1')).toEqual({
      status: 'loaded',
      schedules: [{ type: 'GROUP_AGGREGATION', cronExpression: '0 0 4 * * ?' }],
    });
    await service.load();
    expect(api['listSourceSchedules']).toHaveBeenCalledTimes(11);
    expect(service.schedules().get('s1')).toEqual({
      status: 'loaded',
      schedules: [{ type: 'GROUP_AGGREGATION', cronExpression: '0 0 4 * * ?' }],
    });
  });
});

describe('clusterOffsetsOf', () => {
  it('keeps clusters whose gmtOffset is readable', () => {
    const offsets = clusterOffsetsOf([
      { id: 'a', configuration: { gmtOffset: '-5' } },
      { id: 'b', configuration: { gmtOffset: 'nope' } },
      { id: 'c', configuration: null },
      { id: 'd', configuration: { gmtOffset: 2 } },
    ]);
    expect([...offsets]).toEqual([
      ['a', -300],
      ['d', 120],
    ]);
  });
});
