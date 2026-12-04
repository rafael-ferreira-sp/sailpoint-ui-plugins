import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { ProgressBarModule } from 'primeng/progressbar';
import { SelectModule } from 'primeng/select';
import { SelectButtonModule } from 'primeng/selectbutton';
import { SkeletonModule } from 'primeng/skeleton';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { TooltipModule } from 'primeng/tooltip';

import { PermissionsService } from '../../core/permissions.service';
import { formatCron } from '../../shared/cron';
import { HEALTH_SEVERITY, completionKey, completionSeverity, countValue, objectCount, type TagSeverity } from '../../shared/display';
import { formatInstant, resolveDisplayZone, zoneLabel, type DisplayZoneMode } from '../../shared/time-zone';
import {
  TriggerAggregationDialogComponent,
  type TriggerRequest,
  type TriggerResult,
} from '../../shared/trigger-aggregation-dialog.component';
import { ROW_KINDS, SCHEDULE_TYPE_BY_KIND, isConfigurable, type RowKind } from './aggregation-types';
import { MonitorDataService, MONITOR_WARNINGS, type MonitorWarning } from './monitor-data.service';
import { NOT_PERMITTED, buildHourBuckets, buildRows, isMonitored, type MonitorRow, type RowMode } from './monitor-rows';
import { ScheduleChartComponent } from './schedule-chart.component';
import { ScheduleEditorDialogComponent, type ScheduleEditRequest, type ScheduleSaved } from './schedule-editor-dialog.component';
import { TYPICAL_MIN_RUNS, formatDuration } from './typical-duration';

export type ResultFilter = 'SUCCESS' | 'WARNING' | 'ERROR' | 'RUNNING' | 'none';

const MODES: readonly RowMode[] = ['scheduled', 'unscheduled', 'auto', 'disabled'];
const RESULTS: readonly ResultFilter[] = ['SUCCESS', 'WARNING', 'ERROR', 'RUNNING', 'none'];

const MODE_SEVERITY: Readonly<Record<RowMode, TagSeverity>> = {
  scheduled: 'success',
  unscheduled: 'warn',
  auto: 'info',
  disabled: 'secondary',
};

const KIND_ICON: Readonly<Record<RowKind, string>> = {
  account: 'pi pi-users',
  entitlement: 'pi pi-key',
  dataset: 'pi pi-database',
};

/** The result bucket of a row for the result filter. */
export function resultOf(row: MonitorRow): ResultFilter | undefined {
  if (row.runState === 'none') {
    return 'none';
  }
  if (!row.lastRun) {
    return undefined;
  }
  const key = completionKey(row.lastRun);
  return key === 'SUCCESS' || key === 'WARNING' || key === 'RUNNING' ? key : 'ERROR';
}

@Component({
  selector: 'app-monitor',
  imports: [
    ButtonModule,
    FormsModule,
    InputTextModule,
    MessageModule,
    ProgressBarModule,
    ScheduleChartComponent,
    ScheduleEditorDialogComponent,
    SelectButtonModule,
    SelectModule,
    SkeletonModule,
    TableModule,
    TagModule,
    TooltipModule,
    TranslatePipe,
    TriggerAggregationDialogComponent,
  ],
  templateUrl: './monitor.component.html',
  styleUrl: './monitor.component.scss',
})
export class MonitorComponent implements OnInit {
  protected readonly data = inject(MonitorDataService);
  protected readonly permissions = inject(PermissionsService);
  private readonly translate = inject(TranslateService);
  private readonly messages = inject(MessageService);

  protected readonly zoneMode = signal<DisplayZoneMode>('tenant');
  protected readonly search = signal('');
  protected readonly kindFilter = signal<RowKind | null>(null);
  protected readonly modeFilter = signal<RowMode | null>(null);
  protected readonly healthFilter = signal<'healthy' | 'unhealthy' | null>(null);
  protected readonly resultFilter = signal<ResultFilter | null>(null);
  protected readonly hourFilter = signal<number | null>(null);
  protected readonly dailyOnly = signal(false);
  protected readonly trigger = signal<TriggerRequest | null>(null);
  protected readonly edit = signal<ScheduleEditRequest | null>(null);

