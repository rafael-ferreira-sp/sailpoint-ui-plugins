import { TestBed } from '@angular/core/testing';
import type { UserCapabilities } from '@sailpoint/ui-plugin-sdk';

import { AggregationApiService } from '../../api/aggregation-api.service';
import { IscApiError } from '../../api/isc-api-error';
import type { Source } from '../../api/models';
import { SailpointPluginService } from '../../core/sailpoint-plugin.service';
import { activateTranslations, provideTranslateTesting } from '../../testing/i18n.testing';
import { pluginStub } from '../../testing/plugin-context.testing';
import { ScheduleEditorDialogComponent, type ScheduleEditRequest, type ScheduleSaved } from './schedule-editor-dialog.component';

const SOURCE: Source = { id: 'src-1', name: 'Workday', connectionType: 'direct' };

interface EditorState {
  presetKind: { set(v: string): void };
  dayOfWeek: { set(v: number): void };
  dayOfMonth: { set(v: number): void };
  time: { set(v: string): void };
}

describe('ScheduleEditorDialogComponent', () => {
  let api: { createSourceSchedule: ReturnType<typeof vi.fn>; updateSourceSchedule: ReturnType<typeof vi.fn> };

  async function open(request: Partial<ScheduleEditRequest>, capabilities: Partial<UserCapabilities> = { isSourceAdmin: true }) {
    TestBed.configureTestingModule({
      imports: [ScheduleEditorDialogComponent],
      providers: [
        provideTranslateTesting(),
        { provide: SailpointPluginService, useValue: pluginStub(capabilities) },
        { provide: AggregationApiService, useValue: api },
      ],
    });
    await TestBed.compileComponents();
    activateTranslations();
    const fixture = TestBed.createComponent(ScheduleEditorDialogComponent);
    const saved: ScheduleSaved[] = [];
    fixture.componentInstance.saved.subscribe((s) => saved.push(s));
    fixture.componentRef.setInput('request', { source: SOURCE, kind: 'account', zoneLabel: 'America/Toronto', ...request });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const state = fixture.componentInstance as unknown as EditorState;
    const button = (testId: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"] button`) as HTMLButtonElement;
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    return { fixture, saved, state, button, settle };
  }

  beforeEach(() => {
    api = { createSourceSchedule: vi.fn().mockResolvedValue(undefined), updateSourceSchedule: vi.fn().mockResolvedValue(undefined) };
  });

  it('PATCHes an existing schedule only after the confirmation step', async () => {
    const { state, button, settle, saved } = await open({ currentCron: '0 0 6 * * ?' });
    state.presetKind.set('weekly');
    state.dayOfWeek.set(1);
    state.time.set('07:30');
    await settle();
    button('review-schedule').click();
    await settle();

    expect(api.updateSourceSchedule).not.toHaveBeenCalled();
    const body = document.querySelector('[data-testid="confirm-body"]')?.textContent ?? '';
    expect(body).toContain('from “Daily at 06:00” to “Weekly on Monday at 07:30”');
    expect(body).toContain('America/Toronto');

    button('confirm-schedule').click();
    await settle();
    expect(api.updateSourceSchedule).toHaveBeenCalledWith('src-1', 'ACCOUNT_AGGREGATION', '0 30 7 ? * 2');
    expect(api.createSourceSchedule).not.toHaveBeenCalled();
    expect(saved).toEqual([{ source: SOURCE, kind: 'account', cronExpression: '0 30 7 ? * 2' }]);
  });

  it('POSTs a new schedule when the source has none', async () => {
    const { state, button, settle } = await open({ kind: 'entitlement' });
    state.presetKind.set('monthly');
    state.dayOfMonth.set(15);
    state.time.set('03:00');
    await settle();
    button('review-schedule').click();
    await settle();
    expect(document.querySelector('[data-testid="confirm-body"]')?.textContent).toContain(
      'Create the schedule “Monthly on day 15 at 03:00”',
    );
    button('confirm-schedule').click();
    await settle();
    expect(api.createSourceSchedule).toHaveBeenCalledWith('src-1', 'GROUP_AGGREGATION', '0 0 3 15 * ?');
    expect(api.updateSourceSchedule).not.toHaveBeenCalled();
  });

  it('says an entitlement schedule is shared by every group schema of the source', async () => {
    await open({ kind: 'entitlement', groupSchemas: ['directoryRole', 'group'] });
    expect(document.querySelector('[data-testid="shared-schedule"]')?.textContent).toContain('shared by all entitlement schemas of');
    expect(document.querySelector('[data-testid="shared-schedule"]')?.textContent).toContain('(directoryRole, group)');
  });

  it('does not mention sharing for the accounts schedule', async () => {
    await open({ kind: 'account' });
    expect(document.querySelector('[data-testid="shared-schedule"]')).toBeNull();
  });

  it('shows a custom schedule as such and lets a preset overwrite it', async () => {
    const { button, settle } = await open({ currentCron: '0 0 5,13,21 * * ?' });
    expect(document.querySelector('[data-testid="custom-warning"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('0 0 5,13,21');
    button('review-schedule').click();
    await settle();
    expect(document.querySelector('[data-testid="confirm-body"]')?.textContent).toContain('from “Custom schedule” to “Daily at 02:00”');
    button('confirm-schedule').click();
    await settle();
    expect(api.updateSourceSchedule).toHaveBeenCalledWith('src-1', 'ACCOUNT_AGGREGATION', '0 0 2 * * ?');
  });

  it('does not allow reviewing an unchanged schedule or an invalid time', async () => {
    const { state, button, settle } = await open({ currentCron: '0 0 6 * * ?' });
    expect(button('review-schedule').disabled).toBe(true);
    state.time.set('07:00');
    await settle();
    expect(button('review-schedule').disabled).toBe(false);
    state.time.set('');
    await settle();
    expect(button('review-schedule').disabled).toBe(true);
  });

  it('keeps the dialog open and explains a failed save', async () => {
    api.updateSourceSchedule.mockRejectedValue(
      new IscApiError({ status: 400, endpoint: 'updateSourceSchedule', method: 'PATCH', url: '/x', body: { message: 'bad cron' } }),
    );
    const { state, button, settle, saved } = await open({ currentCron: '0 0 6 * * ?' });
    state.time.set('07:00');
    await settle();
    button('review-schedule').click();
    await settle();
    button('confirm-schedule').click();
    await settle();
    expect(saved).toEqual([]);
    expect(document.body.textContent).toContain('The schedule could not be saved: bad cron');
  });
});
