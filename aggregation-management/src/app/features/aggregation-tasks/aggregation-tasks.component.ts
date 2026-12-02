import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';

import { AggregationApiService } from '../../api/aggregation-api.service';
import { PermissionsService } from '../../core/permissions.service';
import { completionKey, completionSeverity } from '../../shared/display';
import { errorMessage } from '../../shared/trigger-aggregation-dialog.component';
import { buildTaskRows, type AggregationTaskRow } from './aggregation-task-rows';

@Component({
  selector: 'app-aggregation-tasks',
  imports: [ButtonModule, DatePipe, MessageModule, TableModule, TagModule, TranslatePipe],
  templateUrl: './aggregation-tasks.component.html',
  styleUrl: './aggregation-tasks.component.scss',
})
export class AggregationTasksComponent implements OnInit {
  private readonly api = inject(AggregationApiService);
  private readonly permissions = inject(PermissionsService);

  protected readonly rows = signal<AggregationTaskRow[]>([]);
  protected readonly loaded = signal(0);
  protected readonly total = signal<number | undefined>(undefined);
  protected readonly truncated = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly canView = computed(() => this.permissions.can('listTaskStatus'));
  protected readonly completionKey = completionKey;
  protected readonly completionSeverity = completionSeverity;

  ngOnInit(): void {
    if (this.canView()) {
      void this.load();
    }
  }

  protected refresh(): void {
    void this.load();
  }

  /** The table template context is untyped; this restores the row type for strict templates. */
  protected asRow(item: unknown): AggregationTaskRow {
    return item as AggregationTaskRow;
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const result = await this.api.listAllTaskStatus();
      this.rows.set(buildTaskRows(result.items));
      this.loaded.set(result.items.length);
      this.total.set(result.total);
      this.truncated.set(result.truncated);
    } catch (err) {
      this.permissions.recordDenied(err);
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
