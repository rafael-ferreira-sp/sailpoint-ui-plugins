import type { Source, TaskStatus } from '../../api/models';
import { UTC_ZONE, ianaZone } from '../../shared/time-zone';
import {
  buildHourBuckets,
  buildRows,
  executionZoneFor,
  isScheduleEligible,
  latestRunsBySource,
  type BuildRowsInput,
  type SchedulesState,
} from './schedule-rows';

const NOW = Date.UTC(2026, 0, 15, 12);
const DAY = 86_400_000;

const SAAS: Source = { id: 's1', name: 'Workday', connectionType: 'direct', status: 'SOURCE_STATE_HEALTHY', healthy: true };
const VA: Source = { id: 's2', name: 'AD', connectionType: 'direct', cluster: { id: 'c1', name: 'VA' }, status: 'SOURCE_STATE_ERROR_VA' };
const FILE: Source = { id: 's3', name: 'HR File', connectionType: 'file' };
const NO_AGG: Source = { id: 's4', name: 'Disabled', connectionType: 'direct', features: ['NO_AGGREGATION'] };

const loaded = (...schedules: [string, string][]): SchedulesState => ({
  status: 'loaded',
  schedules: schedules.map(([type, cronExpression]) => ({ type, cronExpression })),
});

function input(overrides: Partial<BuildRowsInput> = {}): BuildRowsInput {
  return {
    sources: [SAAS, VA, FILE, NO_AGG],
    schedules: new Map([
      ['s1', loaded(['ACCOUNT_AGGREGATION', '0 0 6 * * ?'])],
      ['s2', loaded(['ACCOUNT_AGGREGATION', '0 0 5,13,21 * * ?'], ['GROUP_AGGREGATION', '0 30 3 ? * 2'])],
    ]),
    lastRuns: new Map(),
    observedTasks: [],
    zones: { orgTimeZone: 'America/Toronto', clusterOffsets: new Map([['c1', -300]]) },
    display: UTC_ZONE,
    now: NOW,
    ...overrides,
  };
}

function datasetRuns(sourceId: string, hours: number[], days = 10, launcher = 'SYSTEM'): TaskStatus[] {
  const tasks: TaskStatus[] = [];
  for (let day = 1; day <= days; day++) {
    for (const hour of hours) {
      const base = new Date(NOW - day * DAY);
      const at = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hour, 1);
      tasks.push({
        id: `${sourceId}-${day}-${hour}`,
        type: 'QUARTZ',
        launcher,
        target: { id: sourceId },
        taskDefinitionSummary: { uniqueName: `Resource Aggregation ${sourceId}`, parentName: 'Resource Aggregation' },
        created: new Date(at).toISOString(),
      });
    }
  }
  return tasks.sort((a, b) => (b.created ?? '').localeCompare(a.created ?? ''));
}

describe('isScheduleEligible', () => {
  it('skips file sources and sources that do not aggregate', () => {
    expect([SAAS, VA, FILE, NO_AGG].filter(isScheduleEligible).map((s) => s.id)).toEqual(['s1', 's2']);
  });
});

describe('latestRunsBySource', () => {
  const sources: Source[] = [
    { id: 's1', name: 'Workday' },
    { id: 's2', name: 'Okta' },
  ];

  it('keeps the first (newest) task per source, matched on target.id then target.name', () => {
    const tasks = [
      { id: 'a', target: { id: 's1' } },
      { id: 'b', target: { id: 's1' } },
      { id: 'c', target: { name: 'Okta' } },
      { id: 'd', target: { id: 'unknown', name: 'Nope' } },
      { id: 'e' },
    ] as TaskStatus[];
    const latest = latestRunsBySource(sources, tasks);
    expect([...latest].map(([id, task]) => [id, task.id])).toEqual([
      ['s1', 'a'],
      ['s2', 'c'],
    ]);
  });
});

