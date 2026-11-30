# Aggregation Management (Aggregation Command Center)

A full-page UI plugin for SailPoint Identity Security Cloud (ISC), scaffolded with the Sail CLI (`sail ui-plugins init`, Angular starter) and extended with the Aggregation Command Center Phase 1 features. It lets anyone who can see sources do these things in one place:

- Review the source fleet's health and last aggregation results.
- Start account and entitlement aggregations, with a confirmation pop-up for each.
- Watch running aggregations live.

The scaffold's build setup, manifest, SDK wiring (`SailpointPluginService`, `provideSailPoint()`), SPDS PrimeNG theme and ngx-translate setup are unchanged. See [`SAILPOINT_PLUGIN_GUIDE_ANGULAR.md`](./SAILPOINT_PLUGIN_GUIDE_ANGULAR.md) for the SDK, manifest, local development and deployment reference.

## Features (Phase 1)

| Page                         | Route         | What it does                                                                                                                                                                                                 |
| ---------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sources                      | `/`           | Server-paged, sortable source grid with name search and a health filter. It shows the last account and entitlement aggregation per source, refreshed every 30 s, and a row menu to start aggregations. |
| Source detail                | `/sources/:id` | Source facts, action buttons and the 20 most recent runs of each kind.                                                                                                                                      |
| Running aggregations         | `/tasks`      | Board of in-progress account and entitlement aggregations across the tenant, refreshed every 20 s.                                                                                                           |
| Live monitor                 | `/tasks/:id`  | Phase, progress bars, results and messages for one aggregation. Polls every 5 s for the first 2 min, then every 10 s, then every 30 s after 10 min. Stops when the task finishes.                             |

Every trigger opens a confirmation pop-up:

- **Aggregate accounts / entitlements:** explains that removed accounts or entitlements are deleted from ISC. It warns if an aggregation of that kind is already running on the source.
- **Re-aggregate all accounts (unoptimized):** the destructive option. You must type the source name exactly to enable the button.
- **Delimited-file sources:** you must choose a CSV before starting.

### Who sees what

The plugin is not limited to org admins. It reads the signed-in user's capabilities from the SDK context and hides what would fail:

| User level                            | Sources grid | History columns | Trigger actions | Detailed account progress |
| ------------------------------------- | ------------ | --------------- | --------------- | ------------------------- |
| Org Admin, Source Admin, Source Sub-Admin | yes          | yes             | yes             | yes                       |
| Role Sub-Admin                        | yes          | yes             | no              | no                        |
| Help Desk, Cert Admin, Report Admin, Role Admin | no-access notice | n/a | no              | no (task status only)     |

These defaults come from each endpoint's `userLevels` in [`src/app/api/endpoints.ts`](src/app/api/endpoints.ts). The server is still authoritative. Sub-admins are scoped to some sources, so a `403` hides the related action for the rest of the session (`PermissionsService.recordDenied`). The plugin token can only narrow the user's own access, never widen it.

## API scopes

The manifest keeps the scaffold's `sp:scopes:all` on purpose. The plugin token only narrows the signed-in user's own access, so this never grants more than the user has. The minimum scopes Phase 1 needs, should the manifest be narrowed later, are `idn:sources:read`, `idn:sources:manage`, `idn:entitlement:manage` and `idn:task-management:read`. The registry spec checks that every endpoint is covered by this list and that the manifest grants it, directly or through `sp:scopes:all`.

## Prerequisites

- Node.js 24.15+ and npm 11.12+ (`nvm install 24`).
- The SailPoint CLI (`sail`) configured for your tenant, with permission to manage UI plugins.
- A tenant where UI plugins are enabled.

## Run locally

```bash
cd aggregation-management
npm install

# One-time: register the plugin in your tenant from the manifest.
sail ui-plugins create

# Start the dev server (https://localhost:4200) and link it to the tenant.
npm start
sail ui-plugins link
```