  protected readonly canView = computed(() => this.permissions.can('listSources'));
  protected readonly healthSeverity = HEALTH_SEVERITY;
  protected readonly modeSeverity = MODE_SEVERITY;
  protected readonly kindIcon = KIND_ICON;
  protected readonly completionKey = completionKey;
  protected readonly completionSeverity = completionSeverity;

  protected readonly zoneOptions = computed(() =>
    (['tenant', 'local', 'utc'] as const).map((value) => ({ value, label: this.translate.instant(`monitor.zone.${value}`) })),
  );
  protected readonly kindOptions = computed(() => ROW_KINDS.map((value) => ({ value, label: this.translate.instant(`kind.${value}`) })));
  protected readonly modeOptions = computed(() =>
    MODES.map((value) => ({ value, label: this.translate.instant(`monitor.mode.${value}`) })),
  );
  protected readonly resultOptions = computed(() =>
    RESULTS.map((value) => ({
      value,
      label: this.translate.instant(value === 'none' ? 'monitor.noRun' : `completion.${value}`),
    })),
  );
  protected readonly healthOptions = computed(() => [
    { label: this.translate.instant('health.healthy'), value: 'healthy' },
    { label: this.translate.instant('health.unhealthy'), value: 'unhealthy' },
  ]);

  protected readonly display = computed(() => resolveDisplayZone(this.zoneMode(), this.data.orgTimeZone()));
  protected readonly displayLabel = computed(() => zoneLabel(this.display().zone));
  protected readonly locale = computed(() => this.translate.currentLang() ?? undefined);

  protected readonly rows = computed(() =>
    buildRows({
      sources: this.data.sources(),
      details: this.data.details(),
      tasks: this.data.tasks(),
      history: this.data.history(),
      startedDatasetRuns: this.data.startedDatasetRuns(),
      zones: { orgTimeZone: this.data.orgTimeZone(), clusterOffsets: this.data.clusterOffsets() },
      display: this.display().zone,
      now: this.data.loadedAt(),
    }),
  );

  protected readonly buckets = computed(() => buildHourBuckets(this.rows(), { dailyOnly: this.dailyOnly() }));

  protected readonly filtered = computed(() => {
    const text = this.search().trim().toLowerCase();
    const kind = this.kindFilter();
    const mode = this.modeFilter();
    const health = this.healthFilter();
    const result = this.resultFilter();
    const hour = this.hourFilter();
    return this.rows().filter(
      (row) =>
        (!text ||
          row.sourceName.toLowerCase().includes(text) ||
          row.label.toLowerCase().includes(text) ||
          (row.detail ?? '').toLowerCase().includes(text)) &&
        (!kind || row.kind === kind) &&
        (!mode || row.mode === mode) &&
        (!health || (health === 'healthy' ? row.health === 'healthy' : row.health !== 'healthy')) &&
        (!result || resultOf(row) === result) &&
        (hour === null || row.hours.includes(hour)),
    );
  });

  protected readonly filtersActive = computed(
    () =>
      !!this.search().trim() ||
      this.kindFilter() !== null ||
      this.modeFilter() !== null ||
      this.healthFilter() !== null ||
      this.resultFilter() !== null ||
      this.hourFilter() !== null,
  );

  protected readonly summary = computed(() => {
    const sources = this.data.sources().filter(isMonitored);
    const rows = this.rows();
    return {
      sources: sources.length,
      unhealthy: sources.filter((s) => rows.find((r) => r.sourceId === s.id)?.health !== 'healthy').length,
      unscheduled: rows.filter((r) => r.mode === 'unscheduled').length,
      noRun: rows.filter((r) => r.runState === 'none').length,
    };
  });

