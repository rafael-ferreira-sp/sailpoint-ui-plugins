import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { UserCapabilities } from '@sailpoint/ui-plugin-sdk';
import { MessageService } from 'primeng/api';

import { AggregationApiService } from '../../api/aggregation-api.service';
import type { Source, TaskStatus } from '../../api/models';
import { SailpointPluginService } from '../../core/sailpoint-plugin.service';
import { activateTranslations, provideTranslateTesting } from '../../testing/i18n.testing';
import { pluginStub } from '../../testing/plugin-context.testing';
import type { LastRuns, SchedulesState } from './schedule-rows';
import { SchedulesComponent } from './schedules.component';
import { SchedulesDataService, type ScheduleWarning } from './schedules-data.service';

const NOW = Date.UTC(2026, 0, 15, 12);
const WORKDAY: Source = { id: 's1', name: 'Workday', connectionType: 'direct', status: 'SOURCE_STATE_HEALTHY', healthy: true };
const HR_FILE: Source = { id: 's2', name: 'HR File', connectionType: 'file' };

function datasetRuns(): TaskStatus[] {
  return Array.from({ length: 8 }, (_, i) => ({
    id: `d${i}`,
    type: 'QUARTZ',
    launcher: 'SYSTEM',
    target: { id: 's1' },
    taskDefinitionSummary: { uniqueName: 'Resource Aggregation 1', parentName: 'Resource Aggregation' },
    completionStatus: 'SUCCESS' as const,
    created: new Date(NOW - (i + 1) * 86_400_000 + 4 * 3_600_000).toISOString(),
  }));
}

