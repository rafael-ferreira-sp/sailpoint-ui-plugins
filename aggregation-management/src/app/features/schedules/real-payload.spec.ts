import { TestBed } from '@angular/core/testing';

import { IscApiService } from '../../api/isc-api.service';
import type { Source } from '../../api/models';
import { ENTRA_ID, REAL_PAYLOAD } from '../../api/task-status.testing';
import { PermissionsService } from '../../core/permissions.service';
import { UTC_ZONE } from '../../shared/time-zone';
import { buildHourBuckets, buildRows, type ScheduleRow } from './schedule-rows';
import { SchedulesDataService } from './schedules-data.service';

const ENTRA: Source = { id: ENTRA_ID, name: 'Microsoft Entra', connectionType: 'direct', status: 'SOURCE_STATE_HEALTHY' };
const NOW = Date.parse('2026-12-02T00:00:00Z');

/** The real `AggregationApiService` and data service over a stubbed HTTP layer that answers with the real payload shapes. */
async function loadRows(sources: Source[]): Promise<{ rows: ScheduleRow[]; request: ReturnType<typeof vi.fn> }> {
  const request = vi.fn(async (key: string, _options?: unknown) => {
    switch (key) {
      case 'listSources':
        return { data: sources, totalCount: sources.length };
      case 'listTaskStatus':
        return { data: REAL_PAYLOAD };
      case 'getOrgConfig':
        return { data: { timeZone: 'UTC' } };
      default:
        return { data: [] };
    }
  });
  TestBed.configureTestingModule({
    providers: [
      { provide: IscApiService, useValue: { request } },
      { provide: PermissionsService, useValue: { can: () => true, recordDenied: () => false } },
    ],
  });
  const data = TestBed.inject(SchedulesDataService);
  await data.load();
  const rows = buildRows({
    sources: data.sources(),
    schedules: data.schedules(),
    lastRuns: data.lastRuns(),
    observedTasks: data.observedTasks(),
    zones: { orgTimeZone: data.orgTimeZone(), clusterOffsets: data.clusterOffsets() },
    display: UTC_ZONE,
    now: NOW,
  });
  return { rows, request };
}

describe('Scheduled aggregations with the real task-status payload', () => {
  it('reads task status once, unfiltered except paging and sort', async () => {
    const { request } = await loadRows([ENTRA]);
    const calls = request.mock.calls.filter((c) => c[0] === 'listTaskStatus');
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toEqual({ query: { limit: 250, offset: 0, sorters: '-created', filters: undefined } });
  });

  it('shows one resource row per source and resource type, from the newest run by created', async () => {
    const { rows } = await loadRows([ENTRA]);
    const resource = rows.filter((r) => r.kind === 'dataset');
    expect(resource.map((r) => [r.resourceType, r.mode, r.lastRun?.id])).toEqual([
      ['Resource Aggregation - (azure:entra-app-credentials)', 'observed', 'r-creds'],
      ['Resource Aggregation - (azure:foundry)', 'observed', 'r-foundry'],
      ['Resource Aggregation - (microsoft:agent365)', 'observed', 'r-agent-manual'],
    ]);
    expect(resource.every((r) => r.source.id === ENTRA_ID && r.sourceName === 'Microsoft Entra')).toBe(true);
  });

  it('puts a single resource run on the chart at its created hour', async () => {
    const { rows } = await loadRows([ENTRA]);
    const foundry = rows.find((r) => r.resourceType === 'Resource Aggregation - (azure:foundry)');
    expect(foundry?.observed).toMatchObject({ status: 'insufficient', samples: 1, hours: [7] });
    expect(foundry?.hours).toEqual([7]);
    const agent = rows.find((r) => r.resourceType === 'Resource Aggregation - (microsoft:agent365)');
    expect(agent?.hours).toEqual([7, 13]);
    const buckets = buildHourBuckets(rows);
    expect(buckets[7].observed).toBe(3);
    expect(buckets[13].observed).toBe(1);
  });

  it('keeps account and entitlement rows driven by the schedules, with last runs matched from the same list', async () => {
    const { rows } = await loadRows([ENTRA]);
    const account = rows.find((r) => r.kind === 'account');
    const entitlement = rows.find((r) => r.kind === 'entitlement');
    expect(account).toMatchObject({ mode: 'unscheduled' });
    expect(account?.lastRun?.id).toBe('6b1f2d3e4c5a4b6c9d0e1f2a3b4c5d6e');
    expect(entitlement?.lastRun?.id).toBe('g-1');
    expect(rows.filter((r) => r.mode === 'observed').every((r) => r.kind === 'dataset')).toBe(true);
  });

  it('still shows resource runs of a source the sources list did not return, from the task target', async () => {
    const { rows } = await loadRows([]);
    const resource = rows.filter((r) => r.kind === 'dataset');
    expect(resource).toHaveLength(3);
    expect(resource[0].source).toEqual({ id: ENTRA_ID, name: 'Microsoft Entra' });
    expect(rows.some((r) => r.kind === 'account')).toBe(false);
  });
});
