import type { Source, SourceSchedule, TaskStatus } from '../../api/models';
import { ENTRA_DATASETS, ENTRA_ID, ENTRA_SCHEMAS, ENTRA_SOURCE, REAL_PAYLOAD, resourceRun } from '../../api/task-status.testing';
import { UTC_ZONE, ianaZone } from '../../shared/time-zone';
import {
  NOT_PERMITTED,
  aggregatableSchemas,
  buildHourBuckets,
  buildRows,
  datasetKey,
  executionZoneFor,
  isMonitored,
  latestRunsBySource,
  type BuildRowsInput,
  type Loadable,
  type SourceDetail,
} from './monitor-rows';

const NOW = Date.UTC(2026, 0, 15, 12);
const DAY = 86_400_000;
const ENTRA_NOW = Date.parse('2026-12-01T14:00:00Z');

const SAAS: Source = { id: 's1', name: 'Workday', connectionType: 'direct', status: 'SOURCE_STATE_HEALTHY', healthy: true };
const VA: Source = {
  id: 's2',
  name: 'AD',
  connectionType: 'direct',
  cluster: { id: 'c1', name: 'VA' },
  status: 'SOURCE_STATE_ERROR_VA',
  schemas: [{ name: 'account' }, { name: 'group' }],
};
const FILE: Source = { id: 's3', name: 'HR File', connectionType: 'file' };
const NO_AGG: Source = { id: 's4', name: 'Disabled', connectionType: 'direct', features: ['NO_AGGREGATION'] };

const loaded = <T>(value: T): Loadable<T> => ({ status: 'loaded', value });
const schedules = (...pairs: [string, string][]): Loadable<readonly SourceSchedule[]> =>
  loaded(pairs.map(([type, cronExpression]) => ({ type: type as SourceSchedule['type'], cronExpression })));

function input(overrides: Partial<BuildRowsInput> = {}): BuildRowsInput {
  return {
    sources: [SAAS, VA, FILE, NO_AGG],
    details: new Map<string, SourceDetail>([
      ['s1', { schedules: schedules(['ACCOUNT_AGGREGATION', '0 0 6 * * ?']) }],
      ['s2', { schedules: schedules(['ACCOUNT_AGGREGATION', '0 0 5,13,21 * * ?'], ['GROUP_AGGREGATION', '0 30 3 ? * 2']) }],
    ]),
    tasks: [],
    history: 'loaded',
    zones: { orgTimeZone: 'America/Toronto', clusterOffsets: new Map([['c1', -300]]) },
    display: UTC_ZONE,
    now: NOW,
    ...overrides,
  };
}

function entraInput(detail: SourceDetail, overrides: Partial<BuildRowsInput> = {}): BuildRowsInput {
  return input({
    sources: [ENTRA_SOURCE],
    details: new Map([[ENTRA_ID, detail]]),
    tasks: REAL_PAYLOAD,
    now: ENTRA_NOW,
    ...overrides,
  });
}

const ENTRA_DETAIL: SourceDetail = {
  schedules: schedules(['GROUP_AGGREGATION', '0 30 2 * * ?']),
  schemas: loaded(ENTRA_SCHEMAS),
  datasets: loaded(ENTRA_DATASETS),
};

function datasetRuns(sourceId: string, token: string, hours: number[], days = 10): TaskStatus[] {
  const tasks: TaskStatus[] = [];
  for (let day = 1; day <= days; day++) {
    for (const hour of hours) {
      const base = new Date(NOW - day * DAY);
      const at = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hour, 1)).toISOString();
      tasks.push(resourceRun(`${sourceId}-${day}-${hour}`, `Resource Aggregation - (${token})`, at, { target: { id: sourceId } }));
    }
  }
  return tasks;
}

describe('isMonitored', () => {
  it('skips file sources and sources that do not aggregate', () => {
    expect([SAAS, VA, FILE, NO_AGG].filter(isMonitored).map((s) => s.id)).toEqual(['s1', 's2']);
  });
});

