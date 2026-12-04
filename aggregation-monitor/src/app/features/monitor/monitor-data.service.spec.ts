import { TestBed } from '@angular/core/testing';

import { AggregationApiService } from '../../api/aggregation-api.service';
import { IscApiError } from '../../api/isc-api-error';
import type { Source } from '../../api/models';
import { PermissionsService } from '../../core/permissions.service';
import { UTC_ZONE } from '../../shared/time-zone';
import { LOAD_CONCURRENCY, MonitorDataService, clusterOffsetsOf } from './monitor-data.service';
import { NOT_PERMITTED, buildRows } from './monitor-rows';

const apiError = (status: number, endpoint: string) => new IscApiError({ status, endpoint, method: 'GET', url: '/x', body: undefined });

function sources(count: number): Source[] {
  return Array.from({ length: count }, (_, i) => ({ id: `s${i}`, name: `Source ${i}`, connectionType: i === 0 ? 'file' : 'direct' }));
}

describe('MonitorDataService', () => {
  let api: Record<string, ReturnType<typeof vi.fn>>;
  let allowed: Set<string> | 'all';
  let subadminOnly: boolean;
  let denied: unknown[];
  let service: MonitorDataService;

  beforeEach(() => {
    allowed = 'all';
    subadminOnly = false;
    denied = [];
    api = {
      listAllSources: vi.fn().mockResolvedValue(sources(12)),
      listSourceSchedules: vi.fn().mockResolvedValue([{ type: 'ACCOUNT_AGGREGATION', cronExpression: '0 0 6 * * ?' }]),
      listSourceSchemas: vi.fn().mockResolvedValue([{ id: 'a', name: 'account' }]),
      listSourceDatasets: vi.fn().mockResolvedValue([]),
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
            recordDenied: (err: unknown) => {
              denied.push(err);
              return err instanceof IscApiError && err.status === 403;
            },
            isSourceSubadminOnly: () => subadminOnly,
          },
        },
      ],
    });
    service = TestBed.inject(MonitorDataService);
  });

  it('loads schedules, schemas and datasets for monitored sources only, skipping file sources', async () => {
    await service.load();
    for (const call of ['listSourceSchedules', 'listSourceSchemas', 'listSourceDatasets']) {
      const ids = api[call].mock.calls.map((c) => c[0]);
      expect(ids).toHaveLength(11);
      expect(ids).not.toContain('s0');
    }
    expect(service.details().size).toBe(11);
    expect(service.details().get('s1')).toEqual({
      schedules: { status: 'loaded', value: [{ type: 'ACCOUNT_AGGREGATION', cronExpression: '0 0 6 * * ?' }] },
      schemas: { status: 'loaded', value: [{ id: 'a', name: 'account' }] },
      datasets: { status: 'loaded', value: [] },
    });
    expect(service.orgTimeZone()).toBe('America/Toronto');
    expect(service.clusterOffsets().get('c1')).toBe(-300);
    expect(service.warnings().size).toBe(0);
    expect(service.loading()).toBe(false);
    expect(service.progress().done).toBe(service.progress().total);
  });

  it('shows the sources at once, before their details arrive', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    api['listSourceSchedules'].mockImplementation(async () => {
      await gate;
      return [];
    });
    const loading = service.load();
    await vi.waitFor(() => expect(service.sources()).toHaveLength(12));
    expect(service.loading()).toBe(true);
    expect(service.details().get('s1')?.schedules).toBeUndefined();
    release();
    await loading;
    expect(service.details().get('s1')?.schedules).toEqual({ status: 'loaded', value: [] });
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
    for (const call of ['listSourceSchedules', 'listSourceSchemas', 'listSourceDatasets', 'listManagedClusters', 'listRecentTasks']) {
      api[call].mockImplementation(slow([]));
    }
    api['getOrgConfig'].mockImplementation(slow({ timeZone: 'UTC' }));
    await service.load();
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(LOAD_CONCURRENCY);
  });

  describe('Source Sub-Admin', () => {
    it('asks for the sources the user administers', async () => {
      subadminOnly = true;
      await service.load();
      expect(api['listAllSources']).toHaveBeenCalledWith({ forSubadmin: true });
    });

    it('does not filter for admins', async () => {
      await service.load();
      expect(api['listAllSources']).toHaveBeenCalledWith({ forSubadmin: false });
    });
  });

  describe('datasets unavailable', () => {
    it('marks only that source datasets as failed, without a session-wide denial', async () => {
      api['listSourceDatasets'].mockImplementation(async (id: string) => {
        if (id === 's2') {
          throw apiError(404, 'listSourceDatasets');
        }
        return [];
      });
      await service.load();
      expect(service.details().get('s2')?.datasets).toEqual({ status: 'error', message: expect.stringContaining('404') });
      expect(service.details().get('s2')?.schedules?.status).toBe('loaded');
      expect(service.details().get('s1')?.datasets).toEqual({ status: 'loaded', value: [] });
      expect(service.warnings().has('datasets')).toBe(true);
      expect(service.error()).toBeNull();
      expect(denied).toEqual([]);
      const rows = buildRows({
        sources: service.sources(),
        details: service.details(),
        tasks: service.tasks(),
        history: service.history(),
        zones: { orgTimeZone: null, clusterOffsets: new Map() },
        display: UTC_ZONE,
        now: Date.now(),
      });
      expect(rows.filter((r) => r.datasetsUnavailable).map((r) => r.sourceId)).toEqual(['s2']);
      expect(rows.filter((r) => r.kind === 'account')).toHaveLength(11);
    });

    it('marks every source when the user level cannot read datasets, without calling', async () => {
      allowed = new Set([
        'listSources',
        'listTaskStatus',
        'listSourceSchedules',
        'listSourceSchemas',
        'getOrgConfig',
        'listManagedClusters',
      ]);
      await service.load();
      expect(api['listSourceDatasets']).not.toHaveBeenCalled();
      expect(service.details().get('s1')?.datasets).toEqual({ status: 'error', message: NOT_PERMITTED });
      expect(service.warnings().has('datasets')).toBe(true);
    });

    it('remembers sources without datasets for the session', async () => {
      await service.load();
      await service.load(true);
      expect(api['listSourceDatasets']).toHaveBeenCalledTimes(11);
      expect(service.details().get('s1')?.datasets).toEqual({ status: 'loaded', value: [] });
    });
  });

  it('falls back with a warning when the org time zone is forbidden, and still loads the rest', async () => {
    api['getOrgConfig'].mockRejectedValue(apiError(403, 'getOrgConfig'));
    await service.load();
    expect(service.orgTimeZone()).toBeNull();
    expect([...service.warnings()]).toEqual(['orgTimeZone']);
    expect(service.details().size).toBe(11);
    expect(service.error()).toBeNull();
  });

  it('falls back with a warning when managed clusters are forbidden', async () => {
    api['listManagedClusters'].mockRejectedValue(apiError(403, 'listManagedClusters'));
    await service.load();
    expect(service.clusterOffsets().size).toBe(0);
    expect([...service.warnings()]).toEqual(['managedClusters']);
  });

  it('does not call the Org Admin endpoints for users who lack the level', async () => {
    allowed = new Set(['listSources', 'listTaskStatus', 'listSourceSchedules', 'listSourceSchemas', 'listSourceDatasets']);
    await service.load();
    expect(api['getOrgConfig']).not.toHaveBeenCalled();
    expect(api['listManagedClusters']).not.toHaveBeenCalled();
    expect([...service.warnings()].sort()).toEqual(['managedClusters', 'orgTimeZone']);
  });

  it('skips task history when the user cannot read it', async () => {
    allowed = new Set([
      'listSources',
      'getOrgConfig',
      'listManagedClusters',
      'listSourceSchedules',
      'listSourceSchemas',
      'listSourceDatasets',
    ]);
    await service.load();
    expect(api['listRecentTasks']).not.toHaveBeenCalled();
    expect(service.history()).toBe('unavailable');
    expect(service.warnings().has('history')).toBe(true);
  });

  it('marks a source whose schedules or schemas failed and warns', async () => {
    api['listSourceSchedules'].mockImplementation(async (id: string) => {
      if (id === 's3') {
        throw new Error('boom');
      }
      return [];
    });
    api['listSourceSchemas'].mockRejectedValue(new Error('nope'));
    await service.load();
    expect(service.details().get('s3')?.schedules).toEqual({ status: 'error', message: 'boom' });
    expect(service.details().get('s3')?.schemas).toEqual({ status: 'error', message: 'nope' });
    expect([...service.warnings()].sort()).toEqual(['schedules', 'schemas']);
  });

  describe('runs', () => {
    const run = (id: string, created: string, parentName: string, targetId = 's1') => ({
      id,
      type: 'QUARTZ',
      created,
      completionStatus: 'SUCCESS',
      target: { id: targetId, type: 'APPLICATION' },
      taskDefinitionSummary: { uniqueName: `${parentName} 1733040002`, parentName },
    });

    it('reads one scan with no type filter and keeps account, entitlement and dataset runs', async () => {
      api['listRecentTasks'].mockResolvedValue([
        run('a1', '2026-12-01T05:00:00Z', 'Cloud Account Aggregation'),
        run('r1', '2026-12-01T04:00:00Z', 'Resource Aggregation'),
        run('x1', '2026-12-01T03:00:00Z', 'Identity Refresh'),
        run('d1', '2026-12-01T02:30:00Z', 'Application Discovery'),
        run('g1', '2026-12-01T02:00:00Z', 'Cloud Group Aggregation'),
      ]);
      await service.load();
      expect(service.tasks().map((t) => t.id)).toEqual(['a1', 'r1', 'g1']);
      expect(service.history()).toBe('loaded');
      const scanCall = api['listRecentTasks'].mock.calls[0][0];
      expect(scanCall).toEqual(expect.objectContaining({ maxPages: 8 }));
      expect(scanCall.sourceIds).toBeUndefined();
    });

    it('looks up by sourceId only the sources the scan has no account run for', async () => {
      api['listAllSources'].mockResolvedValue(sources(4));
      api['listRecentTasks'].mockImplementation(async (options: { sourceIds?: string[] }) =>
        options.sourceIds
          ? [
              run('a-s3', '2026-09-01T05:00:00Z', 'Cloud Account Aggregation', 's3'),
              run('a-s1', '2026-12-01T05:00:00Z', 'Cloud Account Aggregation', 's1'),
            ]
          : [
              run('a-s1', '2026-12-01T05:00:00Z', 'Cloud Account Aggregation', 's1'),
              run('a-s2', '2026-12-01T04:00:00Z', 'Cloud Account Aggregation', 's2'),
            ],
      );
      await service.load();
      const lookups = api['listRecentTasks'].mock.calls.map((c) => c[0]).filter((o) => o.sourceIds);
      expect(lookups).toEqual([{ sourceIds: ['s3'], maxPages: 1 }]);
      expect(service.tasks().map((t) => t.id)).toEqual(['a-s1', 'a-s2', 'a-s3']);
    });

    it('looks up sources with datasets but no dataset run in the scan', async () => {
      api['listAllSources'].mockResolvedValue(sources(2));
      api['listSourceDatasets'].mockResolvedValue([{ id: 'x:res', aggregationEnabled: true }]);
      api['listRecentTasks'].mockImplementation(async (options: { sourceIds?: string[] }) =>
        options.sourceIds ? [] : [run('a-s1', '2026-12-01T05:00:00Z', 'Cloud Account Aggregation', 's1')],
      );
      await service.load();
      const lookups = api['listRecentTasks'].mock.calls.map((c) => c[0]).filter((o) => o.sourceIds);
      expect(lookups).toEqual([{ sourceIds: ['s1'], maxPages: 1 }]);
    });

    it('does not look up by sourceId when the scan failed, and warns', async () => {
      api['listRecentTasks'].mockRejectedValue(new Error('boom'));
      await service.load();
      expect(api['listRecentTasks']).toHaveBeenCalledTimes(1);
      expect(service.tasks()).toEqual([]);
      expect(service.history()).toBe('unavailable');
      expect(service.warnings().has('history')).toBe(true);
    });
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
    service.applySchedule('s1', 'GROUP_AGGREGATION', '0 0 4 * * ?');
    const expected = { status: 'loaded', value: [{ type: 'GROUP_AGGREGATION', cronExpression: '0 0 4 * * ?' }] };
    expect(service.details().get('s1')?.schedules).toEqual(expected);
    await service.load();
    expect(api['listSourceSchedules']).toHaveBeenCalledTimes(11);
    expect(service.details().get('s1')?.schedules).toEqual(expected);
  });

  it('remembers dataset runs started from the plugin', () => {
    service.recordDatasetRun('s1:dataset:x', 'task-1');
    service.recordDatasetRun('s1:dataset:y', '');
    expect([...service.startedDatasetRuns()]).toEqual([['s1:dataset:x', 'task-1']]);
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
