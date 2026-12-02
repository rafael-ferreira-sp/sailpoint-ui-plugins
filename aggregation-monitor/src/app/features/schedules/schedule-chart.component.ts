import { Component, computed, inject, input, output } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import type { HourBucket } from './schedule-rows';

/**
 * 24-hour load chart in plain CSS: one column per hour, stacked by configured
 * (manually scheduled) and observed (inferred) jobs. Each column is a button
 * that filters the table to that hour.
 */
@Component({
  selector: 'app-schedule-chart',
  imports: [TranslatePipe],
  templateUrl: './schedule-chart.component.html',
  styleUrl: './schedule-chart.component.scss',
})
export class ScheduleChartComponent {
  private readonly translate = inject(TranslateService);

  readonly buckets = input.required<readonly HourBucket[]>();
  readonly selectedHour = input<number | null>(null);
  readonly hourSelected = output<number | null>();

  protected readonly max = computed(() => Math.max(1, ...this.buckets().map((b) => b.configured + b.observed)));

  protected percent(count: number): number {
    return (count / this.max()) * 100;
  }

  protected label(bucket: HourBucket): string {
    return this.translate.instant('schedules.chart.column', {
      hour: this.hourLabel(bucket.hour),
      configured: bucket.configured,
      observed: bucket.observed,
    });
  }

  protected hourLabel(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  protected toggle(hour: number): void {
    this.hourSelected.emit(this.selectedHour() === hour ? null : hour);
  }
}
