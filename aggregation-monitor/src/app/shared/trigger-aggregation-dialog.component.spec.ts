import { TestBed } from '@angular/core/testing';
import type { UserCapabilities } from '@sailpoint/ui-plugin-sdk';

import en from '../../../public/i18n/en.json';
import { AggregationApiService } from '../api/aggregation-api.service';
import { IscApiError } from '../api/isc-api-error';
import type { Source, SourceDataset } from '../api/models';
import { PermissionsService } from '../core/permissions.service';
import { SailpointPluginService } from '../core/sailpoint-plugin.service';
import { activateTranslations, provideTranslateTesting } from '../testing/i18n.testing';
import { pluginStub } from '../testing/plugin-context.testing';
import {
  TriggerAggregationDialogComponent,
  type TriggerAction,
  type TriggerRequest,
  type TriggerResult,
} from './trigger-aggregation-dialog.component';

const DIRECT: Source = { id: 'src-1', name: 'Active Directory', connectionType: 'direct' };
const FILE: Source = { id: 'src-2', name: 'HR Feed', connectionType: 'file' };
const FOUNDRY: SourceDataset = { id: 'azure:foundry', name: 'Azure AI Foundry', aggregationEnabled: true };
const STORAGE: SourceDataset = { id: 'azure:storage', name: 'Storage accounts', aggregationEnabled: false };

describe('TriggerAggregationDialogComponent', () => {
  let api: {
    startAccountAggregation: ReturnType<typeof vi.fn>;
    startEntitlementAggregation: ReturnType<typeof vi.fn>;
    startDatasetAggregation: ReturnType<typeof vi.fn>;
    listRunningAggregations: ReturnType<typeof vi.fn>;
  };

  async function open(
    source: Source,
    action: TriggerAction,
    capabilities: Partial<UserCapabilities> = { isSourceAdmin: true },
    extra: Partial<TriggerRequest> = {},
  ) {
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
    fixture.componentRef.setInput('request', { source, action, ...extra });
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
      startDatasetAggregation: vi.fn().mockResolvedValue({ taskId: 't-3', kind: 'dataset' }),
      listRunningAggregations: vi.fn().mockResolvedValue([]),
    };
  });

  it('starts an account aggregation on a direct source after confirmation', async () => {
    const { confirmButton, started, settle } = await open(DIRECT, 'account');
    expect(document.body.textContent).toContain('Aggregate accounts');
    expect(confirmButton().disabled).toBe(false);

    confirmButton().click();
    await settle();

    expect(api.startAccountAggregation).toHaveBeenCalledWith('src-1', { file: undefined });
    expect(started).toEqual([{ source: DIRECT, started: { taskId: 't-1', kind: 'account' } }]);
  });

  it('starts an entitlement aggregation through its own endpoint', async () => {
    const { confirmButton, settle } = await open(DIRECT, 'entitlement');
    confirmButton().click();
    await settle();
    expect(api.startEntitlementAggregation).toHaveBeenCalledWith('src-1', { file: undefined });
    expect(api.startAccountAggregation).not.toHaveBeenCalled();
  });

  it('names every entitlement schema the run covers', async () => {
    await open(DIRECT, 'entitlement', undefined, { groupSchemas: ['directoryRole', 'group'] });
    expect(document.querySelector('[data-testid="confirm-schemas"]')?.textContent).toContain(
      'all entitlement schemas of Active Directory at once: directoryRole, group',
    );
  });

  it('starts a dataset aggregation with an empty body, naming the dataset and asking for no file', async () => {
    const { confirmButton, started, query, settle } = await open(FILE, 'dataset', undefined, { dataset: FOUNDRY, rowKey: 'k' });
    expect(query('[data-testid="confirm-body"]')?.textContent).toContain('Azure AI Foundry');
    expect(query('[data-testid="csv-input"]')).toBeNull();
    expect(query('[data-testid="dataset-disabled"]')).toBeNull();
    confirmButton().click();
    await settle();
    expect(api.startDatasetAggregation).toHaveBeenCalledWith('src-2', 'azure:foundry');
    expect(started).toEqual([{ source: FILE, started: { taskId: 't-3', kind: 'dataset' }, rowKey: 'k', dataset: FOUNDRY }]);
  });

  it('allows running a disabled dataset with a warning, and shows the server error if it is rejected', async () => {
    api.startDatasetAggregation.mockRejectedValue(
      new IscApiError({
        status: 400,
        endpoint: 'startDatasetAggregation',
        method: 'POST',
        url: '/x',
        body: { messages: [{ text: 'Aggregation is disabled for this dataset' }] },
      }),
    );
    const { confirmButton, started, query, settle } = await open(DIRECT, 'dataset', undefined, { dataset: STORAGE });
    expect(query('[data-testid="dataset-disabled"]')?.textContent).toContain('This dataset is disabled');
    expect(confirmButton().disabled).toBe(false);
    confirmButton().click();
    await settle();
    expect(started).toEqual([]);
    const error = query('[data-testid="confirm-error"]')?.textContent ?? '';
    expect(error).toContain('Aggregation is disabled for this dataset');
    expect(error).toContain('400');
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
    expect(api.startAccountAggregation).toHaveBeenCalledWith('src-2', { file });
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
