import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { ProgressBarModule } from 'primeng/progressbar';
import { SelectModule } from 'primeng/select';
import { SelectButtonModule } from 'primeng/selectbutton';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { TooltipModule } from 'primeng/tooltip';

import { PermissionsService } from '../../core/permissions.service';
import { formatCron } from '../../shared/cron';
import { HEALTH_SEVERITY, completionKey, completionSeverity, objectCount, type TagSeverity } from '../../shared/display';
import { resourceTypeDetail } from '../../shared/task-kind';
import { resolveDisplayZone, formatInstant, zoneLabel, type DisplayZoneMode } from '../../shared/time-zone';
import {
  TriggerAggregationDialogComponent,
  type TriggerRequest,
  type TriggerResult,
} from '../../shared/trigger-aggregation-dialog.component';
import { SCHEDULE_KINDS, SCHEDULE_TYPE_BY_KIND, isConfigurable, type ScheduleKind } from './aggregation-types';
import { ScheduleChartComponent } from './schedule-chart.component';
import { ScheduleEditorDialogComponent, type ScheduleEditRequest, type ScheduleSaved } from './schedule-editor-dialog.component';
import { buildHourBuckets, buildRows, type ScheduleMode, type ScheduleRow } from './schedule-rows';
import { SchedulesDataService, type ScheduleWarning } from './schedules-data.service';

const MODE_SEVERITY: Readonly<Record<ScheduleMode, TagSeverity>> = { scheduled: 'info', observed: 'warn', unscheduled: 'secondary' };

@Component({
  selector: 'app-schedules',
  imports: [
    ButtonModule,
    FormsModule,
    InputTextModule,
    MessageModule,
    ProgressBarModule,
    RouterLink,
    ScheduleChartComponent,
    ScheduleEditorDialogComponent,
    SelectButtonModule,
    SelectModule,
    TableModule,
    TagModule,
    TooltipModule,
    TranslatePipe,
    TriggerAggregationDialogComponent,
  ],
  templateUrl: './schedules.component.html',
  styleUrl: './schedules.component.scss',
})
export class SchedulesComponent implements OnInit {
  protected readonly data = inject(SchedulesDataService);
  protected readonly permissions = inject(PermissionsService);
  private readonly translate = inject(TranslateService);
  private readonly router = inject(Router);
  private readonly messages = inject(MessageService);

  protected readonly zoneMode = signal<DisplayZoneMode>('tenant');
  protected readonly search = signal('');
  protected readonly kindFilter = signal<ScheduleKind | null>(null);
  protected readonly healthFilter = signal<'healthy' | 'unhealthy' | null>(null);
  protected readonly hourFilter = signal<number | null>(null);
  protected readonly dailyOnly = signal(false);
  protected readonly showAllEntitlement = signal(false);
  protected readonly trigger = signal<TriggerRequest | null>(null);
  protected readonly edit = signal<ScheduleEditRequest | null>(null);

  protected readonly canView = computed(() => this.permissions.can('listSources'));
  protected readonly healthSeverity = HEALTH_SEVERITY;
  protected readonly modeSeverity = MODE_SEVERITY;
  protected readonly completionKey = completionKey;
  protected readonly completionSeverity = completionSeverity;

