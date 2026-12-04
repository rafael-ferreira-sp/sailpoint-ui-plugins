import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { MessageModule } from 'primeng/message';

import { AggregationApiService, type StartedAggregation } from '../api/aggregation-api.service';
import { IscApiError } from '../api/isc-api-error';
import type { AggregationKind, Source, SourceDataset } from '../api/models';
import { PermissionsService } from '../core/permissions.service';
import { isFileSource } from './display';

export type TriggerAction = AggregationKind;

export interface TriggerRequest {
  readonly source: Source;
  readonly action: TriggerAction;
  /** Entitlements: every group schema of the source, all aggregated by one run. */
  readonly groupSchemas?: readonly string[];
  /** Datasets: the dataset to aggregate. */
  readonly dataset?: SourceDataset;
  /** Row the run belongs to, passed back with the result. */
  readonly rowKey?: string;
}

export interface TriggerResult {
  readonly source: Source;
  readonly started: StartedAggregation;
  readonly rowKey?: string;
  readonly dataset?: SourceDataset;
}

/**
 * Confirmation pop-up for every Run: account, entitlement (all group schemas of the source)
 * and dataset aggregations. File sources require a CSV for accounts and entitlements. A
 * disabled dataset can still be run, with a warning; a server rejection is shown in full.
 */
@Component({
  selector: 'app-trigger-aggregation-dialog',
  imports: [ButtonModule, DialogModule, MessageModule, TranslatePipe],
  templateUrl: './trigger-aggregation-dialog.component.html',
  styleUrl: './trigger-aggregation-dialog.component.scss',
})
export class TriggerAggregationDialogComponent {
  private readonly api = inject(AggregationApiService);
  private readonly permissions = inject(PermissionsService);
  private readonly translate = inject(TranslateService);

  readonly request = input<TriggerRequest | null>(null);
  readonly closed = output<void>();
  readonly started = output<TriggerResult>();

  protected readonly file = signal<File | null>(null);
  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly alreadyRunning = signal(false);

  protected readonly visible = computed(() => this.request() !== null);
  protected readonly needsFile = computed(() => {
    const req = this.request();
    return req !== null && req.action !== 'dataset' && isFileSource(req.source);
  });
  protected readonly datasetDisabled = computed(() => {
    const req = this.request();
    return req?.action === 'dataset' && req.dataset?.aggregationEnabled !== true;
  });
  protected readonly schemaList = computed(() => (this.request()?.groupSchemas ?? []).filter(Boolean).join(', '));
  protected readonly datasetName = computed(() => {
    const dataset = this.request()?.dataset;
    return dataset ? dataset.name || dataset.id : '';
  });
  protected readonly canSubmit = computed(
    () => this.request() !== null && !this.submitting() && (!this.needsFile() || this.file() !== null),
  );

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

  protected onFileSelected(event: Event): void {
    const files = (event.target as HTMLInputElement).files;
    this.file.set(files && files.length > 0 ? files[0] : null);
  }

  protected async confirm(): Promise<void> {
    const req = this.request();
    if (!req || !this.canSubmit()) {
      return;
    }
    this.submitting.set(true);
    this.error.set(null);
    const file = this.file() ?? undefined;
    try {
      let started: StartedAggregation;
      if (req.action === 'dataset' && req.dataset) {
        started = await this.api.startDatasetAggregation(req.source.id, req.dataset.id);
      } else if (req.action === 'entitlement') {
        started = await this.api.startEntitlementAggregation(req.source.id, { file });
      } else {
        started = await this.api.startAccountAggregation(req.source.id, { file });
      }
      this.started.emit({ source: req.source, started, rowKey: req.rowKey, dataset: req.dataset });
    } catch (err) {
      this.error.set(
        this.permissions.recordDenied(err)
          ? this.translate.instant('confirm.forbidden')
          : this.translate.instant('confirm.failed', { message: serverErrorText(err) }),
      );
    } finally {
      this.submitting.set(false);
    }
  }

  private reset(req: TriggerRequest | null): void {
    this.file.set(null);
    this.error.set(null);
    this.submitting.set(false);
    this.alreadyRunning.set(false);
    if (req && this.permissions.can('listTaskStatus')) {
      this.api
        .listRunningAggregations(req.action, req.source.id)
        .then((running) => {
          if (this.request() === req) {
            this.alreadyRunning.set(running.length > 0);
          }
        })
        .catch(() => undefined);
    }
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof IscApiError) {
    return err.detail ?? `HTTP ${err.status}`;
  }
  return err instanceof Error ? err.message : String(err);
}

/** The server's message with its HTTP status, e.g. `Dataset is disabled (HTTP 400)`. */
export function serverErrorText(err: unknown): string {
  if (err instanceof IscApiError) {
    return err.detail ? `${err.detail} (HTTP ${err.status})` : `HTTP ${err.status}`;
  }
  return errorMessage(err);
}
