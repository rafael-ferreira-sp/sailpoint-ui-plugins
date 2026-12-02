# Aggregation Management (Aggregation Command Center)

A full-page UI plugin for SailPoint Identity Security Cloud (ISC), scaffolded with the Sail CLI (`sail ui-plugins init`, Angular starter) and extended with the Aggregation Command Center Phase 1 features. It lets anyone who can see sources do these things in one place:

- Review the source fleet's health and last aggregation results.
- Start account and entitlement aggregations, with a confirmation pop-up for each.
- See and change when aggregations run, with a 24-hour view of the load on the tenant.
- Watch running aggregations live.

The scaffold's build setup, manifest, SDK wiring (`SailpointPluginService`, `provideSailPoint()`), SPDS PrimeNG theme and ngx-translate setup are unchanged. See [`SAILPOINT_PLUGIN_GUIDE_ANGULAR.md`](./SAILPOINT_PLUGIN_GUIDE_ANGULAR.md) for the SDK, manifest, local development and deployment reference.

## Features (Phase 1)

| Page                         | Route         | What it does                                                                                                                                                                                                 |
| ---------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sources                      | `/`           | Server-paged, sortable source grid with name search and a health filter. It shows the last account and entitlement aggregation per source, refreshed every 30 s, and a row menu to start aggregations. |
| Source detail                | `/sources/:id` | Source facts, action buttons and the 20 most recent runs of each kind.                                                                                                                                      |
| Scheduled aggregations       | `/schedules`  | 24-hour load chart and a table of every source's aggregation schedules, with edit and start actions. See [Scheduled aggregations](#scheduled-aggregations). |
| Aggregation Tasks            | `/aggregation-tasks` | A plain list of what `GET /task-status/v1` returns. See [Aggregation Tasks](#aggregation-tasks). |
| Running aggregations         | `/tasks`      | Board of in-progress account and entitlement aggregations across the tenant, refreshed every 20 s.                                                                                                           |
| Live monitor                 | `/tasks/:id`  | Phase, progress bars, results and messages for one aggregation. Polls every 5 s for the first 2 min, then every 10 s, then every 30 s after 10 min. Stops when the task finishes.                             |

Every trigger opens a confirmation pop-up:

- **Aggregate accounts / entitlements:** explains that removed accounts or entitlements are deleted from ISC. It warns if an aggregation of that kind is already running on the source.
- **Re-aggregate all accounts (unoptimized):** the destructive option. You must type the source name exactly to enable the button.
- **Delimited-file sources:** you must choose a CSV before starting.

## Aggregation Tasks

The **Aggregation Tasks** tab (`/aggregation-tasks`) is a separate, simple list of tasks. It does not use the schedule, source or classification logic of the other tabs.

- **Data.** Only `GET /task-status/v1` (registry key `listTaskStatus`, version in `api-versions.ts`). No `filters`, `type` or `sorters` is sent. Pages of 250 are read with `limit`, `offset` and `count=true` (for `X-Total-Count`) until the total is reached or a short page arrives. The bound is 10,000 tasks (40 requests, one after another); past it a warning says how many of the total were loaded. **Refresh** reloads.
- **Columns**, each from one attribute: Source = `target.name`; Aggregation Type = `uniqueName`, as sent; End Time = `completed`; Status = `completionStatus` (`null` reads Running); Number of Objects = `attributes.total` parsed from its numeric string (a dash when missing or not a number). A missing source name, type or end time also shows a dash.
- **De-duplication.** Rows with the same Source, Aggregation Type, Status and Number of Objects collapse to the one with the latest `completed`. A task with no `completed` counts as the latest.
- **Order.** End Time, newest first, with tasks that have no completed time (running) first. Columns are sortable and the table pages (25, 50 or 100 rows).
- **Nothing is filtered out.** Cloud Account Aggregation, resource, refresh and any other task all show, and a task's source does not need to exist in `GET /sources/v1`.
- **Access.** Users without a task-status level see a "no access" message; a `403` is shown as an error.

## Scheduled aggregations

The **Scheduled aggregations** tab (`/schedules`) shows when aggregations run across the fleet.

**Table.** One row per source and aggregation type: source name, source health, aggregation type, mode flag, schedule or frequency, and last aggregation (status, time, number of aggregated objects, `-` when a run reports no count). File sources are skipped. Filter by name, type, health, or by clicking an hour in the chart.

| Mode flag     | Applies to                            | Where the schedule comes from                                                                                       |
| ------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Scheduled** | Account and entitlement aggregation   | The source's configured schedule (`GET /sources/v1/{id}/schedules`). Can be edited here.                            |
| **Unscheduled** | Account and entitlement aggregation | The source has no schedule. A schedule can be created here. It is never shown as Observed.                          |
| **Observed**  | Dataset/resource aggregation, application discovery | Inferred from the `created` times of recent runs (last 30 days, from `task-status`). These types cannot be scheduled through the API, so there is nothing to edit or start. |

**Resource aggregations** get one row per source and resource type. The resource type is the run's `uniqueName` without the ` - <32 hex>` suffix of a manual run, e.g. `Resource Aggregation - (microsoft:agent365)`, shown as "Resource (microsoft:agent365)". The row shows the newest run of that type by `created`: `attributes.total` (a string in the payload, parsed) as the object count, `created` as the time, and `completionStatus` as the status (`null` reads Running). The source is `target.id`, matched to `GET /sources/v1`, then `target.name`; a run whose source is not in that list still gets a row, built from its `target`. "Cloud Account Aggregation" and "Cloud Group Aggregation" runs are never observed rows.

An observed schedule is an estimate ("Typically around 04:00, 16:00", with the run count in a tooltip). A ` - <32 hex>` suffix on `uniqueName` marks a run started by hand, and those are left out when enough other runs remain. Scattered runs read "Irregular" and are not drawn. Fewer than three runs read "Seen at 07:00, too few runs to tell a pattern" and are drawn at the hours they ran, so a single run is a point on the chart at its `created` hour.

**24-hour chart.** Plain CSS, no chart library. One column per hour of the day in the selected display time zone, stacked in two colors: configured (manually scheduled) and observed. A schedule counts once per hour it touches, however often it fires within it. Weekly and monthly schedules count in their hour too; tick "Count only schedules that run every day" to leave them out.

**Time zones.** Pick Tenant, Local or UTC. A cron has no time zone of its own; it runs in the zone of the source's execution environment, and the chart converts it to the display zone:

- SaaS sources run in the org time zone (`GET /org-config/v1`, follows daylight saving).
- VA-connected sources (`source.cluster` set) run in the VA cluster's fixed `gmtOffset` (`GET /managed-clusters/v1`, no daylight saving).

Both calls are Org Admin only. If a user lacks the level, or the call returns `403`, a warning banner explains it, schedules are shown as configured without conversion, and the Tenant option shows the local zone.

**Schedule editor.** Presets only: **Daily** (time of day), **Weekly** (day of week and time), **Monthly** (day 1-28 and time). There is no raw cron input and no delete. Cron is shown as friendly text ("Weekly on Monday at 06:00") everywhere. A cron that matches no preset, for example several runs a day, reads **Custom schedule**, with the raw expression in a tooltip; saving a preset overwrites it. The editor `PATCH`es an existing schedule (JSON Patch replace of `/cronExpression`) and `POST`s a new one when the source has none. Weekly crons are written with Quartz day numbers (`1` = Sunday).

**Confirmation.** Every change goes through a confirmation pop-up: the editor has a review step that shows the old and new schedule before anything is sent, and **Start** opens the same confirmation dialog as the Sources page. **Start** is offered for account and entitlement rows only. There is no task cancellation anywhere in the plugin.

**Loading.** Sources are listed first, then a pool of 4 requests loads schedules (one call per source), the org time zone, the cluster offsets and one scan of recent `task-status` (up to 8 pages of 250, back to 30 days). The scan sends only paging and `sorters=-created`, never a `type` filter. The API does not return tasks in `created` order, so they are sorted client-side, and paging stops only once a whole page is older than the window. Every task is classified by `taskDefinitionSummary.parentName`. It yields the observed dataset/resource and discovery runs and the last account and entitlement run of each source. A source the scan has no run for (nothing within its window) is not dropped: a second phase asks `task-status` for that source's recent tasks with a `sourceId` filter, 20 sources per request, one page, and classifies the result the same way. The table renders as results arrive and a progress bar shows how many requests are done. Results are cached in memory for 5 minutes; **Refresh** bypasses the cache. A `429` is retried by the HTTP client, honouring `Retry-After`.

**Tuning knobs for unverified values** (see [Not yet verified](#not-yet-verified-against-a-tenant)): `PARENT_NAME_MAPPINGS` (parent name to aggregation kind, each entry flagged `verified`) and the fallback tables in [`src/app/shared/task-kind.ts`](src/app/shared/task-kind.ts), and `AUTOMATIC_LAUNCHER_PATTERN` in [`src/app/features/schedules/aggregation-types.ts`](src/app/features/schedules/aggregation-types.ts).

### Who sees what

The plugin is not limited to org admins. It reads the signed-in user's capabilities from the SDK context and hides what would fail:

| User level                            | Sources grid | History columns | Trigger actions | Detailed account progress |
| ------------------------------------- | ------------ | --------------- | --------------- | ------------------------- |
| Org Admin, Source Admin, Source Sub-Admin | yes          | yes             | yes             | yes                       |
| Role Sub-Admin                        | yes          | yes             | no              | no                        |
| Help Desk, Cert Admin, Report Admin, Role Admin | no-access notice | n/a | no              | no (task status only)     |

These defaults come from each endpoint's `userLevels` in [`src/app/api/endpoints.ts`](src/app/api/endpoints.ts). The server is still authoritative. Sub-admins are scoped to some sources, so a `403` hides the related action for the rest of the session (`PermissionsService.recordDenied`). The plugin token can only narrow the user's own access, never widen it.

## API scopes

The manifest keeps the scaffold's `sp:scopes:all` on purpose. The plugin token only narrows the signed-in user's own access, so this never grants more than the user has. The minimum scopes the plugin needs, should the manifest be narrowed later, are `idn:sources:read`, `idn:sources:manage`, `idn:entitlement:manage` and `idn:task-management:read`, plus `idn:org-configs:read` and `idn:remote-client:read` for the Scheduled aggregations time zones (both Org Admin only). The registry spec checks that every endpoint is covered by this list and that the manifest grants it, directly or through `sp:scopes:all`.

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
    concurrency.ts               Bounded-concurrency job runner
    ttl-cache.ts                 In-memory TTL cache with shared in-flight loads
  shared/                      Confirmation dialog, run summary cell, display helpers
    cron.ts                    Quartz cron parser, presets, friendly formatter, hour bucketing
    time-zone.ts               Zone offsets, display zone resolution, conversion
  features/
    fleet/                     Sources grid
    source-detail/             Source page
    tasks/                     Running board and live monitor
    schedules/                 Scheduled aggregations: loader, rows, chart, schedule editor, observed inference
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
2. Make sure the manifest grants one of its scopes. Today `apiScopes` is `sp:scopes:all`, which the team kept on purpose, so nothing changes there. If you later narrow it, `sail ui-plugins push-manifest` must follow. A test fails if an endpoint's scopes aren't covered by the minimum list in `endpoint-registry.spec.ts`, so extend that list when you add an endpoint that needs a new scope.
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

`npm test` runs about 190 unit tests:

- the version registry and resolver, including type-level param checks;
- the fetch wrapper's retry, header and error behaviour;
- filters, permissions and polling;
- the cron parser, presets and formatter, time zone conversion, hour bucketing and observed-schedule inference;
- the schedule loader (bounded concurrency, TTL cache, `403` fallbacks), the schedule editor (`PATCH` vs `POST`, confirmation step) and the tab itself;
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

### Scheduled aggregations tab

Built from the API specification, with these still to be checked in a tenant:

- **Verified against a real `GET /task-status/v1` payload:** the top-level `parentName` is `null`; `taskDefinitionSummary.parentName` and `taskDefinitionSummary.uniqueName` are `Cloud Account Aggregation`, `Cloud Group Aggregation` or `Resource Aggregation`; `type` is `QUARTZ` on all of them; the list is not in `created` order; resource runs have `launched: null`, `executor: null`, `returns: []`, string `attributes` (`total`, `actual_added`, `actual_changed`, `actual_skipped`, `actual_errored`, `actual_deleted`, `optimized`) and `target` = the source (`type: APPLICATION`); a ` - <32 hex>` suffix on `uniqueName` marks a manual run; account and entitlement runs report `attributes.total` as a string and target the source.
- **Parent names still unverified:** `Application Discovery` (discovery) and `Dataset Aggregation` (dataset) in `PARENT_NAME_MAPPINGS` are best guesses; until checked, discovery rows may be missing. Tasks are matched exactly, case-insensitively, on `taskDefinitionSummary.parentName`, then `taskDefinitionSummary.uniqueName`, then `uniqueName` before its first ` - `. A task none of these match is ignored. Only a task with no parentName at all falls back to `type` tokens and name keywords.
- **Task-status is never filtered by `type`.** The documented filters are not relied on. The Sources, Running tasks and trigger-dialog queries keep only `sourceId` and `completionStatus isnull` filters and classify client-side, so they read at most one page of 250 tasks. A source with more than 250 newer tasks of other kinds can show no last run or history there. The Schedules scan cannot filter on `created`, so it reads at most 2000 tasks; a tenant with very many other tasks in 30 days can push runs out of it (the `sourceId` lookup recovers account and entitlement last runs, not observed rows).
- **Manual versus scheduled runs:** the ` - <32 hex>` suffix is read as manual. Whether every scheduled resource run lacks it is not confirmed; `launcher` (a user or `cloudadmin`) does not tell them apart, so `AUTOMATIC_LAUNCHER_PATTERN` is only used for tasks without a `uniqueName`.
- **Discovery runs:** their parent name, counts and `target` have not been seen. The count column shows `-` when a run reports none.
- **Cron shape:** whether `POST`/`PATCH .../schedules` accept the 6-field expressions with numeric weekdays this plugin writes (`0 30 7 ? * 2`), and what an unscheduled source answers on `GET .../schedules` (`200 []` is assumed; `404` is treated the same).
- **`gmtOffset`:** that `GET /managed-clusters/v1` returns `configuration.gmtOffset` for every cluster a source references. Without it, that source's cron hours are plotted unshifted.
- **Org Admin only time zone calls:** the `403` fallback and banner as a Source Admin.
- **Entitlement rows:** there is no flag for "supports entitlement aggregation", so an entitlement row is listed only when the source has an entitlement schedule or a recent entitlement run. Tick "Include sources with no entitlement runs" to create a first schedule.
