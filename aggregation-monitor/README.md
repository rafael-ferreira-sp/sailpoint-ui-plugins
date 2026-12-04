# Aggregation Monitor

A full-page UI plugin for SailPoint Identity Security Cloud (ISC), scaffolded with the Sail CLI (`sail ui-plugins init`, Angular starter). It has one view: every source with its schemas and datasets, how each is aggregated (scheduled, unscheduled, automatic or disabled), the last run and its result, and the typical run time. It opens straight on that view (`/monitor`); any other route redirects there.

From that view you can:

- See every source, its health, its account schema, one row per entitlement (group) schema and one row per dataset.
- Create or change the account or entitlement schedule of a source (presets only), after a confirmation step.
- Run an account, entitlement or dataset aggregation, after a confirmation pop-up.

There is no cancel and no delete anywhere: no task cancellation, no schedule delete, no dataset create, edit or delete-objects. The scaffold's build setup, manifest, SDK wiring (`SailpointPluginService`, `provideSailPoint()`), SPDS PrimeNG theme and ngx-translate setup are unchanged. See [`SAILPOINT_PLUGIN_GUIDE_ANGULAR.md`](./SAILPOINT_PLUGIN_GUIDE_ANGULAR.md) for the SDK, manifest, local development and deployment reference.

Earlier versions had a Scheduled aggregations view built from task history, and before that a Sources grid, a source page, a running-aggregations board, a live task monitor and an Aggregation Tasks list. They were replaced; the git history has them.

## The monitor view

### Rows

Rows come from the inventory, not from task history, so an object that never ran still has a row. The table is grouped by source; the group header shows the source name, its connector and a health badge. Under it:

| Row              | One per                                   | Built from                                                                                                                         |
| ---------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Accounts**     | source with an account schema             | `GET /sources/v1/{id}/schemas`. The caption names the account schema.                                                              |
| **Entitlements** | group schema                              | The schemas the account schema's attributes point to (`attributes[].schema`), or a schema named `group` when none are referenced.   |
| **Dataset**      | dataset                                   | `GET /sources/v1/{id}/datasets` (experimental). Shows the dataset name, its id and its resources as chips.                         |

File sources and `NO_AGGREGATION` sources are not listed. Until a source's schemas load, the schema references in the source list stand in.

**Entitlement schemas share one schedule and one run.** The API has no per-schema entitlement aggregation: `load-entitlements` aggregates every group schema of the source, and there is one `GROUP_AGGREGATION` schedule per source. So every entitlement row of a source shows the same schedule and the same last run (the newest `Cloud Group Aggregation` task with `target.id` = the source). The caption says so. **Run** on any of them opens a confirmation that says it aggregates all entitlement schemas of that source and names them. **Schedule** on any of them edits the shared source schedule, and the editor says so. The chart counts the shared schedule once.

### Columns

| Column            | Content                                                                                                                                                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema / dataset  | Icon, label and caption.                                                                                                                                                                                                                      |
| Source health     | On the group header: Healthy, Unhealthy or Not checked, from the list-level `healthy` and `status` fields of `GET /sources/v1` only. No per-source health call.                                                                               |
| Mode              | **Scheduled** or **Unscheduled** for accounts and entitlements (from `GET /sources/v1/{id}/schedules`). **Auto** for a dataset with `aggregationEnabled: true`, otherwise **Disabled**.                                                        |
| Schedule          | Friendly cron text ("Daily at 06:00", "Weekly on Monday at 06:00") and the zone it runs in; **Custom schedule** for a cron that matches no preset, with the raw expression only in a tooltip. Auto datasets show the observed pattern instead. |
| Last run          | Status badge (Success, Warning, Error, Running) and time, or **No run found (90 days)** when task history holds no run for it.                                                                                                                  |
| Results           | Objects aggregated (`attributes.total`, a string in real payloads), added and changed, and an error badge for `actual_errored`. `-` when a count is missing.                                                                                  |
| Typical time      | Median of the last up to 10 Success or Warning runs in the last 30 days. Fewer than 3 runs show the run count, e.g. "47 s (runs: 1)". A tooltip shows the range.                                                                               |
| Actions           | **Run** (accounts, entitlements, datasets) and **Schedule** / **Edit schedule** (accounts and entitlements only), each behind a confirmation pop-up.                                                                                           |

Above the table: four summary cards (sources, unhealthy sources, unscheduled rows, rows with no run found; each card filters the table), a 24-hour chart, and a sticky filter bar with search, type, mode, health and last-result filters, a clear button and the row count ("12 of 40 rows"). The table header is sticky too, and the table pages at 50 rows.

### Datasets