  protected readonly zoneOptions = computed(() =>
    (['tenant', 'local', 'utc'] as const).map((value) => ({ value, label: this.translate.instant(`schedules.zone.${value}`) })),
  );
  protected readonly kindOptions = computed(() =>
    SCHEDULE_KINDS.map((value) => ({ value, label: this.translate.instant(`kind.${value}`) })),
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
      schedules: this.data.schedules(),
      lastRuns: this.data.lastRuns(),
      observedTasks: this.data.observedTasks(),
      zones: { orgTimeZone: this.data.orgTimeZone(), clusterOffsets: this.data.clusterOffsets() },
      display: this.display().zone,
      now: this.data.loadedAt(),
      showAllEntitlement: this.showAllEntitlement(),
    }),
  );

  protected readonly buckets = computed(() => buildHourBuckets(this.rows(), { dailyOnly: this.dailyOnly() }));

  protected readonly filtered = computed(() => {
    const text = this.search().trim().toLowerCase();
    const kind = this.kindFilter();
    const health = this.healthFilter();
    const hour = this.hourFilter();
    return this.rows().filter(
      (row) =>
        (!text || row.sourceName.toLowerCase().includes(text)) &&
        (!kind || row.kind === kind) &&
        (!health || (health === 'healthy' ? row.health === 'healthy' : row.health !== 'healthy')) &&
        (hour === null || row.hours.includes(hour)),
    );
  });

  protected readonly warningList = computed(() => {
    const warnings = this.data.warnings();
    const list: ScheduleWarning[] = (['orgTimeZone', 'managedClusters', 'history', 'schedules'] as const).filter((w) => warnings.has(w));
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
  protected asRow(item: unknown): ScheduleRow {
    return item as ScheduleRow;
  }

  protected refresh(): void {
    void this.data.load(true);
  }

  protected selectHour(hour: number | null): void {
    this.hourFilter.set(hour);
  }

  protected hourLabel(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  protected scheduleText(row: ScheduleRow): string {
    return row.cron ? formatCron(row.cron, (key, params) => this.translate.instant(key, params), this.locale()) : '';
  }

  protected isCustom(row: ScheduleRow): boolean {
    return row.description?.kind === 'custom';
  }

  protected observedText(row: ScheduleRow): string {
    const observed = row.observed;
    if (!observed) {
      return '';
    }
    const hours = observed.hours.map((h) => this.hourLabel(h)).join(', ');
    return this.translate.instant(`schedules.observed.${observed.status}`, { hours });
  }

  protected observedTooltip(row: ScheduleRow): string {
    const observed = row.observed;
    if (!observed) {
      return '';
    }
    const base = this.translate.instant('schedules.observed.basedOn', { count: observed.samples, days: observed.windowDays });
    return observed.includesManual ? `${base} ${this.translate.instant('schedules.observed.includesManual')}` : base;
  }

  protected zoneText(row: ScheduleRow): string {
    return row.zoneKnown ? zoneLabel(row.executionZone) : this.translate.instant('schedules.zoneUnknown');
  }

  protected kindText(row: ScheduleRow): string {
    const detail = row.resourceType ? resourceTypeDetail(row.resourceType) : undefined;
    return detail ? this.translate.instant('kind.resourceType', { type: detail }) : this.translate.instant(`kind.${row.kind}`);
  }

  /** Observed rows show when the run was created, their observed execution time. */
  protected lastRunTime(row: ScheduleRow): string {
    const run = row.lastRun;
    const at = row.mode === 'observed' ? (run?.created ?? run?.launched) : (run?.completed ?? run?.launched ?? run?.created);
    return run ? formatInstant(at ?? '', this.display().zone, this.locale()) : '';
  }

  protected lastRunCount(row: ScheduleRow): string {
    const count = row.lastRun ? objectCount(row.lastRun) : undefined;
    return count === undefined ? '-' : this.translate.instant('schedules.objects', { count: count.toLocaleString(this.locale()) });
  }

  protected canEdit(row: ScheduleRow): boolean {
    return (
      isConfigurable(row.kind) &&
      row.scheduleState === 'loaded' &&
      this.permissions.can(row.mode === 'scheduled' ? 'updateSourceSchedule' : 'createSourceSchedule')
    );
  }

  protected canStart(row: ScheduleRow): boolean {
    return (
      (row.kind === 'account' && this.permissions.can('startAccountAggregation')) ||
      (row.kind === 'entitlement' && this.permissions.can('startEntitlementAggregation'))
    );
  }

  protected openEditor(row: ScheduleRow): void {
    if (isConfigurable(row.kind)) {
      this.edit.set({ source: row.source, kind: row.kind, currentCron: row.cron, zoneLabel: zoneLabel(row.executionZone) });
    }
  }

  protected openStart(row: ScheduleRow): void {
    if (row.kind === 'account' || row.kind === 'entitlement') {
      this.trigger.set({ source: row.source, action: row.kind });
    }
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
}