  protected readonly warningList = computed(() => {
    const warnings = this.data.warnings();
    const list: MonitorWarning[] = MONITOR_WARNINGS.filter((w) => warnings.has(w));
    if (this.display().fellBack && !warnings.has('orgTimeZone')) {
      list.unshift('orgTimeZone');
    }
    return list;
  });

  protected readonly progressPercent = computed(() => {
    const { done, total } = this.data.progress();
    return total === 0 ? 0 : Math.round((done / total) * 100);
  });

  ngOnInit(): void {
    if (this.canView()) {
      void this.data.load();
    }
  }

  /** The table template context is untyped; this restores the row type for strict templates. */
  protected asRow(item: unknown): MonitorRow {
    return item as MonitorRow;
  }

  protected refresh(): void {
    void this.data.load(true);
  }

  protected selectHour(hour: number | null): void {
    this.hourFilter.set(hour);
  }

  protected clearFilters(): void {
    this.search.set('');
    this.kindFilter.set(null);
    this.modeFilter.set(null);
    this.healthFilter.set(null);
    this.resultFilter.set(null);
    this.hourFilter.set(null);
  }

  protected showOnly(filter: 'unhealthy' | 'unscheduled' | 'none' | 'all'): void {
    this.clearFilters();
    if (filter === 'unhealthy') {
      this.healthFilter.set('unhealthy');
    } else if (filter === 'unscheduled') {
      this.modeFilter.set('unscheduled');
    } else if (filter === 'none') {
      this.resultFilter.set('none');
    }
  }

