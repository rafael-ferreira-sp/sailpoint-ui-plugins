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
      listRecentTasks: vi.fn().mockResolvedValue([]),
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
    api['listRecentTasks'].mockImplementation(slow([]));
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
    expect(api['listRecentTasks']).not.toHaveBeenCalled();
    expect(service.warnings().has('history')).toBe(true);
  });

  describe('runs from the unfiltered scan', () => {
    const run = (id: string, created: string, extra: Record<string, unknown> = {}) => ({
      id,
      type: 'QUARTZ',
      created,
      completionStatus: 'SUCCESS',
      target: { id: 's1', name: 'Source 1', type: 'APPLICATION' },
      ...extra,
    });
    const summary = (parentName: string) => ({ taskDefinitionSummary: { uniqueName: `${parentName} 1733040002`, parentName } });
    const resource = (id: string, created: string, targetId = 's1') =>
      run(id, created, { ...summary('Resource Aggregation'), target: { id: targetId, type: 'APPLICATION' } });
    const account = (id: string, created: string, targetId = 's1') =>
      run(id, created, { ...summary('Cloud Account Aggregation'), target: { id: targetId, type: 'APPLICATION' } });

    it('reads one scan with no type filter and keeps only observed runs for the observed list', async () => {
      api['listRecentTasks'].mockResolvedValue([
        account('a1', '2026-12-01T05:00:00Z'),
        resource('r1', '2026-12-01T04:00:00Z'),
        run('x1', '2026-12-01T03:00:00Z', summary('Identity Refresh')),
        run('x2', '2026-12-01T02:00:00Z', { type: 'CLOUD_ACCOUNT_AGGREGATION', ...summary('Unknown Parent') }),
        resource('r2', '2026-11-30T04:00:00Z'),
      ]);
      await service.load();
      expect(service.observedTasks().map((t) => t.id)).toEqual(['r1', 'r2']);
      const scanCall = api['listRecentTasks'].mock.calls[0][0];
      expect(scanCall).toEqual(expect.objectContaining({ maxPages: 8 }));
      expect(scanCall.sourceIds).toBeUndefined();
    });

    it('derives account and entitlement last runs per source from the scan', async () => {
      api['listRecentTasks'].mockResolvedValue([
        account('a-s1-new', '2026-12-01T05:00:00Z', 's1'),
        account('a-s2', '2026-12-01T04:30:00Z', 's2'),
        run('g-s1', '2026-12-01T04:00:00Z', { ...summary('Cloud Group Aggregation'), target: { id: 's1' } }),
        account('a-s1-old', '2026-11-30T05:00:00Z', 's1'),
        run('byName', '2026-11-30T04:00:00Z', { ...summary('Cloud Account Aggregation'), target: { name: 'Source 3' } }),
      ]);
      await service.load();
      const runs = service.lastRuns();
      expect(runs.get('s1')?.account?.id).toBe('a-s1-new');
      expect(runs.get('s1')?.entitlement?.id).toBe('g-s1');
      expect(runs.get('s2')?.account?.id).toBe('a-s2');
      expect(runs.get('s3')?.account?.id).toBe('byName');
    });

    it('looks up by sourceId only the sources the scan has no account run for', async () => {
      api['listAllSources'].mockResolvedValue(sources(4));
      api['listRecentTasks'].mockImplementation(async (options: { sourceIds?: string[] }) =>
        options.sourceIds
          ? [account('a-s3', '2026-09-01T05:00:00Z', 's3'), account('stale-s1', '2026-08-01T05:00:00Z', 's1')]
          : [account('a-s1', '2026-12-01T05:00:00Z', 's1'), account('a-s2', '2026-12-01T04:00:00Z', 's2')],
      );
      await service.load();
      const lookups = api['listRecentTasks'].mock.calls.map((c) => c[0]).filter((o) => o.sourceIds);
      expect(lookups).toEqual([{ sourceIds: ['s3'], maxPages: 1 }]);
      expect(service.lastRuns().get('s3')?.account?.id).toBe('a-s3');
      expect(service.lastRuns().get('s1')?.account?.id).toBe('a-s1');
      expect(service.lastRuns().get('s2')?.account?.id).toBe('a-s2');
    });

    it('keeps a source that has no run anywhere, without a last run', async () => {
      api['listAllSources'].mockResolvedValue(sources(3));
      await service.load();
      expect(service.lastRuns().size).toBe(0);
      expect(service.sources()).toHaveLength(3);
      expect(service.warnings().has('history')).toBe(false);
    });

    it('does not look up by sourceId when the scan failed, and warns', async () => {
      api['listRecentTasks'].mockRejectedValue(new Error('boom'));
      await service.load();
      expect(api['listRecentTasks']).toHaveBeenCalledTimes(1);
      expect(service.observedTasks()).toEqual([]);
      expect(service.warnings().has('history')).toBe(true);
    });

    it('looks up an entitlement run for sources with an entitlement schedule that the scan lacks', async () => {
      api['listAllSources'].mockResolvedValue(sources(2));
      api['listSourceSchedules'].mockResolvedValue([{ type: 'GROUP_AGGREGATION', cronExpression: '0 0 2 * * ?' }]);
      api['listRecentTasks'].mockImplementation(async (options: { sourceIds?: string[] }) =>
        options.sourceIds
          ? [run('g-s1', '2026-09-01T05:00:00Z', { ...summary('Cloud Group Aggregation'), target: { id: 's1' } })]
          : [account('a-s1', '2026-12-01T05:00:00Z', 's1')],
      );
      await service.load();
      expect(service.lastRuns().get('s1')?.account?.id).toBe('a-s1');
      expect(service.lastRuns().get('s1')?.entitlement?.id).toBe('g-s1');
    });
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
