import { DatePipe } from '@angular/common';
import { Component, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { TagModule } from 'primeng/tag';

import type { TaskStatus } from '../api/models';
import { changeSummary, completionKey, completionSeverity, formatDuration, taskDuration } from './display';

/** Compact "last run" cell: outcome tag, when it ran, how long, and what changed. */
@Component({
  selector: 'app-run-summary',
  imports: [DatePipe, TagModule, TranslatePipe],
  template: `
    @let run = task();
    @if (run) {
      <div class="run-summary">
        <p-tag [value]="'completion.' + completionKey(run) | translate" [severity]="completionSeverity(run)" />
        <span class="run-summary__meta"> {{ run.launched ?? run.created | date: 'short' }} · {{ duration(run) }} </span>
        @if (run.completionStatus) {
          <span class="run-summary__meta">{{ changeSummary(run) }}</span>
        }
      </div>
    } @else {
      <span class="run-summary__meta">{{ 'common.never' | translate }}</span>
    }
  `,
  styles: `
    .run-summary {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 0.25rem;
    }
    .run-summary__meta {
      color: var(--spds-text-muted-color);
      font-size: var(--spds-font-size-sm);
    }
  `,
})
export class RunSummaryComponent {
  readonly task = input<TaskStatus | undefined>(undefined);

  protected readonly completionKey = completionKey;
  protected readonly completionSeverity = completionSeverity;
  protected readonly changeSummary = changeSummary;
  protected duration(task: TaskStatus): string {
    return formatDuration(taskDuration(task));
  }
}