  protected hourLabel(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  /** Rows of the same source as `row` among the filtered rows. */
  protected rowsOfSource(sourceId: string): number {
    return this.filtered().filter((row) => row.sourceId === sourceId).length;
  }

  protected objectLabel(row: MonitorRow): string {
    if (row.datasetsUnavailable) {
      return this.translate.instant('monitor.datasetsUnavailable');
    }
    if (row.kind === 'account') {
      return this.translate.instant('monitor.object.accounts');
    }
    return row.label || this.translate.instant(row.kind === 'entitlement' ? 'monitor.object.entitlements' : `kind.${row.kind}`);
  }

  protected objectCaption(row: MonitorRow): string {
    if (row.datasetsUnavailable) {
      return this.translate.instant('monitor.datasetsUnavailableHint');
    }
    if (row.unmatched) {
      return this.translate.instant('monitor.object.seenOnly');
    }
    switch (row.kind) {
      case 'account':
        return this.translate.instant('monitor.object.accountSchema', { schema: row.label });
      case 'entitlement':
        return this.translate.instant(
          row.groupSchemas.length > 1 ? 'monitor.object.sharedEntitlement' : 'monitor.object.entitlementSchema',
          {
            count: row.groupSchemas.length,
          },
        );
      default:
        return row.detail ?? '';
    }
  }

  protected scheduleText(row: MonitorRow): string {
    return row.cron ? formatCron(row.cron, (key, params) => this.translate.instant(key, params), this.locale()) : '';
  }

  protected isCustom(row: MonitorRow): boolean {
    return row.description?.kind === 'custom';
  }

  protected notPermitted(row: MonitorRow): boolean {
    return row.scheduleError === NOT_PERMITTED;
  }

  protected observedText(row: MonitorRow): string {
    const observed = row.observed;
    if (!observed) {
      return this.translate.instant('monitor.autoNoRuns');
    }
    const hours = observed.hours.map((h) => this.hourLabel(h)).join(', ');
    return this.translate.instant(`monitor.observed.${observed.status}`, { hours });
  }

  protected observedTooltip(row: MonitorRow): string {
    const observed = row.observed;
    if (!observed) {
      return '';
    }
    const base = this.translate.instant('monitor.observed.basedOn', { count: observed.samples, days: observed.windowDays });
    return observed.includesManual ? `${base} ${this.translate.instant('monitor.observed.includesManual')}` : base;
  }

  protected zoneText(row: MonitorRow): string {
    return row.zoneKnown ? zoneLabel(row.executionZone) : this.translate.instant('monitor.zoneUnknown');
  }

  /** Datasets show when the run was created (their observed execution time); others when it completed. */
  protected lastRunTime(row: MonitorRow): string {
    const run = row.lastRun;
    const at = row.kind === 'dataset' ? (run?.created ?? run?.launched) : (run?.completed ?? run?.launched ?? run?.created);
    return run ? formatInstant(at ?? '', this.display().zone, this.locale()) : '';
  }

  protected resultText(row: MonitorRow): string {
    const count = row.lastRun ? objectCount(row.lastRun) : undefined;
    return count === undefined ? '-' : this.translate.instant('monitor.objects', { count: count.toLocaleString(this.locale()) });
  }

  /** Added and changed counts of the last run, empty when the run reports neither. */
  protected changesText(row: MonitorRow): string {
    const attributes = row.lastRun?.attributes ?? {};
    const added = countValue(attributes['actual_added']);
    const changed = countValue(attributes['actual_changed']);
    if (added === undefined && changed === undefined) {
      return '';
    }
    const format = (value: number | undefined): string => (value === undefined ? '-' : value.toLocaleString(this.locale()));
    return this.translate.instant('monitor.changes', { added: format(added), changed: format(changed) });
  }

  protected errorCount(row: MonitorRow): number {
    return countValue(row.lastRun?.attributes?.['actual_errored']) ?? 0;
  }

  protected typicalText(row: MonitorRow): string {
    const typical = row.typical;
    if (!typical) {
      return '-';
    }
    const value = formatDuration(typical.medianMs);
    return typical.samples < TYPICAL_MIN_RUNS ? this.translate.instant('monitor.typical.few', { value, count: typical.samples }) : value;
  }

  protected typicalTooltip(row: MonitorRow): string {
    const typical = row.typical;
    return typical
      ? this.translate.instant('monitor.typical.tooltip', {
          count: typical.samples,
          min: formatDuration(typical.minMs),
          max: formatDuration(typical.maxMs),
        })
      : '';
  }

  protected canEdit(row: MonitorRow): boolean {
    return (
      isConfigurable(row.kind) &&
      row.scheduleState === 'loaded' &&
      this.permissions.can(row.mode === 'scheduled' ? 'updateSourceSchedule' : 'createSourceSchedule')
    );
  }

  protected canRun(row: MonitorRow): boolean {
    switch (row.kind) {
      case 'account':
        return this.permissions.can('startAccountAggregation');
      case 'entitlement':
        return this.permissions.can('startEntitlementAggregation');
      default:
        return !!row.dataset && this.permissions.can('startDatasetAggregation');
    }
  }

  protected openEditor(row: MonitorRow): void {
    if (isConfigurable(row.kind)) {
      this.edit.set({
        source: row.source,
        kind: row.kind,
        currentCron: row.cron,
        zoneLabel: zoneLabel(row.executionZone),
        groupSchemas: row.groupSchemas,
      });
    }
  }

  protected openRun(row: MonitorRow): void {
    this.trigger.set({ source: row.source, action: row.kind, groupSchemas: row.groupSchemas, dataset: row.dataset, rowKey: row.key });
  }

  protected onSaved(result: ScheduleSaved): void {
    this.edit.set(null);
    this.data.applySchedule(result.source.id, SCHEDULE_TYPE_BY_KIND[result.kind], result.cronExpression);
    this.messages.add({
      severity: 'success',
      summary: this.translate.instant('schedules.editor.saved', {
        kind: this.translate.instant(`kind.${result.kind}`),
        name: result.source.name,
      }),
    });
  }

  protected onStarted(result: TriggerResult): void {
    this.trigger.set(null);
    if (result.started.kind === 'dataset' && result.rowKey) {
      this.data.recordDatasetRun(result.rowKey, result.started.taskId);
    }
    this.messages.add({
      severity: 'success',
      summary: this.translate.instant('confirm.started', {
        kind: result.dataset ? result.dataset.name || result.dataset.id : this.translate.instant(`kind.${result.started.kind}`),
        name: result.source.name,
      }),
    });
  }
}
