import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { SailpointPluginService } from '@core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { MenuItem } from 'primeng/api';
import { MenuModule } from 'primeng/menu';
import { TagModule } from 'primeng/tag';
import { filter } from 'rxjs/operators';

@Component({
  selector: 'app-root',
  imports: [MenuModule, RouterOutlet, TagModule, TranslatePipe],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit {
  private readonly plugin = inject(SailpointPluginService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly translate = inject(TranslateService);

  // Plugin display name. The SailPoint CLI (`sail ui-plugins init`) rewrites the
  // 'starter' literal to the name the user provides. The name is not UI copy, so
  // it stays out of the catalogs; the greeting passes it in as a parameter.
  protected readonly title = signal('aggregation-management');
  protected readonly context = this.plugin.context;
  protected readonly status = this.plugin.status;
  protected navigationItems: MenuItem[] = [];
  protected readonly handshakeSeverity = {
    pending: 'warn',
    ready: 'success',
    failed: 'danger',
  } as const;

  ngOnInit(): void {
    this.translate
      .stream(['nav.overview', 'nav.workflows', 'nav.apiExamples'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((labels) => {
        this.navigationItems = [
          {
            label: labels['nav.overview'],
            routerLink: '/',
            routerLinkActiveOptions: { exact: true },
          },
          {
            label: labels['nav.workflows'],
            routerLink: '/workflows',
          },
          {
            label: labels['nav.apiExamples'],
            routerLink: '/api-examples',
          },
        ];
      });

    // The host may have deep-linked to a sub-route (e.g. after a reload of
    // /ui/plugin/starter/workflows). The SDK derives that plugin-relative route
    // as `page.subPath`; the explicit navigation below restores it. Initial
    // navigation is disabled in app.config so the router never tries to match
    // the iframe's index.html path, so this is the plugin's first route.
    const initialSubPath = this.plugin.context()?.page.subPath ?? '';
    let initialNavigationHandled = false;

    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((event) => {
        // Path routes look like '/workflows' — strip the leading slash to get
        // the plugin-relative sub-path the host expects ('' for the start route).
        const subPath = event.urlAfterRedirects.replace(/^\//, '');

        if (!initialNavigationHandled) {
          // Suppress the broadcast for the restore navigation, so the route we
          // just adopted never overwrites the deep-linked host URL it came from.
          initialNavigationHandled = true;
          return;
        }

        // Report the route to the host via the SDK so it mirrors it in the
        // browser URL. Only meaningful once the handshake is ready; standalone
        // dev has no App Shell to talk to.
        if (this.plugin.apiReady()) {
          this.plugin.setRoute(subPath).catch((err) => {
            console.warn('[plugin] Failed to report route change to the host.', err);
          });
        }
      });

    // Perform the first navigation now that the listener is wired, restoring a
    // deep-linked sub-path or falling back to the start route.
    this.router.navigateByUrl(`/${initialSubPath}`).catch((err) => {
      console.warn('[plugin] Failed to perform the initial route navigation.', err);
    });
  }
}