`sail ui-plugins link` prints the developer URL. Open that URL in ISC. It has the form `https://<tenant>/ui/plugin/<plugin-id>?spPluginDev=aggregation-management`, where `<plugin-id>` is the plugin instance's UUID (shown by `sail ui-plugins create` and `sail ui-plugins list`), not the alias. `<tenant>` is your tenant's web host, for example `acme.identitynow.com`.

The App Shell loads `https://localhost:4200` in the plugin iframe and completes the SDK handshake. If you open `https://localhost:4200` directly, the UI renders in standalone mode with a "Not connected" banner and makes no API calls.

## Build and deploy

```bash
npm run check                 # lint + format check + tests + production build
npm run build                 # output: dist/aggregation-management/browser
sail ui-plugins upload        # uploads the build for the alias in sp-ui-plugin.json
```

Run `sail ui-plugins push-manifest` whenever `sp-ui-plugin.json` changes, for example after adding an API scope. Builds use relative asset paths, so they work under the plugin's `/ui/plugin/<plugin-id>/` route. `sail ui-plugins upload` prints the plugin's URL.

## Scripts

| Script                 | Purpose                                  |
| ---------------------- | ---------------------------------------- |
| `npm start`            | Dev server over HTTPS on port 4200.      |
| `npm test`             | Unit tests (Vitest via `ng test`), watch mode when interactive. |
| `npm run test:ci`      | Unit tests, once.                        |
| `npm run lint`         | ESLint, including the API guard rules.   |
| `npm run format`       | Prettier write.                          |
| `npm run check`        | Everything CI runs.                      |

## Layout

```text
sp-ui-plugin.json              Plugin manifest: alias, full-page slot, API scopes (`sp:scopes:all`, kept on purpose)
public/i18n/en.json            All UI text
src/app/
  api/
    api-versions.ts            Service -> API version config (the one place to change versions)
    endpoints.ts               Endpoint registry: every call the plugin makes, by key
    endpoint-resolver.ts       Key + params -> versioned URL
    isc-http-client.ts         fetch wrapper: token, retries, rate limits, errors, deprecation
    isc-api.service.ts         Angular binding of the client to the SDK token and tenant URL
    aggregation-api.service.ts Feature-facing calls (sources, triggers, task status)
    filters.ts                 Safe ISC filter expression builders
    models.ts                  Response types
  core/
    sailpoint-plugin.service.ts  SDK singleton, handshake, getToken(), tenant API URL
    permissions.service.ts       Capability + 403 based gating
    poller.ts                    Sequential polling with backoff and tab-visibility pause
  shared/                      Confirmation dialog, run summary cell, display helpers
  features/
    fleet/                     Sources grid
    source-detail/             Source page
    tasks/                     Running board and live monitor
```

## API versions and the endpoint registry