- **Matching runs.** Dataset runs are `Resource Aggregation` tasks. Their `uniqueName` holds a token in parentheses, e.g. `Resource Aggregation - (azure:foundry)`; a run matches the dataset whose `id` or one of whose `resources[].id` equals that token (case-insensitive). A run started from this plugin is also matched by the task id that `…/aggregate` returned. Runs whose token matches no listed dataset get a row of their own, marked "Seen in task history, not in the source's dataset list".
- **Never ran.** A dataset with no matching task in the 90 days that task-status keeps shows **No run found (90 days)**.
- **Observed pattern.** Auto datasets cannot be scheduled through the API. The Schedule column shows when they typically run ("Typically around 04:00, 16:00", "Irregular", or "Seen at 07:00, too few runs to tell a pattern"), inferred from the last 30 days.
- **Run.** Sends an empty body (no editor). Run is also offered on a **Disabled** dataset: its confirmation shows a warning that the dataset is disabled, and if the server rejects it the dialog shows the server's message with its HTTP status.
- **Datasets unavailable.** The dataset endpoints are experimental (`X-SailPoint-Experimental: true`). If the list fails for a source, for any reason, that source gets a **Datasets unavailable** row and a banner appears; the source's accounts and entitlements rows and its other data keep working, and the dataset runs seen in history are still listed. A failure here never hides an endpoint for the session.

### 24-hour chart

Plain CSS, no chart library. One column per hour of the day in the display time zone, stacked in two colors: **Scheduled** (account and entitlement schedules) and **Auto (observed from runs)** (Auto datasets). Disabled datasets are left out. A schedule counts once per hour it touches. Tick "Count only schedules that run every day" to leave weekly and monthly schedules out. Click a column to filter the table to that hour.

### Time zones

Pick Tenant, Local or UTC. A cron runs in the zone of the source's execution environment, and the view converts it to the display zone:

- SaaS sources run in the org time zone (`GET /org-config/v1`, follows daylight saving).
- VA-connected sources (`source.cluster` set) run in the VA cluster's fixed `gmtOffset` (`GET /managed-clusters/v1`, no daylight saving).

Both calls are Org Admin only. If a user lacks the level, or the call returns `403`, a banner explains it, schedules are shown as configured without conversion, and the Tenant option shows the local zone.

### Schedule editor

Presets only: **Daily** (time of day), **Weekly** (day of week and time), **Monthly** (day 1-28 and time). No raw cron input and no delete. The editor has a review step that shows the old and new schedule before anything is sent. It `PATCH`es an existing schedule (JSON Patch replace of `/cronExpression`) and `POST`s a new one. Weekly crons use Quartz day numbers (`1` = Sunday). Schedules exist only for accounts (`ACCOUNT_AGGREGATION`) and entitlements (`GROUP_AGGREGATION`).

### Run confirmations

- **Accounts / entitlements:** explains that removed accounts or entitlements are deleted from ISC, and warns if an aggregation of that kind is already running on the source. The entitlement dialog names every group schema it covers.
- **Datasets:** names the dataset, warns when it is disabled, sends no body.
- **Delimited-file sources:** you must choose a CSV first (file sources are not listed, so this applies only if they are added later).

After a run starts, the page stays where it is and shows a message; use **Refresh** to see the new run.

### Loading and rate limiting

Progressive: the source list comes first, then a pool of 4 workers loads, per source in name order, its schedules, schemas and datasets, plus the org time zone, the cluster offsets and one scan of recent `task-status` (up to 8 pages of 250, back 30 days; paging and `sorters=-created` only, never a `type` filter). Rows appear as soon as the sources arrive and fill in as each part lands (skeletons mark what is still loading), and a progress bar counts the requests. Sources the scan has no account run for, no entitlement run despite group schemas or a group schedule, or no dataset run despite datasets, get a second `task-status` lookup by `sourceId` (20 sources per request, one page). Task-status keeps 90 days and cannot be filtered by `created`.

`IscHttpClient` has a client-side sliding-window limiter of **80 request starts per 10 s** (the gateway allows 100 per 10 s per client and API version), applied before every attempt including retries. A `429` is still retried, honouring `Retry-After`. Results are cached in memory for 5 minutes; **Refresh** bypasses the cache. Sources whose dataset list came back empty are remembered for the session and not asked again.

### Who sees what

The plugin reads the signed-in user's capabilities from the SDK context and hides what would fail:

| User level                                      | Sees the view    | Runs aggregations, edits schedules | Time zone and VA offsets |
| ----------------------------------------------- | ---------------- | ---------------------------------- | ------------------------ |
| Org Admin                                       | yes              | yes                                | yes                      |
| Source Admin                                    | yes              | yes                                | no (fallback + banner)   |
| Source Sub-Admin                                | their sources    | yes                                | no (fallback + banner)   |
| Role Sub-Admin                                  | yes (read only)  | no                                 | no (fallback + banner)   |
| Help Desk, Cert Admin, Report Admin, Role Admin | no-access notice | no                                 | no                       |

