import { TestBed } from '@angular/core/testing';
import type { UserCapabilities } from '@sailpoint/ui-plugin-sdk';

import { AggregationApiService } from '../../api/aggregation-api.service';
import type { TaskStatus } from '../../api/models';
import { SailpointPluginService } from '../../core/sailpoint-plugin.service';
import { activateTranslations, provideTranslateTesting } from '../../testing/i18n.testing';
import { pluginStub } from '../../testing/plugin-context.testing';
import { AggregationTasksComponent } from './aggregation-tasks.component';

const tasks = [
  {
    id: 'done',
    uniqueName: 'Cloud Account Aggregation - 1f2e3d4c5b6a79881f2e3d4c5b6a7988',
    target: { name: 'Microsoft Entra', id: 's1' },
    completed: '2026-12-01T05:01:00.000Z',
    completionStatus: 'SUCCESS',
    attributes: { total: '1200' },
  },
  {
    id: 'running',
    uniqueName: 'Resource Aggregation - (azure:foundry)',
    target: { name: 'Microsoft Entra', id: 's1' },
    completed: null,
    completionStatus: null,
    attributes: {},
  },
  { id: 'orphan', uniqueName: 'Identity Refresh', target: null, completed: '2026-11-01T00:00:00.000Z', completionStatus: 'ERROR' },
] as unknown as TaskStatus[];

describe('AggregationTasksComponent', () => {
  let listAllTaskStatus: ReturnType<typeof vi.fn>;

  async function render(capabilities: Partial<UserCapabilities> = { isOrgAdmin: true }) {
    TestBed.configureTestingModule({
      imports: [AggregationTasksComponent],
      providers: [
        provideTranslateTesting(),
        { provide: SailpointPluginService, useValue: pluginStub(capabilities) },
        { provide: AggregationApiService, useValue: { listAllTaskStatus } },
      ],
    });
    await TestBed.compileComponents();
    activateTranslations();
    const fixture = TestBed.createComponent(AggregationTasksComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, all: (selector: string) => Array.from(el.querySelectorAll<HTMLElement>(selector)) };
  }

  beforeEach(() => {
    listAllTaskStatus = vi.fn().mockResolvedValue({ items: tasks, total: 3, truncated: false });
  });

  it('lists every task with the five columns, newest end time first, running ahead of finished', async () => {
    const { el, all } = await render();
    expect(listAllTaskStatus).toHaveBeenCalledTimes(1);
    const headers = all('th').map((th) => th.textContent?.trim());
    expect(headers).toEqual(['Source', 'Aggregation Type', 'End Time', 'Status', 'Number of Objects']);
    const rows = all('[data-testid="task-row"]');
    expect(rows.map((r) => r.querySelector('[data-testid="aggregation-type"]')?.textContent?.trim())).toEqual([
      'Resource Aggregation - (azure:foundry)',
      'Cloud Account Aggregation - 1f2e3d4c5b6a79881f2e3d4c5b6a7988',
      'Identity Refresh',
    ]);
    expect(el.querySelector('[data-testid="summary"]')?.textContent).toContain('3 rows from 3 tasks');
  });

  it('shows Running for a null status, parsed totals, and dashes for missing values', async () => {
    const { all } = await render();
    const [running, done, orphan] = all('[data-testid="task-row"]');
    const cell = (row: HTMLElement, id: string) => row.querySelector(`[data-testid="${id}"]`)?.textContent?.trim();
    expect(cell(running, 'status')).toBe('Running');
    expect(cell(running, 'end-time')).toBe('—');
    expect(cell(running, 'objects')).toBe('—');
    expect(cell(done, 'status')).toBe('Success');
    expect(cell(done, 'objects')).toBe((1200).toLocaleString());
    expect(cell(done, 'source')).toBe('Microsoft Entra');
    expect(cell(orphan, 'source')).toBe('—');
    expect(cell(orphan, 'status')).toBe('Error');
  });

  it('shows the empty state', async () => {
    listAllTaskStatus.mockResolvedValue({ items: [], total: 0, truncated: false });
    const { el } = await render();
    expect(el.textContent).toContain('No tasks were returned by task status.');
  });

  it('shows the error, and no rows, when loading fails', async () => {
    listAllTaskStatus.mockRejectedValue(new Error('boom'));
    const { el, all } = await render();
    expect(el.querySelector('[data-testid="load-error"]')?.textContent).toContain('boom');
    expect(all('[data-testid="task-row"]')).toHaveLength(0);
  });

  it('warns when not every task could be loaded', async () => {
    listAllTaskStatus.mockResolvedValue({ items: tasks, total: 12000, truncated: true });
    const { el } = await render();
    expect(el.querySelector('[data-testid="truncated"]')?.textContent).toContain('Only the first 3 of 12000 tasks were loaded');
  });

  it('loads nothing for users who cannot read task status', async () => {
    const { el } = await render({ isDashboard: true });
    expect(el.querySelector('[data-testid="no-access"]')).not.toBeNull();
    expect(listAllTaskStatus).not.toHaveBeenCalled();
  });

  it('reloads on refresh', async () => {
    const { fixture, el } = await render();
    (el.querySelector('p-button button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(listAllTaskStatus).toHaveBeenCalledTimes(2);
  });
});
