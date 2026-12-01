/**
 * Single source of truth for which version of each SailPoint Identity Security
 * service the plugin calls.
 *
 * SailPoint versions each service independently with a path-based scheme,
 * `/{service}/v{major}/{action}` (for example `/sources/v1/{id}/load-accounts`).
 * Moving a service to a new major version is a one-line change here; every
 * endpoint in `endpoints.ts` that belongs to the service follows it.
 *
 * The legacy collections (`v3`, `beta`, `v2024`–`v2026`) put the version first,
 * `/{collection}/{service}/{action}`. They are end-of-life in Q1 2029 and are
 * only supported here as a fallback for tenants that do not serve a service's
 * new path yet: set `version: { legacy: 'v2026' }` on that service.
 *
 * See https://developer.sailpoint.com/docs/api/api-versioning-strategy
 */

export type ServiceVersion = `v${number}`;

export type LegacyCollection = 'v3' | 'beta' | 'v2024' | 'v2025' | 'v2026';

export type VersionSelector = ServiceVersion | { readonly legacy: LegacyCollection };

export interface ServiceConfig {
  /** Service path segment, e.g. `sources` for `/sources/v1/...`. */
  readonly basePath: string;
  readonly version: VersionSelector;
}

export const API_SERVICES = {
  sources: { basePath: 'sources', version: 'v1' },
  accountAggregations: { basePath: 'account-aggregations', version: 'v1' },
  taskStatus: { basePath: 'task-status', version: 'v1' },
  orgConfig: { basePath: 'org-config', version: 'v1' },
  managedClusters: { basePath: 'managed-clusters', version: 'v1' },
} as const satisfies Record<string, ServiceConfig>;

export type ServiceKey = keyof typeof API_SERVICES;

export type ServiceRegistry = Readonly<Record<ServiceKey, ServiceConfig>>;
