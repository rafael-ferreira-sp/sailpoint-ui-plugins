import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { UserCapabilities } from '@sailpoint/ui-plugin-sdk';
import { MessageService } from 'primeng/api';

import { AggregationApiService } from '../../api/aggregation-api.service';
import { IscApiError } from '../../api/isc-api-error';
import type { Source, TaskStatus } from '../../api/models';
import { SailpointPluginService } from '../../core/sailpoint-plugin.service';
import { activateTranslations, provideTranslateTesting } from '../../testing/i18n.testing';
import { pluginStub } from '../../testing/plugin-context.testing';
import { FleetComponent, latestRunsBySource } from './fleet.component';

const SOURCES: Source[] = [
  {
    id: 's1',
    name: 'Active Directory',
    connectorName: 'Active Directory',
    connectionType: 'direct',
    status: 'SOURCE_STATE_HEALTHY',
    healthy: true,
  },
  {
    id: 's2',
    name: 'HR Feed',
    connectorName: 'Delimited File',
    connectionType: 'file',
    status: 'SOURCE_STATE_ERROR_ACCOUNT_FILE_IMPORT',
    healthy: false,
  },
];

const LAST_ACCOUNT_RUN: TaskStatus = {
  id: 'a1',
  type: 'QUARTZ',
  target: { id: 's1', name: 'Active Directory' },
  completionStatus: 'SUCCESS',
  created: '2026-11-30T10:00:00Z',
};

describe('latestRunsBySource', () => {
  it('keeps the newest task per source, matching target id then name', () => {
    const tasks: TaskStatus[] = [
      { id: 'new', target: { id: 's1', name: 'Active Directory' } },
      { id: 'old', target: { id: 's1', name: 'Active Directory' } },
      { id: 'byName', target: { name: 'HR Feed' } },
      { id: 'other', target: { id: 'zzz', name: 'Unknown' } },
      { id: 'none' },
    ];
    const latest = latestRunsBySource(SOURCES, tasks);
    expect(latest.get('s1')?.id).toBe('new');
    expect(latest.get('s2')?.id).toBe('byName');
    expect(latest.size).toBe(2);
  });
});

describe('FleetComponent', () => {
  let api: {
    listSources: ReturnType<typeof vi.fn>;
    listRecentAggregations: ReturnType<typeof vi.fn>;
    listRunningAggregations: ReturnType<typeof vi.fn>;
  };

  async function render(capabilities: Partial<UserCapabilities>) {
    TestBed.configureTestingModule({
      imports: [FleetComponent],
      providers: [
        provideRouter([]),
        provideTranslateTesting(),
        MessageService,
        { provide: SailpointPluginService, useValue: pluginStub(capabilities) },
        { provide: AggregationApiService, useValue: api },
      ],
    });
    await TestBed.compileComponents();
    activateTranslations();
    const fixture = TestBed.createComponent(FleetComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, all: (selector: string) => el.querySelectorAll(selector) };
  }

  beforeEach(() => {
    api = {
      listSources: vi.fn().mockResolvedValue({ items: SOURCES, total: 2 }),
      listRecentAggregations: vi.fn().mockImplementation(async (kind: string) => (kind === 'account' ? [LAST_ACCOUNT_RUN] : [])),
      listRunningAggregations: vi.fn().mockResolvedValue([]),
    };
  });

  it('shows a no-access message, and calls nothing, for users who cannot list sources', async () => {
    const { el } = await render({ isHelpdesk: true });
    expect(el.querySelector('[data-testid="no-access"]')).not.toBeNull();
    expect(api.listSources).not.toHaveBeenCalled();
  });

  it('lists sources with last runs and row actions for source admins', async () => {
    const { el, all } = await render({ isSourceAdmin: true });

    expect(api.listSources).toHaveBeenCalledWith(expect.objectContaining({ offset: 0, limit: 25, sort: 'name' }));
    expect(all('[data-testid="source-row"]').length).toBe(2);
    expect(all('[data-testid="row-actions"]').length).toBe(2);
    expect(api.listRecentAggregations).toHaveBeenCalledWith('account', ['s1', 's2']);
    expect(api.listRecentAggregations).toHaveBeenCalledWith('entitlement', ['s1', 's2']);
    expect(el.textContent).toContain('Last account aggregation');
    expect(el.textContent).toContain('Unhealthy');
  });

  it('is read-only for role sub-admins: rows and history, but no trigger actions', async () => {
    const { el, all } = await render({ isRoleSubadmin: true });
    expect(all('[data-testid="source-row"]').length).toBe(2);
    expect(all('[data-testid="row-actions"]').length).toBe(0);
    expect(el.querySelector('[data-testid="no-access"]')).toBeNull();
    expect(el.textContent).toContain('Last account aggregation');
  });

  it('drops the history columns after task status answers 403', async () => {
    api.listRecentAggregations.mockRejectedValue(
      new IscApiError({ status: 403, endpoint: 'listTaskStatus', method: 'GET', url: '/x', body: null }),
    );
    const { fixture, el, all } = await render({ isSourceSubadmin: true });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(all('[data-testid="source-row"]').length).toBe(2);
    expect(el.textContent).not.toContain('Last account aggregation');
    expect(all('[data-testid="row-actions"]').length).toBe(2);
  });

  it('shows the load error message when listing fails', async () => {
    api.listSources.mockRejectedValue(new Error('Network down'));
    const { el } = await render({ isOrgAdmin: true });
    expect(el.textContent).toContain('Network down');
  });
});