describe('latestRunsBySource', () => {
  it('keeps the newest task per source, matched on target.id then target.name', () => {
    const sources: Source[] = [
      { id: 's1', name: 'Workday' },
      { id: 's2', name: 'Okta' },
    ];
    const tasks = [
      { id: 'b', created: '2026-01-01T00:00:00Z', target: { id: 's1' } },
      { id: 'a', created: '2026-01-02T00:00:00Z', target: { id: 's1' } },
      { id: 'c', created: '2026-01-01T00:00:00Z', target: { name: 'Okta' } },
      { id: 'd', target: { id: 'unknown', name: 'Nope' } },
    ] as TaskStatus[];
    expect([...latestRunsBySource(sources, tasks)].map(([id, task]) => [id, task.id])).toEqual([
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
  });
});

describe('aggregatableSchemas', () => {
  it('takes the group schemas the account schema points to, not dataset resource schemas', () => {
    expect(aggregatableSchemas(ENTRA_SOURCE, loaded(ENTRA_SCHEMAS))).toEqual({ account: 'account', groups: ['directoryRole', 'group'] });
  });

  it('falls back to a schema named group when the account schema points to none', () => {
    const schemas = [
      { id: 'a', name: 'account' },
      { id: 'g', name: 'group' },
      { id: 'x', name: 'foundry' },
    ];
    expect(aggregatableSchemas(SAAS, loaded(schemas))).toEqual({ account: 'account', groups: ['group'] });
  });

  it('uses the source list references until the schemas load', () => {
    expect(aggregatableSchemas(VA, undefined)).toEqual({ account: 'account', groups: ['group'] });
    expect(aggregatableSchemas(SAAS, { status: 'pending' })).toEqual({ account: 'account', groups: [] });
  });
});

describe('buildRows', () => {
  it('builds an accounts row and one row per group schema for monitored sources only', () => {
    expect(buildRows(input()).map((r) => [r.sourceName, r.kind, r.label, r.mode])).toEqual([
      ['AD', 'account', 'account', 'scheduled'],
      ['AD', 'entitlement', 'group', 'scheduled'],
      ['Workday', 'account', 'account', 'scheduled'],
    ]);
  });

  it('converts scheduled hours from each source zone into the display zone', () => {
    const byKey = Object.fromEntries(buildRows(input()).map((r) => [r.key, r.hours]));
    expect(byKey['s1:account:account']).toEqual([11]);
    expect(byKey['s2:account:account']).toEqual([2, 10, 18]);
    expect(buildRows(input({ display: ianaZone('America/Toronto') })).find((r) => r.key === 's1:account:account')?.hours).toEqual([6]);
  });

  it('shows a row with no schedule as Unscheduled', () => {
    const rows = buildRows(input({ sources: [SAAS], details: new Map([['s1', { schedules: schedules() }]]) }));
    expect(rows).toEqual([expect.objectContaining({ kind: 'account', mode: 'unscheduled', hours: [] })]);
  });

  it('marks rows whose schedules are still loading or failed, without a mode', () => {
    const rows = buildRows(
      input({ sources: [SAAS, VA], details: new Map([['s2', { schedules: { status: 'error', message: 'HTTP 500' } }]]) }),
    );
    expect(rows.map((r) => [r.key, r.scheduleState, r.scheduleError, r.mode])).toEqual([
      ['s2:account:account', 'error', 'HTTP 500', undefined],
      ['s2:entitlement:group', 'error', 'HTTP 500', undefined],
      ['s1:account:account', 'pending', undefined, undefined],
    ]);
  });

  it('treats a cron that matches no preset as custom but still plots its hours', () => {
    const row = buildRows(input()).find((r) => r.key === 's2:account:account');
    expect(row?.description).toEqual({ kind: 'custom', cron: '0 0 5,13,21 * * ?' });
    expect(row?.hours).toHaveLength(3);
  });

  it('keeps an unparseable cron as custom with no hours', () => {
    const rows = buildRows(
      input({ sources: [SAAS], details: new Map([['s1', { schedules: schedules(['ACCOUNT_AGGREGATION', '0 0 3 L * ?']) }]]) }),
    );
    expect(rows[0]).toMatchObject({ mode: 'scheduled', hours: [], description: { kind: 'custom' } });
  });

  describe('shared entitlement schedule', () => {
    const entitlementRows = () => buildRows(entraInput(ENTRA_DETAIL)).filter((r) => r.kind === 'entitlement');

    it('gives every group schema its own row with the source schedule and last run', () => {
      const rows = entitlementRows();
      expect(rows.map((r) => r.label)).toEqual(['directoryRole', 'group']);
      for (const row of rows) {
        expect(row).toMatchObject({ mode: 'scheduled', cron: '0 30 2 * * ?', runState: 'found', groupSchemas: ['directoryRole', 'group'] });
        expect(row.lastRun?.id).toBe('g-1');
      }
    });

    it('counts the shared schedule once in the chart', () => {
      const rows = entitlementRows();
      expect(rows.map((r) => r.inChart)).toEqual([true, false]);
      expect(rows[0].hours).toEqual([7]);
      expect(buildHourBuckets(rows)[7].configured).toBe(1);
    });

    it('falls back to the source list references when the schemas fail', () => {
      const rows = buildRows(entraInput({ ...ENTRA_DETAIL, schemas: { status: 'error', message: 'HTTP 403' } }));
      expect(rows.filter((r) => r.kind === 'entitlement').map((r) => r.label)).toEqual(['group']);
    });

    it('shows one unnamed entitlements row when schemas fail, no reference names a group, but there is a schedule', () => {
      const failed = { status: 'error', message: 'x' } as const;
      const withSchedule = buildRows(
        input({
          sources: [SAAS],
          details: new Map([['s1', { schedules: schedules(['GROUP_AGGREGATION', '0 0 1 * * ?']), schemas: failed }]]),
        }),
      );
      expect(withSchedule.map((r) => [r.kind, r.label])).toEqual([
        ['account', 'account'],
        ['entitlement', ''],
      ]);
      const quiet = buildRows(input({ sources: [SAAS], details: new Map([['s1', { schedules: schedules(), schemas: failed }]]) }));
      expect(quiet.map((r) => r.kind)).toEqual(['account']);
    });
  });

  describe('datasets', () => {
    const datasetRows = (detail: SourceDetail = ENTRA_DETAIL, overrides: Partial<BuildRowsInput> = {}) =>
      buildRows(entraInput(detail, overrides)).filter((r) => r.kind === 'dataset');

    it('lists every dataset, Auto when aggregation is enabled and Disabled otherwise', () => {
      expect(datasetRows().map((r) => [r.label, r.detail, r.mode])).toEqual([
        ['Agent 365', 'microsoft:agent365', 'auto'],
        ['App credentials', 'ds-creds', 'auto'],
        ['Azure AI Foundry', 'azure:foundry', 'auto'],
        ['Key Vault', 'azure:key-vault', 'auto'],
        ['Storage accounts', 'azure:storage', 'disabled'],
      ]);
    });

    it('matches runs on the dataset id or a resource id, including manual runs', () => {
      const byId = Object.fromEntries(datasetRows().map((r) => [r.detail, r.lastRun?.id]));
      expect(byId).toEqual({
        'microsoft:agent365': 'r-agent-manual',
        'ds-creds': 'r-creds',
        'azure:foundry': 'r-foundry',
        'azure:key-vault': undefined,
        'azure:storage': undefined,
      });
    });

    it('shows a dataset with no run in the 90 days of history as no run found', () => {
      const keyVault = datasetRows().find((r) => r.detail === 'azure:key-vault');
      expect(keyVault).toMatchObject({ runState: 'none', resources: [] });
      expect(keyVault?.typical).toBeUndefined();
      expect(datasetRows(ENTRA_DETAIL, { history: 'unavailable' }).find((r) => r.detail === 'azure:key-vault')?.runState).toBe('unknown');
    });

    it('keeps disabled datasets out of the chart', () => {
      expect(datasetRows().find((r) => r.mode === 'disabled')).toMatchObject({ hours: [], inChart: false });
    });

    it('matches a run started from the plugin by its task id', () => {
      const run = resourceRun('started-1', 'Resource Aggregation - (something:else)', '2026-12-01T13:00:00Z');
      const started = new Map([[datasetKey(ENTRA_ID, 'azure:key-vault'), 'started-1']]);
      const rows = datasetRows(ENTRA_DETAIL, { tasks: [...REAL_PAYLOAD, run], startedDatasetRuns: started });
      expect(rows.find((r) => r.detail === 'azure:key-vault')?.lastRun?.id).toBe('started-1');
      expect(rows.some((r) => r.unmatched)).toBe(false);
    });

    it('adds no dataset rows while the list loads', () => {
      expect(datasetRows({ ...ENTRA_DETAIL, datasets: { status: 'pending' } })).toEqual([]);
    });

    it('shows Datasets unavailable when the list fails, keeping the other rows and the runs it saw', () => {
      const rows = buildRows(entraInput({ ...ENTRA_DETAIL, datasets: { status: 'error', message: 'HTTP 404' } }));
      expect(rows.filter((r) => r.kind !== 'dataset').map((r) => r.kind)).toEqual(['account', 'entitlement', 'entitlement']);
      const datasets = rows.filter((r) => r.kind === 'dataset');
      expect(datasets[0]).toMatchObject({ datasetsUnavailable: true, scheduleError: 'HTTP 404', inChart: false });
      expect(datasets.slice(1).map((r) => [r.label, r.unmatched])).toEqual([
        ['azure:entra-app-credentials', true],
        ['azure:foundry', true],
        ['microsoft:agent365', true],
      ]);
    });

    it('adds no placeholder when the user may not read datasets', () => {
      expect(
        datasetRows({ ...ENTRA_DETAIL, datasets: { status: 'error', message: NOT_PERMITTED } }).some((r) => r.datasetsUnavailable),
      ).toBe(false);
    });

    it('lists runs of datasets missing from the list as seen in history', () => {
      const rows = datasetRows({ ...ENTRA_DETAIL, datasets: loaded(ENTRA_DATASETS.slice(2)) });
      expect(rows.filter((r) => r.unmatched).map((r) => [r.key, r.lastRun?.id])).toEqual([
        [`${ENTRA_ID}:dataset:seen:azure:entra-app-credentials`, 'r-creds'],
        [`${ENTRA_ID}:dataset:seen:azure:foundry`, 'r-foundry'],
      ]);
    });

    it('plots the hours an Auto dataset typically runs', () => {
      const source: Source = { ...SAAS, schemas: [] };
      const rows = buildRows(
        input({
          sources: [source],
          details: new Map([
            ['s1', { schedules: schedules(), datasets: loaded([{ id: 'x:res', name: 'Res', aggregationEnabled: true }]) }],
          ]),
          tasks: datasetRuns('s1', 'x:res', [4, 16]),
        }),
      );
      expect(rows.find((r) => r.kind === 'dataset')).toMatchObject({ mode: 'auto', hours: [4, 16], observed: { status: 'regular' } });
    });
  });
});

describe('buildHourBuckets', () => {
  it('counts scheduled and auto rows separately for each of 24 hours', () => {
    const rows = buildRows(
      input({
        details: new Map([
          [
            's1',
            { schedules: schedules(['ACCOUNT_AGGREGATION', '0 0 6 * * ?']), datasets: loaded([{ id: 'x:res', aggregationEnabled: true }]) },
          ],
        ]),
        tasks: datasetRuns('s1', 'x:res', [11, 22]),
      }),
    );
    const buckets = buildHourBuckets(rows);
    expect(buckets).toHaveLength(24);
    expect(buckets[11]).toEqual({ hour: 11, configured: 1, observed: 1 });
    expect(buckets[22]).toEqual({ hour: 22, configured: 0, observed: 1 });
  });

  it('can count only schedules that run every day', () => {
    const rows = buildRows(input());
    expect(buildHourBuckets(rows)[8].configured).toBe(1);
    expect(buildHourBuckets(rows, { dailyOnly: true })[8].configured).toBe(0);
  });
});
