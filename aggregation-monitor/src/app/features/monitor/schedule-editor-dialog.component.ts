import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';

import { AggregationApiService } from '../../api/aggregation-api.service';
import type { Source } from '../../api/models';
import { PermissionsService } from '../../core/permissions.service';
import {
  MAX_MONTHLY_DAY,
  buildCron,
  detectPreset,
  formatCron,
  formatTime,
  parseTime,
  weekdayName,
  type SchedulePreset,
} from '../../shared/cron';
import { errorMessage } from '../../shared/trigger-aggregation-dialog.component';
import { SCHEDULE_TYPE_BY_KIND, type ConfigurableKind } from './aggregation-types';

export interface ScheduleEditRequest {
  readonly source: Source;
  readonly kind: ConfigurableKind;
  /** The schedule's current expression. Absent when the source has none, which makes the save a create. */
  readonly currentCron?: string;
  /** The zone the source evaluates the schedule in, shown next to the time. */
  readonly zoneLabel: string;
  /** Entitlements: every group schema of the source. They share this one source schedule. */
  readonly groupSchemas?: readonly string[];
}

export interface ScheduleSaved {
  readonly source: Source;
  readonly kind: ConfigurableKind;
  readonly cronExpression: string;
}

type PresetKind = SchedulePreset['kind'];

const DEFAULT_TIME = '02:00';

/**
 * Schedule editor: Daily, Weekly or Monthly presets only. Saving goes through a
 * second confirmation step, then PATCHes an existing schedule or POSTs a new one.
 */
@Component({
  selector: 'app-schedule-editor-dialog',
  imports: [ButtonModule, DialogModule, FormsModule, MessageModule, SelectModule, TranslatePipe],
  templateUrl: './schedule-editor-dialog.component.html',
  styleUrl: './schedule-editor-dialog.component.scss',
})
export class ScheduleEditorDialogComponent {
  private readonly api = inject(AggregationApiService);
  private readonly permissions = inject(PermissionsService);
  private readonly translate = inject(TranslateService);

  readonly request = input<ScheduleEditRequest | null>(null);
  readonly closed = output<void>();
  readonly saved = output<ScheduleSaved>();

  protected readonly step = signal<'edit' | 'confirm'>('edit');
  protected readonly presetKind = signal<PresetKind>('daily');
  protected readonly time = signal(DEFAULT_TIME);
  protected readonly dayOfWeek = signal(1);
  protected readonly dayOfMonth = signal(1);
  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly visible = computed(() => this.request() !== null);
  protected readonly sharedSchemas = computed(() => {
    const req = this.request();
    return req?.kind === 'entitlement' ? (req.groupSchemas ?? []).filter(Boolean).join(', ') : '';
  });
  protected readonly isCreate = computed(() => !this.request()?.currentCron);
  protected readonly isCustom = computed(() => {
    const cron = this.request()?.currentCron;
    return cron !== undefined && detectPreset(cron) === null;
  });

  protected readonly presetOptions = computed(() =>
    (['daily', 'weekly', 'monthly'] as const).map((value) => ({
      value,
      label: this.translate.instant(`schedules.editor.preset.${value}`),
    })),
  );
  protected readonly dayOfWeekOptions = computed(() =>
    Array.from({ length: 7 }, (_, value) => ({ value, label: weekdayName(value, this.translate.currentLang() ?? undefined) })),
  );
  protected readonly dayOfMonthOptions = Array.from({ length: MAX_MONTHLY_DAY }, (_, i) => ({ value: i + 1, label: String(i + 1) }));

  private readonly preset = computed<SchedulePreset | null>(() => {
    const time = parseTime(this.time());
    if (!time) {
      return null;
    }
    switch (this.presetKind()) {
      case 'daily':
        return { kind: 'daily', time };
      case 'weekly':
        return { kind: 'weekly', dayOfWeek: this.dayOfWeek(), time };
      case 'monthly':
        return { kind: 'monthly', dayOfMonth: this.dayOfMonth(), time };
    }
  });

  protected readonly newCron = computed(() => {
    const preset = this.preset();
    return preset ? buildCron(preset) : null;
  });
  protected readonly unchanged = computed(() => {
    const current = this.request()?.currentCron;
    const next = this.newCron();
    const preset = current === undefined ? null : detectPreset(current);
    return preset !== null && next !== null && buildCron(preset) === next;
  });
  protected readonly canReview = computed(() => this.newCron() !== null && !this.unchanged());
  protected readonly canSave = computed(() =>
    this.request()?.currentCron ? this.permissions.can('updateSourceSchedule') : this.permissions.can('createSourceSchedule'),
  );

  protected readonly fromText = computed(() => {
    const cron = this.request()?.currentCron;
    return cron ? this.text(cron) : this.translate.instant('schedules.notScheduled');
  });
  protected readonly toText = computed(() => {
    const cron = this.newCron();
    return cron ? this.text(cron) : '';
  });

  constructor() {
    effect(() => {
      const req = this.request();
      untracked(() => this.reset(req));
    });
  }

  protected onVisibleChange(visible: boolean): void {
    if (!visible && !this.submitting()) {
      this.closed.emit();
    }
  }

  protected setTime(value: string): void {
    this.time.set(value);
  }

  protected review(): void {
    if (this.canReview()) {
      this.error.set(null);
      this.step.set('confirm');
    }
  }

  protected back(): void {
    this.error.set(null);
    this.step.set('edit');
  }

  protected async confirm(): Promise<void> {
    const req = this.request();
    const cronExpression = this.newCron();
    if (!req || !cronExpression || this.submitting()) {
      return;
    }
    this.submitting.set(true);
    this.error.set(null);
    const type = SCHEDULE_TYPE_BY_KIND[req.kind];
    try {
      if (req.currentCron) {
        await this.api.updateSourceSchedule(req.source.id, type, cronExpression);
      } else {
        await this.api.createSourceSchedule(req.source.id, type, cronExpression);
      }
      this.saved.emit({ source: req.source, kind: req.kind, cronExpression });
    } catch (err) {
      this.error.set(
        this.permissions.recordDenied(err)
          ? this.translate.instant('schedules.editor.forbidden')
          : this.translate.instant('schedules.editor.failed', { message: errorMessage(err) }),
      );
      this.step.set('edit');
    } finally {
      this.submitting.set(false);
    }
  }

  private text(cron: string): string {
    return formatCron(cron, (key, params) => this.translate.instant(key, params), this.translate.currentLang() ?? undefined);
  }

  private reset(req: ScheduleEditRequest | null): void {
    this.step.set('edit');
    this.error.set(null);
    this.submitting.set(false);
    this.presetKind.set('daily');
    this.time.set(DEFAULT_TIME);
    this.dayOfWeek.set(1);
    this.dayOfMonth.set(1);
    const preset = req?.currentCron ? detectPreset(req.currentCron) : null;
    if (!preset) {
      return;
    }
    this.presetKind.set(preset.kind);
    this.time.set(formatTime(preset.time));
    if (preset.kind === 'weekly') {
      this.dayOfWeek.set(preset.dayOfWeek);
    } else if (preset.kind === 'monthly') {
      this.dayOfMonth.set(preset.dayOfMonth);
    }
  }
}
