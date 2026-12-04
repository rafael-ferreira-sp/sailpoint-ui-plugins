import { TestBed } from '@angular/core/testing';

import { IscApiService } from '../../api/isc-api.service';
import type { Source } from '../../api/models';
import { ENTRA_DATASETS, ENTRA_ID, ENTRA_SCHEMAS, ENTRA_SOURCE, REAL_PAYLOAD } from '../../api/task-status.testing';
import { PermissionsService } from '../../core/permissions.service';
import { objectCount } from '../../shared/display';
import { UTC_ZONE } from '../../shared/time-zone';
import { MonitorDataService } from './monitor-data.service';
import { buildHourBuckets, buildRows, type MonitorRow } from './monitor-rows';

const NOW = Date.parse('2026-12-02T00:00:00Z');

/** The real `AggregationApiService` and data service over a stubbed HTTP layer that answers with the real payload shapes. */
async function loadRows(sources: Source[]): Promise<{ rows: MonitorRow[]; request: ReturnType<typeof vi.fn> }> {
  const request = vi.fn(async (key: string, _options?: unknown) => {
    switch (key) {
      case 'listSources':
        return { data: sources, totalCount: sources.length };
      case 'listTaskStatus':
        return { data: REAL_PAYLOAD };
      case 'getOrgConfig':
        return { data: { timeZone: 'UTC' } };
      case 'listSourceSchemas':
        return { data: ENTRA_SCHEMAS };
      case 'listSourceDatasets':
        return { data: ENTRA_DATASETS };
      default:
        return { data: [] };
    }
  });
  TestBed.configureTestingModule({
    providers: [
      { provide: IscApiService, useValue: { request } },
      { provide: PermissionsService, useValue: { can: () => true, recordDenied: () => false, isSourceSubadminOnly: () => false } },
    ],
  });
  const data = TestBed.inject(MonitorDataService);
  await data.load();
  const rows = buildRows({
    sources: data.sources(),
    details: data.details(),
    tasks: data.tasks(),
    history: data.history(),
    zones: { orgTimeZone: data.orgTimeZone(), clusterOffsets: data.clusterOffsets() },
    display: UTC_ZONE,
    now: NOW,
  });
  return { rows, request };
}

describe('Aggregation Monitor with the real task-status payload', () => {
  it('reads task status once, unfiltered except paging and sort', async () => {
    const { request } = await loadRows([ENTRA_SOURCE]);
    const calls = request.mock.calls.filter((c) => c[0] === 'listTaskStatus');
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toEqual({ query: { limit: 250, offset: 0, sorters: '-created', filters: undefined } });
  });

  it('builds the rows from the inventory: accounts, each group schema and each dataset', async () => {
    const { rows } = await loadRows([ENTRA_SOURCE]);
    expect(rows.map((r) => [r.kind, r.label, r.mode])).toEqual([
      ['account', 'account', 'unscheduled'],
      ['entitlement', 'directoryRole', 'unscheduled'],
      ['entitlement', 'group', 'unscheduled'],
      ['dataset', 'Agent 365', 'auto'],
      ['dataset', 'App credentials', 'auto'],
      ['dataset', 'Azure AI Foundry', 'auto'],
      ['dataset', 'Key Vault', 'auto'],
      ['dataset', 'Storage accounts', 'disabled'],
    ]);
    expect(rows.every((r) => r.sourceId === ENTRA_ID)).toBe(true);
  });

  it('matches last runs from the same list, with string totals read as numbers', async () => {
    const { rows } = await loadRows([ENTRA_SOURCE]);
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r]));
    expect(byLabel['account'].lastRun?.id).toBe('6b1f2d3e4c5a4b6c9d0e1f2a3b4c5d6e');
    expect(byLabel['group'].lastRun?.id).toBe('g-1');
    expect(byLabel['directoryRole'].lastRun?.id).toBe('g-1');
    const foundry = byLabel['Azure AI Foundry'];
    expect(foundry.lastRun?.attributes?.['total']).toBe('121');
    expect(objectCount(foundry.lastRun!)).toBe(121);
    expect(foundry.typical).toMatchObject({ medianMs: 47_000, samples: 1 });
    expect(byLabel['Key Vault'].runState).toBe('none');
  });

  it('puts the auto datasets on the chart at their created hours', async () => {
    const { rows } = await loadRows([ENTRA_SOURCE]);
    const foundry = rows.find((r) => r.label === 'Azure AI Foundry');
    expect(foundry?.observed).toMatchObject({ status: 'insufficient', samples: 1, hours: [7] });
    expect(rows.find((r) => r.label === 'Agent 365')?.hours).toEqual([7, 13]);
    const buckets = buildHourBuckets(rows);
    expect(buckets[7].observed).toBe(3);
    expect(buckets[13].observed).toBe(1);
  });

  it('shows nothing for a source the sources list did not return', async () => {
    const { rows } = await loadRows([]);
    expect(rows).toEqual([]);
  });
});
