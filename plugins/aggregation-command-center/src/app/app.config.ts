import { provideHttpClient, withFetch } from '@angular/common/http';
import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withDisabledInitialNavigation } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { provideTranslateHttpLoader } from '@ngx-translate/http-loader';
import { MessageService } from 'primeng/api';
import { providePrimeNG } from 'primeng/config';
import { firstValueFrom } from 'rxjs';

import { SailpointPluginService } from '@core';
// These will be imported from the SailPoint Design System package when available.
import spdsPrimePreset, { SPDS_DARK_MODE_SELECTOR, SPDS_THEME_PREFIX } from '@core/spds-prime-theme';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // The iframe document is always the plugin's index.html, so initial
    // navigation is disabled (it would match no route); app.ts performs the
    // first navigation, restoring any deep-linked route from `page.subPath`.
    provideRouter(routes, withDisabledInitialNavigation()),
    // HttpClient only loads the static translation catalogs. SailPoint API
    // calls go through IscApiService (src/app/api), never HttpClient.
    provideHttpClient(withFetch()),
    providePrimeNG({
      theme: {
        preset: spdsPrimePreset,
        options: { darkModeSelector: SPDS_DARK_MODE_SELECTOR, prefix: SPDS_THEME_PREFIX },
      },
    }),
    MessageService,
    provideTranslateService({
      fallbackLang: 'en',
      loader: provideTranslateHttpLoader({ prefix: 'i18n/', suffix: '.json', useHttpBackend: true }),
    }),
    // Resolve the App Shell handshake once, before the app renders, so the
    // first API call has a token and base URL.
    provideAppInitializer(async () => {
      try {
        await inject(SailpointPluginService).whenReady();
      } catch (err) {
        // Standalone dev (no App Shell parent) or a failed handshake: let the
        // app render its "open from Identity Security Cloud" state.
        console.warn('[plugin] App Shell handshake did not complete during startup.', err);
      }
    }),
    provideAppInitializer(async () => {
      const translate = inject(TranslateService);
      try {
        await firstValueFrom(translate.use(navigator.language));
      } catch (err) {
        console.warn('[plugin] Failed to load translations during startup.', err);
      }
    }),
  ],
};
