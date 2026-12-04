import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { UserCapabilities } from '@sailpoint/ui-plugin-sdk';
import { MessageService } from 'primeng/api';

import { AggregationApiService } from '../../api/aggregation-api.service';
import type { Source, SourceSchedule, TaskStatus } from '../../api/models';
import { ENTRA_DATASETS, ENTRA_ID, ENTRA_SCHEMAS, ENTRA_SOURCE, REAL_PAYLOAD, accountRun } from '../../api/task-status.testing';
import { SailpointPluginService } from '../../core/sailpoint-plugin.service';
import { activateTranslations, provideTranslateTesting } from '../../testing/i18n.testing';
import { pluginStub } from '../../testing/plugin-context.testing';
import { MonitorComponent } from './monitor.component';
import { MonitorDataService, type MonitorWarning } from './monitor-data.service';
import type { HistoryState, Loadable, SourceDetail } from './monitor-rows';

const NOW = Date.parse('2026-12-02T00:00:00Z');
const WORKDAY: Source = {
  id: 's1',
  name: 'Workday',
  connectionType: 'direct',
  status: 'SOURCE_STATE_HEALTHY',
  healthy: true,
  schemas: [{ name: 'account' }, { name: 'group' }],
};
const HR_FILE: Source = { id: 's2', name: 'HR File', connectionType: 'file' };

const loaded = <T>(value: T): Loadable<T> => ({ status: 'loaded', value });
const schedules = (...pairs: [SourceSchedule['type'], string][]) =>
  loaded(pairs.map(([type, cronExpression]) => ({ type, cronExpression })));

