import type { ServiceKey, VersionSelector } from './api-versions';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** ISC user levels, as listed in each operation's `x-sailpoint-userLevels`. */
export type UserLevel =
  'ORG_ADMIN' | 'HELPDESK' | 'CERT_ADMIN' | 'REPORT_ADMIN' | 'ROLE_ADMIN' | 'ROLE_SUBADMIN' | 'SOURCE_ADMIN' | 'SOURCE_SUBADMIN';

export interface EndpointDefinition {
  readonly service: ServiceKey;
  readonly method: HttpMethod;
  /** Action path after `/{service}/{version}`. `{name}` placeholders are filled from params. */
  readonly path: string;
  /** Pins this endpoint to another version than its service (breaking change scoped to one endpoint). */
  readonly version?: VersionSelector;
  /** Sends `X-SailPoint-Experimental: true`, required by experimental endpoints. */
  readonly experimental?: boolean;
  /** Body media type for JSON bodies. Defaults to `application/json`. */
  readonly contentType?: 'application/json' | 'application/json-patch+json';
  /** Any one of these OAuth scopes authorizes the call. Each must be granted in `sp-ui-plugin.json`. */
  readonly scopes: readonly string[];
  /** User levels allowed to call the endpoint. Drives UI gating; the server stays authoritative. */
  readonly userLevels: readonly UserLevel[];
}

const SOURCE_MANAGERS = ['ORG_ADMIN', 'SOURCE_ADMIN', 'SOURCE_SUBADMIN'] as const satisfies readonly UserLevel[];

const ORG_ADMIN_ONLY = ['ORG_ADMIN'] as const satisfies readonly UserLevel[];

const TASK_READERS = [
  'ORG_ADMIN',
  'HELPDESK',
  'CERT_ADMIN',
  'REPORT_ADMIN',
  'ROLE_ADMIN',
  'ROLE_SUBADMIN',
  'SOURCE_ADMIN',
  'SOURCE_SUBADMIN',
] as const satisfies readonly UserLevel[];

/**
 * Every SailPoint API call the plugin makes. Feature code refers to endpoints by
 * key and never builds paths itself; `resolveEndpoint` turns a key plus params
 * into a URL path using the versions in `api-versions.ts`.
 */
export const API_ENDPOINTS = {
  listSources: {
    service: 'sources',
    method: 'GET',
    path: '',
    scopes: ['idn:sources:read', 'idn:sources:manage'],
    userLevels: [...SOURCE_MANAGERS, 'ROLE_SUBADMIN'],
  },
  startAccountAggregation: {
    service: 'sources',
    method: 'POST',
    path: '/{id}/load-accounts',
    scopes: ['idn:sources:manage'],
    userLevels: SOURCE_MANAGERS,
  },
  // The spec's userLevels list only ORG_ADMIN, but its description also allows
  // SOURCE_ADMIN and SOURCE_SUBADMIN. Offer it to all three; a 403 hides it.
  startEntitlementAggregation: {
    service: 'sources',
    method: 'POST',
    path: '/{sourceId}/load-entitlements',
    scopes: ['idn:entitlement:manage'],
    userLevels: SOURCE_MANAGERS,
  },
  listSourceSchemas: {
    service: 'sources',
    method: 'GET',
    path: '/{sourceId}/schemas',
    scopes: ['idn:source-schema:read', 'idn:source-schema:manage'],
    userLevels: SOURCE_MANAGERS,
  },
  // Experimental: a source without datasets may answer 400 or 404, and the
  // shape may change. Callers treat any failure as "datasets unavailable".
  listSourceDatasets: {
    service: 'sources',
    method: 'GET',
    path: '/{sourceId}/datasets',
    experimental: true,
    scopes: ['idn:sources:read', 'idn:sources:manage'],
    userLevels: SOURCE_MANAGERS,
  },
  startDatasetAggregation: {
    service: 'sources',
    method: 'POST',
    path: '/{sourceId}/datasets/{datasetId}/aggregate',
    experimental: true,
    scopes: ['idn:sources:aggregate', 'idn:sources:manage'],
    userLevels: SOURCE_MANAGERS,
  },
  listSourceSchedules: {
    service: 'sources',
    method: 'GET',
    path: '/{sourceId}/schedules',
    scopes: ['idn:sources:read', 'idn:sources:manage'],
    userLevels: SOURCE_MANAGERS,
  },
  createSourceSchedule: {
    service: 'sources',
    method: 'POST',
    path: '/{sourceId}/schedules',
    scopes: ['idn:sources:manage'],
    userLevels: SOURCE_MANAGERS,
  },
  updateSourceSchedule: {
    service: 'sources',
    method: 'PATCH',
    path: '/{sourceId}/schedules/{scheduleType}',
    contentType: 'application/json-patch+json',
    scopes: ['idn:sources:manage'],
    userLevels: SOURCE_MANAGERS,
  },
  listTaskStatus: {
    service: 'taskStatus',
    method: 'GET',
    path: '',
    scopes: ['idn:task-management:read', 'idn:task-management:write'],
    userLevels: TASK_READERS,
  },
  // Time zone sources for the schedule views. Both are Org Admin only; a 403 degrades to a fallback time zone.
  getOrgConfig: {
    service: 'orgConfig',
    method: 'GET',
    path: '',
    scopes: ['idn:org-configs:read', 'idn:org-configs:manage'],
    userLevels: ORG_ADMIN_ONLY,
  },
  listManagedClusters: {
    service: 'managedClusters',
    method: 'GET',
    path: '',
    scopes: ['idn:remote-client:read', 'idn:remote-client:manage'],
    userLevels: ORG_ADMIN_ONLY,
  },
} as const satisfies Record<string, EndpointDefinition>;

export type EndpointKey = keyof typeof API_ENDPOINTS;

export type EndpointRegistry = Readonly<Record<string, EndpointDefinition>>;

type PathParamNames<P extends string> = P extends `${string}{${infer Name}}${infer Rest}` ? Name | PathParamNames<Rest> : never;

/** Path params required by an endpoint, derived from its path template. */
export type EndpointParams<K extends EndpointKey> = Record<PathParamNames<(typeof API_ENDPOINTS)[K]['path']>, string>;
