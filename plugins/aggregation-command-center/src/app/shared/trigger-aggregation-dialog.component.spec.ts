import { TestBed } from '@angular/core/testing';
import type { UserCapabilities } from '@sailpoint/ui-plugin-sdk';

import en from '../../../public/i18n/en.json';
import { AggregationApiService } from '../api/aggregation-api.service';
import { IscApiError } from '../api/isc-api-error';
import type { Source } from '../api/models';
import { PermissionsService } from '../core/permissions.service';
import { SailpointPluginService } from '../core/sailpoint-plugin.service';
import { activateTranslations, provideTranslateTesting } from '../testing/i18n.testing';
import { pluginStub } from '../testing/plugin-context.testing';
import { TriggerAggregationDialogComponent, type TriggerAction, type TriggerResult } from './trigger-aggregation-dialog.component';

const DIRECT: Source = { id: 'src-1', name: 'Active Directory', connectionType: 'direct' };
const FILE: Source = { id: 'src-2', name: 'HR Feed', connectionType: 'file' };

describe('TriggerAggregationDialogComponent', () => {
  let api: {
    startAccountAggregation: ReturnType<typeof vi.fn>;
    startEntitlementAggregation: ReturnType<typeof vi.fn>;
    listRunningAggregations: ReturnType<typeof vi.fn>;
  };

  async function open(source: Source, action: TriggerAction, capabilities: Partial<UserCapabilities> = { isSourceAdmin: true }) {
    TestBed.configureTestingModule({
      imports: [TriggerAggregationDialogComponent],
      providers: [
        provideTranslateTesting(),
        { provide: SailpointPluginService, useValue: pluginStub(capabilities) },
        { provide: AggregationApiService, useValue: api },
      ],
    });
    await TestBed.compileComponents();
    activateTranslations();
    const fixture = TestBed.createComponent(TriggerAggregationDialogComponent);
    const started: TriggerResult[] = [];
    fixture.componentInstance.started.subscribe((result) => started.push(result));
    fixture.componentRef.setInput('request', { source, action });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const query = <T extends Element>(selector: string) => document.querySelector<T>(selector);
    const confirmButton = () => query<HTMLButtonElement>('[data-testid="confirm-start"] button') as HTMLButtonElement;
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    return { fixture, started, query, confirmButton, settle };
  }

  beforeEach(() => {
    api = {
      startAccountAggregation: vi.fn().mockResolvedValue({ taskId: 't-1', kind: 'account' }),
      startEntitlementAggregation: vi.fn().mockResolvedValue({ taskId: 't-2', kind: 'entitlement' }),
      listRunningAggregations: vi.fn().mockResolvedValue([]),
    };
  });

  it('starts an account aggregation on a direct source after confirmation', async () => {
    const { confirmButton, started, settle } = await open(DIRECT, 'account');
    expect(document.body.textContent).toContain('Aggregate accounts');
    expect(confirmButton().disabled).toBe(false);

    confirmButton().click();
    await settle();

    expect(api.startAccountAggregation).toHaveBeenCalledWith('src-1', { file: undefined, disableOptimization: false });
    expect(started).toEqual([{ source: DIRECT, started: { taskId: 't-1', kind: 'account' } }]);
  });

  it('starts an entitlement aggregation through its own endpoint', async () => {
    const { confirmButton, settle } = await open(DIRECT, 'entitlement');
    confirmButton().click();
    await settle();
    expect(api.startEntitlementAggregation).toHaveBeenCalledWith('src-1', { file: undefined });
    expect(api.startAccountAggregation).not.toHaveBeenCalled();
  });

  it('requires typing the exact source name before an unoptimized re-aggregation', async () => {
    const { confirmButton, query, settle } = await open(DIRECT, 'unoptimized');
    const input = query<HTMLInputElement>('[data-testid="confirm-name"]') as HTMLInputElement;
    expect(confirmButton().disabled).toBe(true);

    input.value = 'active directory';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(confirmButton().disabled).toBe(true);
    expect(document.body.textContent).toContain(en.confirm.unoptimized.mismatch);

    input.value = 'Active Directory';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(confirmButton().disabled).toBe(false);

    confirmButton().click();
    await settle();
    expect(api.startAccountAggregation).toHaveBeenCalledWith('src-1', { file: undefined, disableOptimization: true });
  });

  it('requires a CSV for delimited-file sources and uploads it', async () => {
    const { confirmButton, query, settle } = await open(FILE, 'account');
    expect(confirmButton().disabled).toBe(true);

    const file = new File(['id,name\n1,a'], 'accounts.csv', { type: 'text/csv' });
    const input = query<HTMLInputElement>('[data-testid="csv-input"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    await settle();
    expect(confirmButton().disabled).toBe(false);

    confirmButton().click();
    await settle();
    expect(api.startAccountAggregation).toHaveBeenCalledWith('src-2', { file, disableOptimization: false });
  });

  it('warns when an aggregation of that kind is already running', async () => {
    api.listRunningAggregations.mockResolvedValue([{ id: 'running' }]);
    const { settle } = await open(DIRECT, 'account');
    await settle();
    expect(api.listRunningAggregations).toHaveBeenCalledWith('account', 'src-1');
    expect(document.body.textContent).toContain(en.confirm.alreadyRunning);
  });

  it('skips the running check for users who cannot read tasks', async () => {
    await open(DIRECT, 'account', {});
    expect(api.listRunningAggregations).not.toHaveBeenCalled();
  });

  it('shows a permission message and remembers the 403', async () => {
    api.startEntitlementAggregation.mockRejectedValue(
      new IscApiError({ status: 403, endpoint: 'startEntitlementAggregation', method: 'POST', url: '/x', body: null }),
    );
    const { confirmButton, started, settle } = await open(DIRECT, 'entitlement');
    confirmButton().click();
    await settle();

    expect(started).toEqual([]);
    expect(document.body.textContent).toContain(en.confirm.forbidden);
    expect(TestBed.inject(PermissionsService).can('startEntitlementAggregation')).toBe(false);
  });

  it('shows the server message when the trigger fails', async () => {
    api.startAccountAggregation.mockRejectedValue(
      new IscApiError({ status: 400, endpoint: 'startAccountAggregation', method: 'POST', url: '/x', body: { message: 'Source is busy' } }),
    );
    const { confirmButton, settle } = await open(DIRECT, 'account');
    confirmButton().click();
    await settle();
    expect(document.body.textContent).toContain('Source is busy');
  });
});
