import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { MessageModule } from 'primeng/message';
import { ProgressBarModule } from 'primeng/progressbar';
import { TagModule } from 'primeng/tag';

import { AggregationApiService } from '../../api/aggregation-api.service';
import { IscApiError } from '../../api/isc-api-error';
import type { AccountAggregationPhase, AccountAggregationStatus, AggregationKind, TaskStatus } from '../../api/models';
import { PermissionsService } from '../../core/permissions.service';
import { Poller, watchedTaskInterval } from '../../core/poller';
import {
  completionKey,
  completionSeverity,
  formatDuration,
  isTerminal,
  messageText,
  resultCounts,
  taskDuration,
} from '../../shared/display';
import { errorMessage } from '../../shared/trigger-aggregation-dialog.component';

const TERMINAL_PHASES: ReadonlySet<AccountAggregationPhase> = new Set(['COMPLETED', 'CANCELLED', 'TERMINATED']);
/** A just-started task can take a moment to show up in task-status. */
const APPEARANCE_GRACE_MS = 60_000;

export function percent(done: number | undefined, total: number | undefined): number | null {
  if (done === undefined || total === undefined || total <= 0) {
    return null;
  }
  return Math.min(100, Math.round((done / total) * 100));
}

@Component({
  selector: 'app-task-monitor',
  imports: [DatePipe, DecimalPipe, MessageModule, ProgressBarModule, RouterLink, TagModule, TranslatePipe],
  templateUrl: './task-monitor.component.html',
  styleUrl: './task-monitor.component.scss',
})
export class TaskMonitorComponent implements OnInit {
  private readonly api = inject(AggregationApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly permissions = inject(PermissionsService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly taskId = signal('');
  protected readonly kind = signal<AggregationKind>('account');
  protected readonly sourceId = signal<string | null>(null);
  protected readonly sourceName = signal<string | null>(null);

  protected readonly task = signal<TaskStatus | null>(null);
  protected readonly aggregation = signal<AccountAggregationStatus | null>(null);
  protected readonly waiting = signal(false);
  protected readonly notFound = signal(false);
  protected readonly pollError = signal<string | null>(null);
  protected readonly polling = signal(false);
  protected readonly detailUnavailable = signal(false);
  protected readonly now = signal(Date.now());

  protected readonly accountsPercent = computed(() => percent(this.aggregation()?.processedAccounts, this.aggregation()?.totalAccounts));
  protected readonly identitiesPercent = computed(() =>
    percent(this.aggregation()?.processedIdentities, this.aggregation()?.totalIdentities),
  );
  protected readonly elapsed = computed(() => {
    const task = this.task();
    if (task) {
      return formatDuration(taskDuration(task, this.now()));
    }
    const start = Date.parse(this.aggregation()?.start ?? '');
    return Number.isFinite(start) ? formatDuration(this.now() - start) : '—';
  });
  protected readonly counts = computed(() => (this.task() ? resultCounts(this.task() as TaskStatus) : []));
  protected readonly sortedMessages = computed(() => {
    const order = { ERROR: 0, WARN: 1, INFO: 2 } as const;
    return [...(this.task()?.messages ?? [])].sort((a, b) => order[a.type ?? 'INFO'] - order[b.type ?? 'INFO']);
  });

  protected readonly completionKey = completionKey;
  protected readonly completionSeverity = completionSeverity;
  protected readonly messageText = messageText;

  private startedAt = Date.now();
  private aggregationAvailable = true;
  private poller?: Poller;

  ngOnInit(): void {
    const params = this.route.snapshot.paramMap;
    const query = this.route.snapshot.queryParamMap;
    this.taskId.set(params.get('id') ?? '');
    this.kind.set(query.get('kind') === 'entitlement' ? 'entitlement' : 'account');
    this.sourceId.set(query.get('sourceId'));
    this.sourceName.set(query.get('sourceName'));
    this.aggregationAvailable = this.kind() === 'account' && this.permissions.can('getAccountAggregationStatus');
    this.detailUnavailable.set(this.kind() === 'account' && !this.aggregationAvailable);

    this.startedAt = Date.now();
    this.poller = new Poller({
      tick: () => this.tick(),
      interval: watchedTaskInterval,
      visibility: document,
      onError: (err) => this.pollError.set(errorMessage(err)),
    });
    this.polling.set(true);
    this.poller.start();
    const clock = setInterval(() => this.now.set(Date.now()), 1000);
    this.destroyRef.onDestroy(() => {
      this.poller?.stop();
      clearInterval(clock);
    });
  }

  protected refresh(): void {
    this.poller?.refresh();
  }

  /** One polling step; resolves true once the task reached a terminal state. */
  async tick(): Promise<boolean> {
    const id = this.taskId();
    const [aggregation, task] = await Promise.all([this.fetchAggregation(id), this.fetchTask(id)]);
    if (aggregation) {
      this.aggregation.set(aggregation);
    }
    if (task) {
      this.task.set(task);
      this.waiting.set(false);
    }
    this.pollError.set(null);
    this.now.set(Date.now());

    const done =
      this.notFound() ||
      (task ? isTerminal(task) : false) ||
      (!this.permissions.can('getTaskStatus') && aggregation !== null && TERMINAL_PHASES.has(aggregation.status));
    if (done) {
      this.polling.set(false);
    }
    return done;
  }

  private async fetchAggregation(id: string): Promise<AccountAggregationStatus | null> {
    if (!this.aggregationAvailable) {
      return null;
    }
    try {
      const status = await this.api.getAccountAggregationStatus(id);
      if (status.status === 'NOT_FOUND') {
        this.aggregationAvailable = false;
      }
      return status;
    } catch (err) {
      // Detailed status expires about an hour after completion; task-status remains.
      if (err instanceof IscApiError && (err.status === 404 || err.status === 403)) {
        this.permissions.recordDenied(err);
        this.aggregationAvailable = false;
        return null;
      }
      throw err;
    }
  }

  private async fetchTask(id: string): Promise<TaskStatus | null> {
    if (!this.permissions.can('getTaskStatus')) {
      return null;
    }
    try {
      return await this.api.getTaskStatus(id);
    } catch (err) {
      if (err instanceof IscApiError && err.status === 404) {
        if (Date.now() - this.startedAt < APPEARANCE_GRACE_MS && !this.task()) {
          this.waiting.set(true);
        } else {
          this.notFound.set(true);
        }
        return null;
      }
      if (this.permissions.recordDenied(err)) {
        return null;
      }
      throw err;
    }
  }
}
