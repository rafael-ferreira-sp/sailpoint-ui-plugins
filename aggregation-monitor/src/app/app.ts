import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { MessageModule } from 'primeng/message';
import { TagModule } from 'primeng/tag';
import { ToastModule } from 'primeng/toast';
import { filter } from 'rxjs/operators';

import { SailpointPluginService } from '@core';
import { IscApiService } from './api/isc-api.service';

@Component({
  selector: 'app-root',
  imports: [MessageModule, RouterOutlet, TagModule, ToastModule, TranslatePipe],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit {
  private readonly plugin = inject(SailpointPluginService);
  private readonly api = inject(IscApiService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly context = this.plugin.context;
  protected readonly status = this.plugin.status;
  protected readonly deprecated = computed(() => this.api.deprecatedEndpoints().join(', '));
  protected readonly statusSeverity = { pending: 'warn', ready: 'success', failed: 'danger' } as const;

  ngOnInit(): void {
    const initialSubPath = this.plugin.context()?.page.subPath ?? '';
    let initialNavigationHandled = false;

    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        const subPath = event.urlAfterRedirects.replace(/^\//, '');
        // The restore navigation must not overwrite the deep-linked host URL it came from.
        if (!initialNavigationHandled) {
          initialNavigationHandled = true;
          return;
        }
        if (this.plugin.apiReady()) {
          this.plugin.setRoute(subPath).catch((err) => {
            console.warn('[plugin] Failed to report route change to the host.', err);
          });
        }
      });

    this.router.navigateByUrl(`/${initialSubPath}`).catch((err) => {
      console.warn('[plugin] Failed to perform the initial route navigation.', err);
    });
  }
}