describe('SchedulesComponent', () => {
  let data: ReturnType<typeof dataStub>;

  function dataStub() {
    const schedules: Record<string, SchedulesState> = {
      s1: {
        status: 'loaded',
        schedules: [
          { type: 'ACCOUNT_AGGREGATION', cronExpression: '0 0 6 * * ?' },
          { type: 'GROUP_AGGREGATION', cronExpression: '0 0 5,13,21 * * ?' },
        ],
      },
    };
    const lastRuns: Record<string, LastRuns> = {
      s1: { account: { id: 'a1', completionStatus: 'SUCCESS', completed: '2026-01-15T06:05:00Z', attributes: { total: 1200 } } },
    };
    return {
      sources: signal<readonly Source[]>([WORKDAY, HR_FILE]),
      schedules: signal(new Map(Object.entries(schedules))),
      lastRuns: signal(new Map(Object.entries(lastRuns))),
      observedTasks: signal<readonly TaskStatus[]>(datasetRuns()),
      orgTimeZone: signal<string | null>('America/Toronto'),
      clusterOffsets: signal<ReadonlyMap<string, number>>(new Map()),
      warnings: signal<ReadonlySet<ScheduleWarning>>(new Set()),
      loading: signal(false),
      progress: signal({ done: 0, total: 0 }),
      error: signal<string | null>(null),
      loadedAt: signal(NOW),
      load: vi.fn().mockResolvedValue(undefined),
      applySchedule: vi.fn(),
    };
  }

  async function render(capabilities: Partial<UserCapabilities>) {
    TestBed.configureTestingModule({
      imports: [SchedulesComponent],
      providers: [
        provideTranslateTesting(),
        MessageService,
        { provide: SailpointPluginService, useValue: pluginStub(capabilities) },
        { provide: SchedulesDataService, useValue: data },
        { provide: AggregationApiService, useValue: { listRunningAggregations: vi.fn().mockResolvedValue([]) } },
      ],
    });
    await TestBed.compileComponents();
    activateTranslations();
    const fixture = TestBed.createComponent(SchedulesComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, component: fixture.componentInstance, all: (selector: string) => el.querySelectorAll(selector) };
  }

  beforeEach(() => {
    data = dataStub();
  });

  it('shows no access, and loads nothing, for users who cannot list sources', async () => {
    const { el } = await render({ isHelpdesk: true });
    expect(el.querySelector('[data-testid="no-access"]')).not.toBeNull();
    expect(data.load).not.toHaveBeenCalled();
  });

  it('lists scheduled and observed rows with the right flags, skipping file sources', async () => {
    const { el, all } = await render({ isOrgAdmin: true });
    expect(data.load).toHaveBeenCalled();
    expect(all('[data-testid="schedule-row"]').length).toBe(3);
    expect(all('[data-testid="mode-scheduled"]').length).toBe(2);
    expect(all('[data-testid="mode-observed"]').length).toBe(1);
    expect(el.textContent).not.toContain('HR File');
    expect(el.textContent).toContain('Daily at 06:00');
    expect(el.textContent).toContain('Custom schedule');
    expect(el.textContent).not.toContain('0 0 5,13,21');
    expect(el.textContent).toContain('Typically around 11:00');
  });

  it('shows the object count, or "-" when a run reports none', async () => {
    const { all } = await render({ isOrgAdmin: true });
    const counts = Array.from(all('[data-testid="object-count"]')).map((c) => c.textContent?.trim());
    expect(counts).toEqual(['1,200 objects', '-']);
  });

  it('shows real resource runs per resource type with their count, created time and running status', async () => {
    const resource = (id: string, uniqueName: string, created: string, extra: Partial<TaskStatus> = {}): TaskStatus => ({
      id,
      type: 'QUARTZ',
      uniqueName,
      parentName: null,
      launcher: 'cloudadmin',
      launched: null,
      target: { type: 'APPLICATION', id: 's1', name: 'Workday' },
      created,
      completed: created,
      completionStatus: 'SUCCESS',
      returns: [],
      attributes: { total: '121', actual_added: '121' },
      taskDefinitionSummary: { uniqueName: 'Resource Aggregation', parentName: 'Resource Aggregation' },
      ...extra,
    });
    data.observedTasks.set([
      resource('r1', 'Resource Aggregation - (azure:foundry)', '2026-01-14T09:00:00Z'),
      resource('r2', 'Resource Aggregation - (microsoft:agent365) - 32111e4cd1ff423dad631dce42fc78cc', '2026-01-14T10:00:00Z', {
        completionStatus: null,
        completed: null,
      }),
    ]);
    const { all } = await render({ isOrgAdmin: true });
    const observed = Array.from(all('[data-testid="schedule-row"]')).filter((row) => row.querySelector('[data-testid="mode-observed"]'));
    expect(observed.map((row) => row.querySelector('[data-testid="kind"]')?.textContent?.trim())).toEqual([
      'Resource (azure:foundry)',
      'Resource (microsoft:agent365)',
    ]);
    expect(observed[0].textContent).toContain('121 objects');
    expect(observed[0].textContent).toContain('Seen at 04:00');
    expect(observed[1].textContent).toContain('Running');
  });

  it('offers Start only for account and entitlement rows, and schedule editing only for those', async () => {
    const { all } = await render({ isOrgAdmin: true });
    expect(all('[data-testid="start-aggregation"]').length).toBe(2);
    expect(all('[data-testid="edit-schedule"]').length).toBe(2);
    const observedRow = Array.from(all('[data-testid="schedule-row"]')).find((row) => row.querySelector('[data-testid="mode-observed"]'));
    expect(observedRow?.querySelector('[data-testid="start-aggregation"]')).toBeNull();
    expect(observedRow?.querySelector('[data-testid="edit-schedule"]')).toBeNull();
  });

  it('is read-only for users who cannot manage sources', async () => {
    const { all } = await render({ isRoleSubadmin: true });
    expect(all('[data-testid="schedule-row"]').length).toBe(3);
    expect(all('[data-testid="start-aggregation"]').length).toBe(0);
    expect(all('[data-testid="edit-schedule"]').length).toBe(0);
  });

  it('shows source names as plain text, with no links to removed pages', async () => {
    const { el, all } = await render({ isOrgAdmin: true });
    expect(el.querySelectorAll('a').length).toBe(0);
    const names = Array.from(all('[data-testid="source-name"]')).map((n) => n.textContent?.trim());
    expect(names).toEqual(['Workday', 'Workday', 'Workday']);
  });

  it('stays on the page with a confirmation message after an aggregation starts', async () => {
    const { fixture, component } = await render({ isOrgAdmin: true });
    const messages = TestBed.inject(MessageService);
    const added: string[] = [];
    messages.messageObserver.subscribe((m) => added.push(String((Array.isArray(m) ? m[0] : m).summary)));
    const started = component as unknown as {
      trigger: { set(value: unknown): void; (): unknown };
      onStarted(result: unknown): void;
    };
    started.trigger.set({ source: WORKDAY, action: 'account' });
    started.onStarted({ source: WORKDAY, started: { taskId: 't1', kind: 'account' } });
    fixture.detectChanges();
    expect(started.trigger()).toBeNull();
    expect(added).toEqual(['Account aggregation started on Workday.']);
  });

  it('opens the confirmation pop-up before starting an aggregation', async () => {
    const { fixture, all } = await render({ isOrgAdmin: true });
    (all('[data-testid="start-aggregation"] button')[0] as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(document.body.textContent).toContain('Start an account aggregation on Workday?');
  });

  it('shows the display time zone and switches between tenant, local and UTC', async () => {
    const { fixture, el, component } = await render({ isOrgAdmin: true });
    expect(el.querySelector('[data-testid="display-zone"]')?.textContent).toContain('America/Toronto');
    (component as unknown as { zoneMode: { set(v: string): void } }).zoneMode.set('utc');
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="display-zone"]')?.textContent).toContain('UTC');
  });

  it('warns and falls back to the local zone when the tenant time zone is unavailable', async () => {
    data.orgTimeZone.set(null);
    data.warnings.set(new Set<ScheduleWarning>(['orgTimeZone', 'managedClusters']));
    const { el } = await render({ isSourceAdmin: true });
    expect(el.querySelector('[data-testid="warning-orgTimeZone"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="warning-managedClusters"]')).not.toBeNull();
    expect(el.querySelectorAll('[data-testid="schedule-row"]').length).toBe(3);
  });

  it('shows load progress while loading', async () => {
    data.loading.set(true);
    data.progress.set({ done: 3, total: 12 });
    const { el } = await render({ isOrgAdmin: true });
    expect(el.querySelector('[data-testid="progress"]')?.textContent).toContain('Loaded 3 of 12 requests');
  });

  it('filters the table to an hour clicked in the chart', async () => {
    const { fixture, el, all } = await render({ isOrgAdmin: true });
    // Workday account runs at 06:00 Toronto time = 11:00 UTC; shown in Toronto time it is hour 6.
    (el.querySelector('[data-testid="hour-6"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(all('[data-testid="schedule-row"]').length).toBe(1);
    expect(el.textContent).toContain('Daily at 06:00');
    (el.querySelector('[data-testid="clear-hour"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(all('[data-testid="schedule-row"]').length).toBe(3);
  });

  it('refreshes on demand, bypassing the cache', async () => {
    const { fixture, el } = await render({ isOrgAdmin: true });
    (el.querySelector('[data-testid="refresh"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(data.load).toHaveBeenLastCalledWith(true);
  });
});
