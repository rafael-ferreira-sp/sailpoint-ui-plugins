import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';

import { AggregationApiService, type StartedAggregation } from '../api/aggregation-api.service';
import { IscApiError } from '../api/isc-api-error';
import type { Source } from '../api/models';
import { PermissionsService } from '../core/permissions.service';
import { isFileSource } from './display';

export type TriggerAction = 'account' | 'entitlement' | 'unoptimized';

export interface TriggerRequest {
  readonly source: Source;
  readonly action: TriggerAction;
}

export interface TriggerResult {
  readonly source: Source;
  readonly started: StartedAggregation;
}

/**
 * Confirmation pop-up for every aggregation trigger. Unoptimized re-aggregation
 * additionally requires typing the source name; file sources require a CSV.
 */
@Component({
  selector: 'app-trigger-aggregation-dialog',
  imports: [ButtonModule, DialogModule, FormsModule, InputTextModule, MessageModule, TranslatePipe],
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

  protected readonly typedName = signal('');
  protected readonly file = signal<File | null>(null);
  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly alreadyRunning = signal(false);

  protected readonly visible = computed(() => this.request() !== null);
  protected readonly needsFile = computed(() => {
    const req = this.request();
    return req !== null && isFileSource(req.source);
  });
  protected readonly needsTypedName = computed(() => this.request()?.action === 'unoptimized');
  protected readonly nameMatches = computed(() => this.typedName().trim() === this.request()?.source.name);
  protected readonly canSubmit = computed(
    () =>
      this.request() !== null &&
      !this.submitting() &&
      (!this.needsFile() || this.file() !== null) &&
      (!this.needsTypedName() || this.nameMatches()),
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
      const started =
        req.action === 'entitlement'
          ? await this.api.startEntitlementAggregation(req.source.id, { file })
          : await this.api.startAccountAggregation(req.source.id, { file, disableOptimization: req.action === 'unoptimized' });
      this.started.emit({ source: req.source, started });
    } catch (err) {
      this.error.set(
        this.permissions.recordDenied(err)
          ? this.translate.instant('confirm.forbidden')
          : this.translate.instant('confirm.failed', { message: errorMessage(err) }),
      );
    } finally {
      this.submitting.set(false);
    }
  }

  private reset(req: TriggerRequest | null): void {
    this.typedName.set('');
    this.file.set(null);
    this.error.set(null);
    this.submitting.set(false);
    this.alreadyRunning.set(false);
    if (req && this.permissions.can('listTaskStatus')) {
      const kind = req.action === 'entitlement' ? 'entitlement' : 'account';
      this.api
        .listRunningAggregations(kind, req.source.id)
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
