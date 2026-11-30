import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import type { UserCapabilities } from '@sailpoint/ui-plugin-sdk';

import en from '../../../../public/i18n/en.json';
import { AggregationApiService } from '../../api/aggregation-api.service';
import { IscApiError } from '../../api/isc-api-error';
import type { TaskStatus } from '../../api/models';
import { SailpointPluginService } from '../../core/sailpoint-plugin.service';
import { activateTranslations, provideTranslateTesting } from '../../testing/i18n.testing';
import { pluginStub } from '../../testing/plugin-context.testing';
import { TaskMonitorComponent, percent } from './task-monitor.component';

const notFound = (endpoint: string) => new IscApiError({ status: 404, endpoint, method: 'GET', url: '/x', body: null });

const RUNNING: TaskStatus = { id: 't-1', type: 'QUARTZ', created: '2026-11-30T10:00:00Z', completionStatus: null, completed: null };
const FINISHED: TaskStatus = {
  ...RUNNING,
  completed: '2026-11-30T10:03:12Z',
  completionStatus: 'SUCCESS',
  returns: [{ displayLabel: 'Created', attributeName: 'created' }],
  attributes: { created: 4 },
  messages: [
    { type: 'INFO', localizedText: { message: 'Aggregation finished' } },
    { type: 'ERROR', localizedText: { message: 'Row 7 skipped' } },
  ],
};

describe('percent', () => {
  it('rounds, caps and ignores unknown totals', () => {
    expect(percent(1, 3)).toBe(33);
    expect(percent(5, 4)).toBe(100);
    expect(percent(1, 0)).toBeNull();
    expect(percent(undefined, 10)).toBeNull();
  });
});

describe('TaskMonitorComponent', () => {
  let api: { getTaskStatus: ReturnType<typeof vi.fn>; getAccountAggregationStatus: ReturnType<typeof vi.fn> };

  async function render(kind: 'account' | 'entitlement', capabilities: Partial<UserCapabilities> = { isSourceAdmin: true }) {
    TestBed.configureTestingModule({
      imports: [TaskMonitorComponent],
      providers: [
        provideRouter([]),
        provideTranslateTesting(),
        { provide: SailpointPluginService, useValue: pluginStub(capabilities) },
        { provide: AggregationApiService, useValue: api },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: convertToParamMap({ id: 't-1' }),
              queryParamMap: convertToParamMap({ kind, sourceId: 's1', sourceName: 'Active Directory' }),
            },
          },
        },
      ],
    });
    await TestBed.compileComponents();
    activateTranslations();
    const fixture = TestBed.createComponent(TaskMonitorComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, component: fixture.componentInstance };
  }

  beforeEach(() => {
    api = {
      getTaskStatus: vi.fn().mockResolvedValue(RUNNING),
      getAccountAggregationStatus: vi.fn().mockResolvedValue({ status: 'STARTED', start: '2026-11-30T10:00:00Z' }),
    };
  });

  it('keeps polling while the task runs and shows account progress', async () => {
    api.getAccountAggregationStatus.mockResolvedValue({ status: 'ACCOUNTS_COLLECTED', totalAccounts: 200, processedAccounts: 50 });
    const { el, fixture, component } = await render('account');

    await expect(component.tick()).resolves.toBe(false);
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="aggregation-detail"]')?.textContent).toContain('50 / 200');
    expect(el.textContent).toContain(en.monitor.polling);
    expect(api.getTaskStatus).toHaveBeenCalledWith('t-1');
  });

  it('stops at a terminal task status and shows results and sorted messages', async () => {
    api.getTaskStatus.mockResolvedValue(FINISHED);
    api.getAccountAggregationStatus.mockResolvedValue({ status: 'COMPLETED' });
    const { el, fixture, component } = await render('account');
    await expect(component.tick()).resolves.toBe(true);
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="task-status"]')?.textContent).toContain('Success');
    expect(el.querySelector('[data-testid="results"]')?.textContent).toContain('created');
    expect(el.querySelector('[data-testid="elapsed"]')?.textContent?.trim()).toBe('3m 12s');
    expect(el.textContent).toContain(en.monitor.stopped);
    const messages = Array.from(el.querySelectorAll('.monitor__message')).map((li) => li.textContent?.trim());
    expect(messages[0]).toContain('Row 7 skipped');
  });

  it('falls back to task status once the detailed status expires (404)', async () => {
    api.getAccountAggregationStatus.mockRejectedValue(notFound('getAccountAggregationStatus'));
    const { el, fixture, component } = await render('account');
    await component.tick();
    fixture.detectChanges();

    expect(api.getAccountAggregationStatus).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[data-testid="aggregation-detail"]')).toBeNull();
    expect(api.getTaskStatus.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('never calls the account-only status endpoint for entitlement aggregations', async () => {
    await render('entitlement');
    expect(api.getAccountAggregationStatus).not.toHaveBeenCalled();
    expect(api.getTaskStatus).toHaveBeenCalled();
  });

  it('waits for a just-started task that task-status does not know yet', async () => {
    api.getTaskStatus.mockRejectedValue(notFound('getTaskStatus'));
    const { el, fixture, component } = await render('entitlement');
    await expect(component.tick()).resolves.toBe(false);
    fixture.detectChanges();
    expect(el.textContent).toContain(en.monitor.waiting);
  });

  it('tells help desk users that detailed progress is unavailable', async () => {
    const { el } = await render('account', { isHelpdesk: true });
    expect(api.getAccountAggregationStatus).not.toHaveBeenCalled();
    expect(el.textContent).toContain(en.monitor.noDetailAccess);
  });
});