describe('MonitorComponent', () => {
  let data: ReturnType<typeof dataStub>;

  function dataStub() {
    return {
      sources: signal<readonly Source[]>([WORKDAY, HR_FILE, ENTRA_SOURCE]),
      details: signal<ReadonlyMap<string, SourceDetail>>(
        new Map<string, SourceDetail>([
          ['s1', { schedules: schedules(['ACCOUNT_AGGREGATION', '0 0 6 * * ?'], ['GROUP_AGGREGATION', '0 0 5,13,21 * * ?']) }],
          [
            ENTRA_ID,
            {
              schedules: schedules(['GROUP_AGGREGATION', '0 30 2 * * ?']),
              schemas: loaded(ENTRA_SCHEMAS),
              datasets: loaded(ENTRA_DATASETS),
            },
          ],
        ]),
      ),
      tasks: signal<readonly TaskStatus[]>(REAL_PAYLOAD),
      history: signal<HistoryState>('loaded'),
      startedDatasetRuns: signal<ReadonlyMap<string, string>>(new Map()),
      orgTimeZone: signal<string | null>('UTC'),
      clusterOffsets: signal<ReadonlyMap<string, number>>(new Map()),
      warnings: signal<ReadonlySet<MonitorWarning>>(new Set()),
      loading: signal(false),
      progress: signal({ done: 0, total: 0 }),
      error: signal<string | null>(null),
      loadedAt: signal(NOW),
      load: vi.fn().mockResolvedValue(undefined),
      applySchedule: vi.fn(),
      recordDatasetRun: vi.fn(),
    };
  }

  async function render(capabilities: Partial<UserCapabilities>) {
    TestBed.configureTestingModule({
      imports: [MonitorComponent],
      providers: [
        provideTranslateTesting(),
        MessageService,
        { provide: SailpointPluginService, useValue: pluginStub(capabilities) },
        { provide: MonitorDataService, useValue: data },
        { provide: AggregationApiService, useValue: { listRunningAggregations: vi.fn().mockResolvedValue([]) } },
      ],
    });
    await TestBed.compileComponents();
    activateTranslations();
    const fixture = TestBed.createComponent(MonitorComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const rows = () => Array.from(el.querySelectorAll<HTMLElement>('[data-testid="monitor-row"]'));
    const rowOf = (label: string) => rows().find((row) => row.querySelector('[data-testid="object-label"]')?.textContent?.trim() === label);
    const click = async (target: Element | null | undefined) => {
      (target as HTMLElement).click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    return {
      fixture,
      el,
      rows,
      rowOf,
      click,
      component: fixture.componentInstance,
      all: (selector: string) => el.querySelectorAll(selector),
    };
  }

  beforeEach(() => {
    data = dataStub();
  });

  it('shows no access, and loads nothing, for users who cannot list sources', async () => {
    const { el } = await render({ isHelpdesk: true });
    expect(el.querySelector('[data-testid="no-access"]')).not.toBeNull();
    expect(data.load).not.toHaveBeenCalled();
  });

  it('groups rows per source: accounts, each entitlement schema, then each dataset', async () => {
    const { el, rows, all } = await render({ isOrgAdmin: true });
    expect(data.load).toHaveBeenCalled();
    expect(Array.from(all('[data-testid="source-name"]')).map((n) => n.textContent?.trim())).toEqual(['Microsoft Entra', 'Workday']);
    expect(rows().map((r) => r.querySelector('[data-testid="object-label"]')?.textContent?.trim())).toEqual([
      'Accounts',
      'directoryRole',
      'group',
      'Agent 365',
      'App credentials',
      'Azure AI Foundry',
      'Key Vault',
      'Storage accounts',
      'Accounts',
      'group',
    ]);
    expect(el.textContent).not.toContain('HR File');
    expect(el.querySelectorAll('a').length).toBe(0);
  });

  it('shows the mode badges Scheduled, Unscheduled, Auto and Disabled', async () => {
    const { all } = await render({ isOrgAdmin: true });
    expect(all('[data-testid="mode-scheduled"]').length).toBe(4);
    expect(all('[data-testid="mode-unscheduled"]').length).toBe(1);
    expect(all('[data-testid="mode-auto"]').length).toBe(4);
    expect(all('[data-testid="mode-disabled"]').length).toBe(1);
  });

  it('shows friendly schedules, never raw cron', async () => {
    const { el } = await render({ isOrgAdmin: true });
    expect(el.textContent).toContain('Daily at 06:00');
    expect(el.textContent).toContain('Daily at 02:30');
    expect(el.textContent).toContain('Custom schedule');
    expect(el.textContent).not.toContain('0 0 5,13,21');
  });

  it('shows the source health from the source list', async () => {
    const { all } = await render({ isOrgAdmin: true });
    expect(all('[data-testid="health-healthy"]').length).toBe(2);
  });

  it('shares the entitlement schedule and last run across the schema rows', async () => {
    const { rowOf } = await render({ isOrgAdmin: true });
    for (const label of ['directoryRole', 'group']) {
      const row = rowOf(label)!;
      expect(row.querySelector('[data-testid="cron-text"]')?.textContent).toContain('Daily at 02:30');
      expect(row.textContent).toContain('12 objects');
      expect(row.textContent).toContain('shares the source');
    }
  });

  it('shows "No run found (90 days)" for a dataset that never ran, and "-" for missing counts', async () => {
    const { rowOf } = await render({ isOrgAdmin: true });
    const keyVault = rowOf('Key Vault')!;
    expect(keyVault.querySelector('[data-testid="no-run"]')?.textContent).toContain('No run found (90 days)');
    expect(keyVault.querySelector('[data-testid="object-count"]')?.textContent?.trim()).toBe('-');
    expect(keyVault.querySelector('[data-testid="typical-time"]')?.textContent?.trim()).toBe('-');
  });

  it('reads string totals and shows the typical time with its run count when there are few runs', async () => {
    const { rowOf } = await render({ isOrgAdmin: true });
    const foundry = rowOf('Azure AI Foundry')!;
    expect(foundry.querySelector('[data-testid="object-count"]')?.textContent?.trim()).toBe('121 objects');
    expect(foundry.querySelector('[data-testid="changes"]')?.textContent?.trim()).toBe('121 added, 0 changed');
    expect(foundry.querySelector('[data-testid="typical-time"]')?.textContent?.trim()).toBe('47 s (runs: 1)');
  });

  it('shows the median typical time once there are three runs', async () => {
    data.tasks.set([
      accountRun('a1', '2026-11-29T05:00:00Z', { target: { id: 's1' } }),
      accountRun('a2', '2026-11-30T05:00:00Z', { target: { id: 's1' } }),
      accountRun('a3', '2026-12-01T05:00:00Z', { target: { id: 's1' } }),
    ]);
    const { rows } = await render({ isOrgAdmin: true });
    const workdayAccounts = rows().at(-2)!;
    expect(workdayAccounts.querySelector('[data-testid="typical-time"]')?.textContent?.trim()).toBe('1 min 30 s');
  });

  it('offers Run on every account, entitlement and dataset row, and schedule editing for accounts and entitlements', async () => {
    const { all, rowOf } = await render({ isOrgAdmin: true });
    expect(all('[data-testid="run"]').length).toBe(10);
    expect(all('[data-testid="edit-schedule"]').length).toBe(5);
    expect(rowOf('Storage accounts')?.querySelector('[data-testid="run"]')).not.toBeNull();
    expect(rowOf('Key Vault')?.querySelector('[data-testid="edit-schedule"]')).toBeNull();
  });

  it('is read-only for users who cannot manage sources', async () => {
    const { rows, all } = await render({ isRoleSubadmin: true });
    expect(rows().length).toBe(10);
    expect(all('[data-testid="run"]').length).toBe(0);
    expect(all('[data-testid="edit-schedule"]').length).toBe(0);
  });

  it('names every entitlement schema in the Run confirmation', async () => {
    const { rowOf, click } = await render({ isOrgAdmin: true });
    await click(rowOf('group')?.querySelector('[data-testid="run"] button'));
    const text = document.body.querySelector('[data-testid="confirm-schemas"]')?.textContent;
    expect(text).toContain('all entitlement schemas of Microsoft Entra at once: directoryRole, group');
  });

  it('warns in the Run confirmation that a dataset is disabled', async () => {
    const { rowOf, click } = await render({ isOrgAdmin: true });
    await click(rowOf('Storage accounts')?.querySelector('[data-testid="run"] button'));
    expect(document.body.querySelector('[data-testid="confirm-body"]')?.textContent).toContain('Storage accounts');
    expect(document.body.querySelector('[data-testid="dataset-disabled"]')).not.toBeNull();
  });

  it('says the schedule is shared when editing an entitlement schema row', async () => {
    const { rowOf, click } = await render({ isOrgAdmin: true });
    await click(rowOf('directoryRole')?.querySelector('[data-testid="edit-schedule"] button'));
    expect(document.body.querySelector('[data-testid="shared-schedule"]')?.textContent).toContain(
      'shared by all entitlement schemas of Microsoft Entra (directoryRole, group)',
    );
  });

  it('shows Datasets unavailable for a source whose dataset list failed, keeping the rest', async () => {
    data.details.update((map) =>
      new Map(map).set(ENTRA_ID, { ...map.get(ENTRA_ID), datasets: { status: 'error', message: 'HTTP 404: not found' } }),
    );
    data.warnings.set(new Set<MonitorWarning>(['datasets']));
    const { el, rowOf } = await render({ isOrgAdmin: true });
    expect(el.querySelector('[data-testid="warning-datasets"]')).not.toBeNull();
    expect(rowOf('Datasets unavailable')).toBeDefined();
    expect(rowOf('Datasets unavailable')?.querySelector('[data-testid="run"]')).toBeNull();
    expect(rowOf('directoryRole')).toBeDefined();
    expect(rowOf('Accounts')).toBeDefined();
  });

  it('records a started dataset run and confirms it', async () => {
    const { fixture, component } = await render({ isOrgAdmin: true });
    const added: string[] = [];
    TestBed.inject(MessageService).messageObserver.subscribe((m) => added.push(String((Array.isArray(m) ? m[0] : m).summary)));
    const started = component as unknown as { trigger: { set(value: unknown): void; (): unknown }; onStarted(result: unknown): void };
    started.trigger.set({ source: ENTRA_SOURCE, action: 'dataset' });
    started.onStarted({
      source: ENTRA_SOURCE,
      started: { taskId: 't1', kind: 'dataset' },
      rowKey: `${ENTRA_ID}:dataset:azure:key-vault`,
      dataset: ENTRA_DATASETS[3],
    });
    fixture.detectChanges();
    expect(started.trigger()).toBeNull();
    expect(data.recordDatasetRun).toHaveBeenCalledWith(`${ENTRA_ID}:dataset:azure:key-vault`, 't1');
    expect(added).toEqual(['Key Vault started on Microsoft Entra.']);
  });

  it('shows the row count and filters by search, mode and the summary cards', async () => {
    const { el, rows, click, component, fixture } = await render({ isOrgAdmin: true });
    const count = () => el.querySelector('[data-testid="row-count"]')?.textContent?.trim();
    expect(count()).toBe('10 of 10 rows');
    (component as unknown as { search: { set(v: string): void } }).search.set('vault');
    fixture.detectChanges();
    expect(rows().length).toBe(1);
    expect(count()).toBe('1 of 10 rows');
    await click(el.querySelector('[data-testid="summary-no-run"]'));
    expect(count()).toBe('4 of 10 rows');
    await click(el.querySelector('[data-testid="summary-unscheduled"]'));
    expect(count()).toBe('1 of 10 rows');
    await click(el.querySelector('[data-testid="clear-filters"] button'));
    expect(count()).toBe('10 of 10 rows');
  });

  it('shows the display time zone and switches between tenant, local and UTC', async () => {
    data.orgTimeZone.set('America/Toronto');
    const { fixture, el, component } = await render({ isOrgAdmin: true });
    expect(el.querySelector('[data-testid="display-zone"]')?.textContent).toContain('America/Toronto');
    (component as unknown as { zoneMode: { set(v: string): void } }).zoneMode.set('utc');
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="display-zone"]')?.textContent).toContain('UTC');
  });

  it('warns and falls back to the local zone when the tenant time zone is unavailable', async () => {
    data.orgTimeZone.set(null);
    data.warnings.set(new Set<MonitorWarning>(['orgTimeZone', 'managedClusters']));
    const { el, rows } = await render({ isSourceAdmin: true });
    expect(el.querySelector('[data-testid="warning-orgTimeZone"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="warning-managedClusters"]')).not.toBeNull();
    expect(rows().length).toBe(10);
  });

  it('shows load progress while loading', async () => {
    data.loading.set(true);
    data.progress.set({ done: 3, total: 12 });
    const { el } = await render({ isOrgAdmin: true });
    expect(el.querySelector('[data-testid="progress"]')?.textContent).toContain('Loaded 3 of 12 requests');
  });

  it('filters the table to an hour clicked in the chart', async () => {
    const { el, rows, click } = await render({ isOrgAdmin: true });
    await click(el.querySelector('[data-testid="hour-6"]'));
    expect(rows().length).toBe(1);
    expect(el.textContent).toContain('Daily at 06:00');
    await click(el.querySelector('[data-testid="clear-hour"] button'));
    expect(rows().length).toBe(10);
  });

  it('refreshes on demand, bypassing the cache', async () => {
    const { fixture, el } = await render({ isOrgAdmin: true });
    (el.querySelector('[data-testid="refresh"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(data.load).toHaveBeenLastCalledWith(true);
  });
});
