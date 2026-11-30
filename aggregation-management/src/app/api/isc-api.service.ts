import { Injectable, inject, signal } from '@angular/core';

import { SailpointPluginService } from '@core/sailpoint-plugin.service';
import type { EndpointKey } from './endpoints';
import { IscHttpClient, type IscResponse, type RequestOptions } from './isc-http-client';

/** Angular binding of `IscHttpClient` to the SDK's token and the tenant base URL. */
@Injectable({ providedIn: 'root' })
export class IscApiService {
  private readonly plugin = inject(SailpointPluginService);
  private readonly _deprecatedEndpoints = signal<readonly string[]>([]);

  /** Endpoints that answered with `X-Deprecated: true` this session. */
  readonly deprecatedEndpoints = this._deprecatedEndpoints.asReadonly();

  private readonly client = new IscHttpClient({
    baseUrl: () => this.plugin.apiBaseUrl(),
    tokens: { getToken: (force) => this.plugin.getToken(force) },
    onDeprecated: (endpoint, url) => {
      console.warn(`[plugin] ${url} (${endpoint}) is deprecated; check api-versions.ts.`);
      this._deprecatedEndpoints.update((list) => [...list, endpoint]);
    },
  });

  request<T, K extends EndpointKey = EndpointKey>(key: K, options: RequestOptions<K>): Promise<IscResponse<T>> {
    return this.client.request<T, K>(key, options);
  }
}
