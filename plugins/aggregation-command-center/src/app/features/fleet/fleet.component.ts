import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { MenuItem } from 'primeng/api';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { type Menu, MenuModule } from 'primeng/menu';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { type TableLazyLoadEvent, TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';

import { AggregationApiService, type SourceQuery } from '../../api/aggregation-api.service';
import type { AggregationKind, Source, TaskStatus } from '../../api/models';
import { PermissionsService } from '../../core/permissions.service';
import { Poller } from '../../core/poller';
import { HEALTH_SEVERITY, healthState } from '../../shared/display';
import { previousPageStart, resolveTotal } from '../../shared/paging';
import { RunSummaryComponent } from '../../shared/run-summary.component';
import {
  TriggerAggregationDialogComponent,
  errorMessage,
  type TriggerAction,
  type TriggerRequest,
  type TriggerResult,
} from '../../shared/trigger-aggregation-dialog.component';

export type LastRuns = Partial<Record<AggregationKind, TaskStatus>>;

const SORTABLE = new Set(['name', 'connectorName', 'connectionType', 'status', 'modified']);
const HISTORY_REFRESH_MS = 30_000;

/**
 * Picks the newest task per source. Tasks arrive newest first. The source is
 * matched on `target.id`, falling back to `target.name`.
 */
export function latestRunsBySource(sources: readonly Source[], tasks: readonly TaskStatus[]): Map<string, TaskStatus> {
  const byId = new Map(sources.map((s) => [s.id, s.id]));
  const byName = new Map(sources.map((s) => [s.name, s.id]));
  const latest = new Map<string, TaskStatus>();
  for (const task of tasks) {
    const sourceId = (task.target?.id && byId.get(task.target.id)) || (task.target?.name && byName.get(task.target.name));
    if (sourceId && !latest.has(sourceId)) {
      latest.set(sourceId, task);
    }
  }
  return latest;
}

@Component({
  selector: 'app-fleet',
  imports: [
    ButtonModule,
    FormsModule,
    InputTextModule,
    MenuModule,
    MessageModule,
    RouterLink,
    RunSummaryComponent,
    SelectModule,
    TableModule,
    TagModule,
    TranslatePipe,
    TriggerAggregationDialogComponent,
  ],
  templateUrl: './fleet.component.html',
  styleUrl: './fleet.component.scss',
})
export class FleetComponent {
  private readonly api = inject(AggregationApiService);
  private readonly router = inject(Router);
  private readonly messages = inject(MessageService);
  private readonly translate = inject(TranslateService);
  protected readonly permissions = inject(PermissionsService);

  protected readonly sources = signal<Source[]>([]);
  protected readonly total = signal(0);
  protected readonly loading = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly historyError = signal<string | null>(null);
  protected readonly lastRuns = signal<ReadonlyMap<string, LastRuns>>(new Map());
  protected readonly first = signal(0);
  protected readonly pageSize = signal(25);
  protected readonly search = signal('');
  protected readonly health = signal<SourceQuery['health'] | null>(null);
  protected readonly trigger = signal<TriggerRequest | null>(null);
  protected readonly rowMenu = signal<MenuItem[]>([]);

  protected readonly canView = computed(() => this.permissions.can('listSources'));
  protected readonly canSeeHistory = computed(() => this.permissions.can('listTaskStatus'));
  protected readonly healthOptions = computed(() => [
    { label: this.translate.instant('health.healthy'), value: 'healthy' },
    { label: this.translate.instant('health.unhealthy'), value: 'unhealthy' },
  ]);

  protected readonly healthState = healthState;
  protected readonly healthSeverity = HEALTH_SEVERITY;

  private sort = 'name';
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private loadSeq = 0;
  /** Offset where the list ended, once a short page proved it without a readable total. */
  private knownEnd: number | null = null;
  private readonly historyPoller = new Poller({
    tick: () => this.loadLastRuns(this.sources()),
    interval: () => HISTORY_REFRESH_MS,
    visibility: document,
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.historyPoller.stop();
      clearTimeout(this.searchTimer);
    });
  }

  protected onLazyLoad(event: TableLazyLoadEvent): void {
    const field = typeof event.sortField === 'string' && SORTABLE.has(event.sortField) ? event.sortField : 'name';
    this.sort = event.sortOrder === -1 ? `-${field}` : field;
    this.first.set(event.first ?? 0);
    this.pageSize.set(event.rows ?? this.pageSize());
    void this.load();
  }

  protected onSearch(value: string): void {
    this.search.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.resetToFirstPage(), 300);
  }

  protected onHealthChange(value: SourceQuery['health'] | null): void {
    this.health.set(value);
    this.resetToFirstPage();
  }

  protected refresh(): void {
    this.knownEnd = null;
    void this.load();
  }

  protected openRowMenu(menu: Menu, event: Event, source: Source): void {
    this.rowMenu.set(this.actionsFor(source));
    menu.toggle(event);
  }

  protected actionsFor(source: Source): MenuItem[] {
    const items: { action: TriggerAction; label: string; allowed: boolean }[] = [
      { action: 'account', label: 'actions.aggregateAccounts', allowed: this.permissions.can('startAccountAggregation') },
      { action: 'entitlement', label: 'actions.aggregateEntitlements', allowed: this.permissions.can('startEntitlementAggregation') },
      { action: 'unoptimized', label: 'actions.reaggregate', allowed: this.permissions.can('startAccountAggregation') },
    ];
    return items
      .filter((item) => item.allowed)
      .map((item) => ({
        label: this.translate.instant(item.label),
        styleClass: item.action === 'unoptimized' ? 'fleet__danger-action' : undefined,
        command: () => this.trigger.set({ source, action: item.action }),
      }));
  }

  protected hasActions(): boolean {
    return this.permissions.can('startAccountAggregation') || this.permissions.can('startEntitlementAggregation');
  }

  protected runsFor(source: Source): LastRuns {
    return this.lastRuns().get(source.id) ?? {};
  }

  protected onStarted(result: TriggerResult): void {
    this.trigger.set(null);
    this.messages.add({
      severity: 'success',
      summary: this.translate.instant('confirm.started', {
        kind: this.translate.instant(`kind.${result.started.kind}`),
        name: result.source.name,
      }),
    });
    void this.router.navigate(['/tasks', result.started.taskId], {
      queryParams: { kind: result.started.kind, sourceId: result.source.id, sourceName: result.source.name },
    });
  }

  private resetToFirstPage(): void {
    this.knownEnd = null;
    this.first.set(0);
    void this.load();
  }

  private async load(): Promise<void> {
    if (!this.canView()) {
      return;
    }
    const seq = ++this.loadSeq;
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const page = await this.api.listSources({
        offset: this.first(),
        limit: this.pageSize(),
        sort: this.sort,
        nameContains: this.search(),
        health: this.health() ?? undefined,
      });
      if (seq !== this.loadSeq) {
        return;
      }
      const first = this.first();
      const pageSize = this.pageSize();
      if (page.total === undefined && page.items.length === 0 && first > 0) {
        // Total not readable and the previous page was exactly full: the list ended there.
        this.knownEnd = first;
        this.first.set(previousPageStart(first, pageSize));
        return this.load();
      }
      this.sources.set([...page.items]);
      this.total.set(resolveTotal({ first, pageSize, itemCount: page.items.length, serverTotal: page.total, knownEnd: this.knownEnd }));
      if (page.total === undefined && page.items.length < pageSize) {
        this.knownEnd = first + page.items.length;
      }
      this.lastRuns.set(new Map());
      this.historyPoller.stop();
      if (this.canSeeHistory() && page.items.length > 0) {
        this.historyPoller.start();
      }
    } catch (err) {
      if (seq === this.loadSeq) {
        this.permissions.recordDenied(err);
        this.loadError.set(errorMessage(err));
      }
    } finally {
      if (seq === this.loadSeq) {
        this.loading.set(false);
      }
    }
  }

  private async loadLastRuns(sources: readonly Source[]): Promise<void> {
    if (sources.length === 0 || !this.canSeeHistory()) {
      return;
    }
    const ids = sources.map((s) => s.id);
    try {
      const [accounts, entitlements] = await Promise.all([
        this.api.listRecentAggregations('account', ids),
        this.api.listRecentAggregations('entitlement', ids),
      ]);
      if (sources !== this.sources()) {
        return;
      }
      const accountRuns = latestRunsBySource(sources, accounts);
      const entitlementRuns = latestRunsBySource(sources, entitlements);
      this.lastRuns.set(new Map(sources.map((s) => [s.id, { account: accountRuns.get(s.id), entitlement: entitlementRuns.get(s.id) }])));
      this.historyError.set(null);
    } catch (err) {
      if (this.permissions.recordDenied(err)) {
        this.historyPoller.stop();
      }
      this.historyError.set(errorMessage(err));
    }
  }
}
