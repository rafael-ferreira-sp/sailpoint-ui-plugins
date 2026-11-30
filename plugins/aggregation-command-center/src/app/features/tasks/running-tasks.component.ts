import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';

import { AggregationApiService } from '../../api/aggregation-api.service';
import type { AggregationKind, TaskStatus } from '../../api/models';
import { PermissionsService } from '../../core/permissions.service';
import { Poller } from '../../core/poller';
import { formatDuration, taskDuration } from '../../shared/display';
import { errorMessage } from '../../shared/trigger-aggregation-dialog.component';

export interface RunningRow {
  readonly kind: AggregationKind;
  readonly task: TaskStatus;
}

const BOARD_REFRESH_MS = 20_000;

/** Merges both kinds, newest first. */
export function mergeRunning(accounts: readonly TaskStatus[], entitlements: readonly TaskStatus[]): RunningRow[] {
  return [
    ...accounts.map((task) => ({ kind: 'account' as const, task })),
    ...entitlements.map((task) => ({ kind: 'entitlement' as const, task })),
  ].sort((a, b) => Date.parse(b.task.created ?? '') - Date.parse(a.task.created ?? ''));
}

@Component({
  selector: 'app-running-tasks',
  imports: [ButtonModule, DatePipe, MessageModule, RouterLink, TableModule, TranslatePipe],
  templateUrl: './running-tasks.component.html',
})
export class RunningTasksComponent {
  private readonly api = inject(AggregationApiService);
  private readonly permissions = inject(PermissionsService);

  protected readonly rows = signal<RunningRow[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly updatedAt = signal<number | null>(null);
  protected readonly canView = computed(() => this.permissions.can('listTaskStatus'));

  private readonly poller = new Poller({
    tick: () => this.load(),
    interval: () => BOARD_REFRESH_MS,
    visibility: document,
    onError: (err) => {
      this.permissions.recordDenied(err);
      this.error.set(errorMessage(err));
      this.loading.set(false);
    },
  });

  constructor() {
    if (this.canView()) {
      this.poller.start();
    } else {
      this.loading.set(false);
    }
    inject(DestroyRef).onDestroy(() => this.poller.stop());
  }

  protected refresh(): void {
    this.poller.refresh();
  }

  protected elapsed(task: TaskStatus): string {
    return formatDuration(taskDuration(task));
  }

  private async load(): Promise<void> {
    const [accounts, entitlements] = await Promise.all([
      this.api.listRunningAggregations('account'),
      this.api.listRunningAggregations('entitlement'),
    ]);
    this.rows.set(mergeRunning(accounts, entitlements));
    this.error.set(null);
    this.loading.set(false);
    this.updatedAt.set(Date.now());
  }
}