A Source Sub-Admin who is not also an Org Admin or Source Admin gets `for-subadmin=me` on `GET /sources/v1`, as the API requires for that level. These defaults come from each endpoint's `userLevels` in [`src/app/api/endpoints.ts`](src/app/api/endpoints.ts). The server is still authoritative: a `403` hides the related action for the rest of the session (`PermissionsService.recordDenied`), except on the experimental dataset endpoints, whose failures stay scoped to the source.

## API scopes

The manifest keeps the scaffold's `sp:scopes:all` on purpose. The plugin token only narrows the signed-in user's own access, so this never grants more than the user has. Should the manifest be narrowed later, the minimum scopes are:

- `idn:sources:read`, `idn:sources:manage` (sources, schedules, datasets list, account aggregation; `manage` also covers dataset aggregation);
- `idn:entitlement:manage` (entitlement aggregation);
- **new:** `idn:source-schema:read` (`GET …/schemas`) and `idn:sources:aggregate` (`POST …/datasets/{datasetId}/aggregate`);
- `idn:task-management:read` (task status);
- `idn:org-configs:read` and `idn:remote-client:read` for the time zones (both Org Admin only).

The registry spec checks that every endpoint is covered by this list and that the manifest grants it, directly or through `sp:scopes:all`.

## Prerequisites

- Node.js 24.15+ and npm 11.12+ (`nvm install 24`).
- The SailPoint CLI (`sail`) configured for your tenant, with permission to manage UI plugins.
- A tenant where UI plugins are enabled.

## Run locally

```bash
cd aggregation-monitor
npm install

# One-time: register the plugin in your tenant from the manifest.
sail ui-plugins create

# Start the dev server (https://localhost:4200) and link it to the tenant.
npm start
sail ui-plugins link
```

`sail ui-plugins link` prints the developer URL. Open that URL in ISC. It has the form `https://<tenant>/ui/plugin/<plugin-id>?spPluginDev=aggregation-monitor`, where `<plugin-id>` is the plugin instance's UUID (shown by `sail ui-plugins create` and `sail ui-plugins list`), not the alias. `<tenant>` is your tenant's web host, for example `acme.identitynow.com`.

The App Shell loads `https://localhost:4200` in the plugin iframe and completes the SDK handshake. If you open `https://localhost:4200` directly, the UI renders in standalone mode with a "Not connected" banner and makes no API calls.

## Build and deploy

```bash
npm run check                 # lint + format check + tests + production build
npm run build                 # output: dist/aggregation-monitor/browser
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
    isc-http-client.ts         fetch wrapper: token, rate limiter, retries, errors, deprecation
    rate-limiter.ts            Sliding-window limiter (80 starts per 10 s)
    isc-api.service.ts         Angular binding of the client to the SDK token and tenant URL
    aggregation-api.service.ts Feature-facing calls (sources, schemas, datasets, schedules, triggers, task status)
    filters.ts                 Safe ISC filter expression builders
    models.ts                  Response types
  core/
    sailpoint-plugin.service.ts  SDK singleton, handshake, getToken(), tenant API URL
    permissions.service.ts       Capability + 403 based gating
    concurrency.ts               Bounded-concurrency job runner
    ttl-cache.ts                 In-memory TTL cache with shared in-flight loads
  shared/                      Run confirmation dialog, display helpers, task classification
    cron.ts                    Quartz cron parser, presets, friendly formatter, hour bucketing
    time-zone.ts               Zone offsets, display zone resolution, conversion
  features/
    monitor/                   The view: progressive loader, rows, typical time, chart, schedule editor, observed inference
```

## API versions and the endpoint registry