ISC is moving from collection-wide API versions (`/v3`, `/beta`, `/v2024` to `/v2026`) to [per-service versioning](https://developer.sailpoint.com/docs/api/api-versioning-strategy). In that scheme, paths look like `/{service}/v{major}/{action}`, for example `/sources/v1/{id}/load-accounts`. Each service moves to a new major version on its own, and only for breaking changes. The legacy collections remain supported until Q2 2028 and stop working in Q1 2029.

The plugin keeps all of this in two files under `src/app/api/`. Feature code never writes a path.

### `api-versions.ts`: one version per service

```ts
export const API_SERVICES = {
  sources: { basePath: 'sources', version: 'v1' },
  accountAggregations: { basePath: 'account-aggregations', version: 'v1' },
  taskStatus: { basePath: 'task-status', version: 'v1' },
} as const satisfies Record<string, ServiceConfig>;
```

**Bump a service.** Change one value, for example `sources: { basePath: 'sources', version: 'v2' }`. Every sources endpoint then resolves to `/sources/v2/...`. Then run `npm test`. The registry spec lists the expected URL of every endpoint, so its failure shows exactly which paths changed; update those expectations. Adjust the response models in `models.ts` if the new version's contract differs.

**Fall back to a legacy collection.** Use `version: { legacy: 'v2026' }` (or `'v3'`, `'beta'`, `'v2024'`, `'v2025'`) for a service. This gives the old version-first layout, for example `/v2026/sources/...`. Use it only as a temporary escape hatch: legacy collections stop working in Q1 2029.

### `endpoints.ts`: every call, by key

```ts
startAccountAggregation: {
  service: 'sources',
  method: 'POST',
  path: '/{id}/load-accounts',
  scopes: ['idn:sources:manage'],
  userLevels: SOURCE_MANAGERS,
},
```

| Field          | Meaning                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| `service`      | Key in `API_SERVICES`. It supplies the base path and the version.                                           |
| `path`         | Action path after `/{service}/{version}`. `{name}` placeholders become required, URL-encoded params.        |
| `version`      | Optional per-endpoint override, for breaking changes that move a single endpoint to `v2`.                  |
| `experimental` | Sends `X-SailPoint-Experimental: true`, which experimental endpoints require.                              |
| `contentType`  | Body media type for JSON bodies (`application/json-patch+json` for PATCH). `FormData` is sent as multipart. |
| `scopes`       | OAuth scopes, any one of which authorizes the call. At least one must be in `sp-ui-plugin.json`.            |
| `userLevels`   | User levels allowed to call it. These drive UI gating.                                                       |

Call an endpoint by key through `IscApiService`. Path params are type-checked against the placeholders, so `getSource` without `id` doesn't compile:

```ts
await this.api.request<Source, 'getSource'>('getSource', { params: { id } });
```

### Adding an endpoint

1. Add the entry to `API_ENDPOINTS`, adding its service to `API_SERVICES` first if it's new.
2. Make sure the manifest grants one of its scopes. Today `apiScopes` is `sp:scopes:all`, which the team kept on purpose, so nothing changes there. If you later narrow it, `sail ui-plugins push-manifest` must follow. A test fails if an endpoint's scopes aren't covered by the Phase 1 minimum list in `endpoint-registry.spec.ts`, so extend that list when you add an endpoint that needs a new scope.
3. Add a method to a feature-facing service such as `AggregationApiService`.

### Deprecation

When a response carries `X-Deprecated: true`, the client logs a warning once per endpoint. The app also shows a banner listing the deprecated endpoints, so a needed version bump is visible during testing.

### Guard rails

- **All HTTP goes through `IscHttpClient`.** It adds the bearer token from `getToken()`. On a `401`, it refreshes the token once and retries. On a `429`, it honours `Retry-After`. It retries GETs, and only GETs, after a `502`/`503`/`504` or a network error. It reads `X-Total-Count` and raises `IscApiError` with the server message.
- **ESLint blocks bypasses.** Outside `src/app/api/`, it rejects:
  - string literals that look like API paths (`/sources/v1/...`, `/v3/...`, `/beta/...`);
  - global `fetch`;
  - `sdk.api` calls;
  - `@angular/common/http`.

  `HttpClient` is used only to load translation files.

## Testing

`npm test` runs about 90 unit tests:

- the version registry and resolver, including type-level param checks;
- the fetch wrapper's retry, header and error behaviour;
- filters, permissions and polling;
- the confirmation dialog rules, fleet gating, the monitor's terminal and 404 handling, and the app shell banners.

Tests use stubbed SDK context and API services. Nothing calls a tenant.

## Not yet verified against a tenant

These parts are built from the API specification and still need checking in a real tenant:

- That the per-service `v1` paths are served for every Phase 1 endpoint.
- How task-status `target` maps tasks to sources in the history columns.
- Who may call `load-entitlements`: the spec's user levels and description disagree.
- That direct sources accept a body-less trigger, and file sources a multipart CSV.
- The `disableOptimization` flag.
- `X-Deprecated` responses.
- The token's effective scopes.
- Theme, routing and handshake inside the App Shell.
