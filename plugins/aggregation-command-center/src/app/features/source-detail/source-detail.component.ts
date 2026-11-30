import { DatePipe, LowerCasePipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';

import { AggregationApiService } from '../../api/aggregation-api.service';
import type { AggregationKind, Source, TaskStatus } from '../../api/models';
import { PermissionsService } from '../../core/permissions.service';
import {
  HEALTH_SEVERITY,
  changeSummary,
  completionKey,
  completionSeverity,
  formatDuration,
  healthState,
  taskDuration,
} from '../../shared/display';
import {
  TriggerAggregationDialogComponent,
  errorMessage,
  type TriggerAction,
  type TriggerRequest,
  type TriggerResult,
} from '../../shared/trigger-aggregation-dialog.component';

const HISTORY_SIZE = 20;

@Component({
  selector: 'app-source-detail',
  imports: [
    ButtonModule,
    DatePipe,
    LowerCasePipe,
    MessageModule,
    RouterLink,
    TableModule,
    TagModule,
    TranslatePipe,
    TriggerAggregationDialogComponent,
  ],
  templateUrl: './source-detail.component.html',
  styleUrl: './source-detail.component.scss',
})
export class SourceDetailComponent implements OnInit {
  private readonly api = inject(AggregationApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly messages = inject(MessageService);
  private readonly translate = inject(TranslateService);
  protected readonly permissions = inject(PermissionsService);

  protected readonly source = signal<Source | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly history = signal<Readonly<Record<AggregationKind, TaskStatus[]>>>({ account: [], entitlement: [] });
  protected readonly historyError = signal<string | null>(null);
  protected readonly trigger = signal<TriggerRequest | null>(null);

  protected readonly kinds: readonly AggregationKind[] = ['account', 'entitlement'];
  protected readonly canSeeHistory = computed(() => this.permissions.can('listTaskStatus'));
  protected readonly health = computed(() => {
    const source = this.source();
    return source ? healthState(source) : null;
  });

  protected readonly healthSeverity = HEALTH_SEVERITY;
  protected readonly completionKey = completionKey;
  protected readonly completionSeverity = completionSeverity;
  protected readonly changeSummary = changeSummary;

  ngOnInit(): void {
    void this.load(this.route.snapshot.paramMap.get('id') ?? '');
  }

  protected duration(task: TaskStatus): string {
    return formatDuration(taskDuration(task));
  }

  protected open(action: TriggerAction): void {
    const source = this.source();
    if (source) {
      this.trigger.set({ source, action });
    }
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

  private async load(id: string): Promise<void> {
    try {
      this.source.set(await this.api.getSource(id));
    } catch (err) {
      this.permissions.recordDenied(err);
      this.loadError.set(errorMessage(err));
      return;
    }
    if (!this.canSeeHistory()) {
      return;
    }
    try {
      const [account, entitlement] = await Promise.all([
        this.api.listRecentAggregations('account', [id], HISTORY_SIZE),
        this.api.listRecentAggregations('entitlement', [id], HISTORY_SIZE),
      ]);
      this.history.set({ account, entitlement });
    } catch (err) {
      this.permissions.recordDenied(err);
      this.historyError.set(errorMessage(err));
    }
  }
}