ISC is moving from collection-wide API versions (`/v3`, `/beta`, `/v2024` to `/v2026`) to [per-service versioning](https://developer.sailpoint.com/docs/api/api-versioning-strategy). In that scheme, paths look like `/{service}/v{major}/{action}`, for example `/sources/v1/{id}/load-accounts`. Each service moves to a new major version on its own, and only for breaking changes. The legacy collections remain supported until Q2 2028 and stop working in Q1 2029.

The plugin keeps all of this in two files under `src/app/api/`. Feature code never writes a path.

### `api-versions.ts`: one version per service

```ts
export const API_SERVICES = {
  sources: { basePath: 'sources', version: 'v1' },
  taskStatus: { basePath: 'task-status', version: 'v1' },
  orgConfig: { basePath: 'org-config', version: 'v1' },
  managedClusters: { basePath: 'managed-clusters', version: 'v1' },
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

Call an endpoint by key through `IscApiService`. Path params are type-checked against the placeholders, so `listSourceSchedules` without `sourceId` doesn't compile:

```ts
await this.api.request<SourceSchedule[], 'listSourceSchedules'>('listSourceSchedules', { params: { sourceId } });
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

`npm test` runs about 250 unit tests:

- the version registry and resolver, including type-level param checks and the experimental flag;
- the fetch wrapper's retry, header, error and rate-limit behaviour, and the limiter itself;
- filters and permissions, including the Source Sub-Admin flag;
- the cron parser, presets and formatter, time zone conversion, hour bucketing, observed-schedule inference and typical time;
- the rows, with fixtures for datasets with no runs, string totals, the shared entitlement schedule across schema rows, datasets unavailable and dataset matching by id, resource id and started task id;
- the loader (progressive loading, bounded concurrency, TTL cache, `403` fallbacks, `for-subadmin=me`, datasets unavailable scoped to one source);
- the schedule editor (`PATCH` vs `POST`, confirmation step, shared-schedule text), the run dialog (dataset run with an empty body, disabled warning, server error, schema names), the view itself, the routes and the app shell banners.

Tests use stubbed SDK context and API services. Nothing calls a tenant.

## Test checklist for a sandbox (S1-S8)

Rafael, please check these in a sandbox tenant before relying on the dataset and sub-admin parts. Each one names what the plugin assumes today.

- [ ] **S1. Dataset list.** What `GET /sources/v1/{id}/datasets` returns for the AWS source and for a source without datasets. *Assumed:* `200` with an array, `[]` for none. Any error shows **Datasets unavailable** for that source; if a source without datasets answers `400`/`404`, every such source will show that row, and the API layer should then read those as "no datasets".
- [ ] **S2. Dataset run matching.** Whether the token in a Resource Aggregation `uniqueName` equals `dataset.id` or a `resources[].id`, and whether one dataset run creates one task or one per resource. *Assumed:* either id matches; one task per run.
- [ ] **S3. `sourceId` filter.** Whether `task-status` with `sourceId eq "…"` finds Resource Aggregation tasks. *Assumed:* yes (used by the second-phase lookup).
- [ ] **S4. Started task id.** Whether the task `id` returned by `POST …/datasets/{datasetId}/aggregate` appears in task-status, and under which `parentName`. *Assumed:* it appears as `Resource Aggregation`; the plugin matches the row by that id after a Run.
- [ ] **S5. Disabled dataset.** What `…/aggregate` returns when `aggregationEnabled` is false. *Assumed:* an error the dialog shows verbatim with its HTTP status.
- [ ] **S6. Schemas.** Whether `GET …/schemas` returns dataset resource schemas, and what `include-types=group` filters out. *Assumed:* resource schemas may appear; only the account schema and the group schemas it references become rows.
- [ ] **S7. Source Sub-Admin.** Whether a Source Sub-Admin gets a `403` from `GET /sources/v1` without `for-subadmin=me`. *Implemented:* the plugin sends `for-subadmin=me` for a Source Sub-Admin who is not also an admin.
- [ ] **S8. Entitlement aggregation.** Whether `load-entitlements` works for a Source Admin.

Also worth a glance: the gradient buttons and badges inside the App Shell theme, and the row grouping with many sources.

## Not yet verified against a tenant

- That the per-service `v1` paths are served for every endpoint, including `schemas`, `datasets` and `aggregate`.
- That direct sources accept a body-less trigger, and file sources a multipart CSV.
- The cron shape `POST`/`PATCH …/schedules` accept (`0 30 7 ? * 2`), and what an unscheduled source answers on `GET …/schedules` (`200 []` assumed; `404` is treated the same).
- That `GET /managed-clusters/v1` returns `configuration.gmtOffset` for every cluster a source references.
- `X-Deprecated` responses and the token's effective scopes.
- Manual versus scheduled resource runs: a ` - <32 hex>` suffix on `uniqueName` is read as manual; `AUTOMATIC_LAUNCHER_PATTERN` in [`src/app/features/monitor/aggregation-types.ts`](src/app/features/monitor/aggregation-types.ts) is only used for tasks without a `uniqueName`.
- The task scan reads at most 2000 tasks (it cannot filter on `created`); the `sourceId` lookup recovers runs it misses.

**Verified against a real `GET /task-status/v1` payload:** `taskDefinitionSummary.parentName` is `Cloud Account Aggregation`, `Cloud Group Aggregation` or `Resource Aggregation`; the top-level `parentName` is `null`; `type` is `QUARTZ`; the list is not in `created` order; resource runs have `launched: null` and string `attributes` (`total`, `actual_added`, `actual_changed`, `actual_skipped`, `actual_errored`, `actual_deleted`, `optimized`); `target` is the source.
