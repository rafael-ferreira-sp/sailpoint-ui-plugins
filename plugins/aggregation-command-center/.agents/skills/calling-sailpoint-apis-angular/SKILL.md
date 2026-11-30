---
name: calling-sailpoint-apis-angular
description: Use when calling a SailPoint API from this plugin, adding or versioning an endpoint, reading plugin/user/tenant context, or gating UI on permissions. Covers the API version registry (`api-versions.ts`, `endpoints.ts`), `IscApiService.request()`, feature-facing services, filter builders, `PermissionsService`, scopes in `sp-ui-plugin.json`, and the lint rules that block raw paths and `fetch`.
---

# Calling SailPoint APIs in Aggregation Command Center

Every HTTP call goes through one fetch wrapper (`IscHttpClient`, bound in `IscApiService`) and one endpoint registry. Feature code calls endpoints **by key** and never writes a path, `fetch`, `HttpClient`, or `sdk.api.get/post`. ESLint enforces this outside `src/app/api/`.

## Reading context

`SailpointPluginService` (`src/app/core/`, `@core` alias) owns the single SDK instance and the handshake. Read its signals; never create another SDK instance:

```ts
private readonly plugin = inject(SailpointPluginService);
readonly user = this.plugin.user;     // Signal<UserContext | null>, includes capabilities
readonly tenant = this.plugin.tenant; // Signal<TenantContext | null>
readonly status = this.plugin.status; // 'pending' | 'ready' | 'failed'
```

`plugin.getToken()` and `plugin.apiBaseUrl()` exist for `IscApiService` only.

## Versions: `src/app/api/api-versions.ts`

SailPoint versions APIs per service: `/{service}/v{major}/{action}`. `API_SERVICES` maps each service to its base path and version. **This is the only place a version is set.**

- Bump a service: `sources: { basePath: 'sources', version: 'v2' }`. All sources endpoints move.
- Temporary legacy fallback: `version: { legacy: 'v2026' }` gives `/v2026/sources/...`. Legacy collections stop working in Q1 2029.

## Endpoints: `src/app/api/endpoints.ts`

Add one entry per call:

```ts
getSourceSchedules: {
  service: 'sources',
  method: 'GET',
  path: '/{sourceId}/schedules',     // placeholders become typed, required params
  scopes: ['idn:sources:read'],      // any one authorizes; must be in sp-ui-plugin.json
  userLevels: SOURCE_MANAGERS,       // drives PermissionsService.can()
  // version: 'v2',                  // optional per-endpoint override
  // experimental: true,             // sends X-SailPoint-Experimental: true
  // contentType: 'application/json-patch+json',
},
```

Then add a method to a feature-facing service (for example `AggregationApiService`):

```ts
const { data, totalCount } = await this.api.request<Schedule[], 'getSourceSchedules'>('getSourceSchedules', {
  params: { sourceId },
  query: { limit: 50, filters: and(eq('type', 'ACCOUNT_AGGREGATION')) },
});
```

- Build `filters` with `src/app/api/filters.ts` (`eq`, `co`, `inList`, `isNull`, `and`). These quote and escape values.
- For multipart (CSV, form flags), pass a `FormData` body. Omit `body` entirely for endpoints that take none.
- Errors are `IscApiError` (`status`, `endpoint`, `detail`). The client already handles 401 refresh, 429 `Retry-After`, and GET-only retries on 5xx.

## Permissions

Gate UI with `PermissionsService.can('endpointKey')`. It combines the registry `userLevels` with the user's SDK capabilities and any 403s received this session. After a failed call, call `permissions.recordDenied(err)` to hide the action. The server stays authoritative; a plugin token only narrows the user's access.

## Scopes

Add a scope for each new endpoint to `apiScopes` in `sp-ui-plugin.json` (max 20), then run `sail ui-plugins push-manifest`. The registry spec fails if any endpoint has no granted scope. `sail scopes analyze` does not see registry calls, so maintain scopes by hand.

## Tests

`src/app/api/endpoint-registry.spec.ts` lists every endpoint's expected URL. Update it when you add an endpoint or bump a version. Stub `IscApiService.request` (or `AggregationApiService`) in component tests.