describe('executionZoneFor', () => {
  const zones = { orgTimeZone: 'America/Toronto', clusterOffsets: new Map([['c1', -300]]) };

  it('uses the cluster offset for VA sources and the org zone for SaaS sources', () => {
    expect(executionZoneFor(VA, zones, UTC_ZONE)).toEqual({ zone: { kind: 'fixed', offsetMinutes: -300 }, known: true });
    expect(executionZoneFor(SAAS, zones, UTC_ZONE)).toEqual({ zone: ianaZone('America/Toronto'), known: true });
  });

  it('falls back to the display zone, unshifted, when the zone is unknown', () => {
    expect(executionZoneFor(VA, { orgTimeZone: null, clusterOffsets: new Map() }, UTC_ZONE)).toEqual({ zone: UTC_ZONE, known: false });
    expect(executionZoneFor(SAAS, { orgTimeZone: null, clusterOffsets: new Map() }, UTC_ZONE)).toEqual({ zone: UTC_ZONE, known: false });
  });
});

describe('buildRows', () => {
  it('builds configured rows for schedulable sources only, with the scheduled/unscheduled flag', () => {
    const rows = buildRows(input());
    expect(rows.map((r) => [r.sourceName, r.kind, r.mode])).toEqual([
      ['AD', 'account', 'scheduled'],
      ['AD', 'entitlement', 'scheduled'],
      ['Workday', 'account', 'scheduled'],
    ]);
  });

  it('converts configured hours from each source zone into the display zone', () => {
    const rows = buildRows(input());
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r.hours]));
    expect(byKey['s1:account']).toEqual([11]);
    expect(byKey['s2:account']).toEqual([2, 10, 18]);
    expect(buildRows(input({ display: ianaZone('America/Toronto') })).find((r) => r.key === 's1:account')?.hours).toEqual([6]);
  });

  it('shows a source with no schedule as Unscheduled, never as Observed', () => {
    const rows = buildRows(input({ schedules: new Map([['s1', loaded()]]), sources: [SAAS] }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'account', mode: 'unscheduled', hours: [] });
  });

  it('lists an entitlement row only when it has a schedule or a run, unless asked to show all', () => {
    const schedules = new Map([['s1', loaded(['ACCOUNT_AGGREGATION', '0 0 6 * * ?'])]]);
    expect(buildRows(input({ sources: [SAAS], schedules })).map((r) => r.kind)).toEqual(['account']);
    expect(buildRows(input({ sources: [SAAS], schedules, showAllEntitlement: true })).map((r) => [r.kind, r.mode])).toEqual([
      ['account', 'scheduled'],
      ['entitlement', 'unscheduled'],
    ]);
    const lastRuns = new Map([['s1', { entitlement: { id: 't', completionStatus: 'SUCCESS' as const } }]]);
    expect(buildRows(input({ sources: [SAAS], schedules, lastRuns })).map((r) => r.kind)).toEqual(['account', 'entitlement']);
  });

  it('marks rows whose schedules are still loading or failed', () => {
    const rows = buildRows(input({ sources: [SAAS, VA], schedules: new Map([['s2', { status: 'error', message: 'HTTP 500' }]]) }));
    expect(rows.map((r) => [r.key, r.scheduleState, r.scheduleError])).toEqual([
      ['s2:account', 'error', 'HTTP 500'],
      ['s1:account', 'pending', undefined],
    ]);
  });

  it('treats a cron that matches no preset as custom but still plots its hours', () => {
    const row = buildRows(input()).find((r) => r.key === 's2:account');
    expect(row?.description).toEqual({ kind: 'custom', cron: '0 0 5,13,21 * * ?' });
    expect(row?.hours.length).toBe(3);
  });

  it('keeps an unparseable cron as custom with no hours', () => {
    const rows = buildRows(input({ sources: [SAAS], schedules: new Map([['s1', loaded(['ACCOUNT_AGGREGATION', '0 0 3 L * ?'])]]) }));
    expect(rows[0]).toMatchObject({ mode: 'scheduled', hours: [], description: { kind: 'custom' } });
  });

  it('adds observed rows for dataset and discovery runs of non-file sources', () => {
    const discovery: TaskStatus[] = datasetRuns('s1', [2], 5).map((t) => ({
      ...t,
      id: `d-${t.id}`,
      taskDefinitionSummary: { uniqueName: 'Application Discovery 1', parentName: 'Application Discovery' },
    }));
    const rows = buildRows(
      input({
        sources: [SAAS, FILE],
        schedules: new Map(),
        observedTasks: [...datasetRuns('s1', [4, 16]), ...discovery, ...datasetRuns('s3', [4])],
      }),
    );
    const observed = rows.filter((r) => r.mode === 'observed');
    expect(observed.map((r) => [r.sourceName, r.kind, r.hours])).toEqual([
      ['Workday', 'dataset', [4, 16]],
      ['Workday', 'discovery', [2]],
    ]);
    expect(observed[0].lastRun?.id).toBeDefined();
  });

  it('shows the hours of the few runs there are when there are too few for a pattern', () => {
    const rows = buildRows(input({ sources: [SAAS], schedules: new Map(), observedTasks: datasetRuns('s1', [4], 2) }));
    const observed = rows.find((r) => r.mode === 'observed');
    expect(observed?.observed?.status).toBe('insufficient');
    expect(observed?.hours).toEqual([4]);
  });

  it('shows no hours for irregular observed rows', () => {
    const scattered = Array.from({ length: 24 }, (_, hour) => datasetRuns('s1', [hour], 1)[0]);
    const rows = buildRows(input({ sources: [SAAS], schedules: new Map(), observedTasks: scattered }));
    expect(rows.find((r) => r.mode === 'observed')).toMatchObject({ hours: [], observed: { status: 'irregular' } });
  });

  it('keeps one row per resource type and ignores account runs', () => {
    const named = (uniqueName: string, created: string) => ({
      id: uniqueName + created,
      type: 'QUARTZ',
      uniqueName,
      target: { id: 's1' },
      created,
      taskDefinitionSummary: { uniqueName: 'Resource Aggregation', parentName: 'Resource Aggregation' },
    });
    const account = {
      ...named('Cloud Account Aggregation', '2026-11-30T09:00:00Z'),
      taskDefinitionSummary: { parentName: 'Cloud Account Aggregation' },
    };
    const rows = buildRows(
      input({
        sources: [SAAS],
        schedules: new Map(),
        observedTasks: [
          named('Resource Aggregation - (azure:foundry)', '2026-11-29T03:00:00Z'),
          account,
          named(`Resource Aggregation - (azure:foundry) - ${'0f'.repeat(16)}`, '2026-11-30T08:00:00Z'),
          named('Resource Aggregation - (microsoft:agent365)', '2026-11-30T02:00:00Z'),
        ],
      }),
    ).filter((r) => r.mode === 'observed');
    expect(rows.map((r) => [r.key, r.lastRun?.created])).toEqual([
      ['s1:dataset:Resource Aggregation - (azure:foundry)', '2026-11-30T08:00:00Z'],
      ['s1:dataset:Resource Aggregation - (microsoft:agent365)', '2026-11-30T02:00:00Z'],
    ]);
  });
});

describe('buildHourBuckets', () => {
  it('counts configured and observed jobs separately for each of 24 hours', () => {
    const rows = buildRows(input({ observedTasks: datasetRuns('s1', [11, 22]) }));
    const buckets = buildHourBuckets(rows);
    expect(buckets).toHaveLength(24);
    expect(buckets[11]).toEqual({ hour: 11, configured: 1, observed: 1 });
    expect(buckets[22]).toEqual({ hour: 22, configured: 0, observed: 1 });
    expect(buckets[10].configured).toBe(1);
    expect(buckets[8].configured).toBe(1);
  });

  it('can count only schedules that run every day', () => {
    const rows = buildRows(input());
    expect(buildHourBuckets(rows)[8].configured).toBe(1);
    expect(buildHourBuckets(rows, { dailyOnly: true })[8].configured).toBe(0);
  });
});
