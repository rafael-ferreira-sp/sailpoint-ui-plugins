import manifest from '../../../sp-ui-plugin.json';
import { API_SERVICES, type ServiceRegistry } from './api-versions';
import {
  DEFAULT_REGISTRY,
  buildQuery,
  resolveEndpoint,
  resolveWithRegistry,
  versionPrefix,
  type RegistryConfig,
} from './endpoint-resolver';
import { API_ENDPOINTS, type EndpointKey } from './endpoints';

/** Narrowest scope set the Phase 1 endpoints need. The manifest may grant `sp:scopes:all` instead. */
const PHASE_1_MINIMUM_SCOPES: readonly string[] = [
  'idn:sources:read',
  'idn:sources:manage',
  'idn:entitlement:manage',
  'idn:task-management:read',
];
const BROAD_SCOPE = 'sp:scopes:all';

const ALL_KEYS = Object.keys(API_ENDPOINTS) as EndpointKey[];

function withServices(overrides: Partial<ServiceRegistry>): RegistryConfig {
  return { services: { ...API_SERVICES, ...overrides }, endpoints: API_ENDPOINTS };
}

describe('API version registry', () => {
  it('resolves every endpoint to the per-service versioned path', () => {
    const urls = Object.fromEntries(
      ALL_KEYS.map((key) => [key, resolveWithRegistry(DEFAULT_REGISTRY, key, { id: 'X', sourceId: 'X' }).url]),
    );
    expect(urls).toEqual({
      listSources: '/sources/v1',
      getSource: '/sources/v1/X',
      startAccountAggregation: '/sources/v1/X/load-accounts',
      startEntitlementAggregation: '/sources/v1/X/load-entitlements',
      getAccountAggregationStatus: '/account-aggregations/v1/X/status',
      listTaskStatus: '/task-status/v1',
      getTaskStatus: '/task-status/v1/X',
    });
  });

  it('moves every endpoint of a service with one version change', () => {
    const registry = withServices({ sources: { basePath: 'sources', version: 'v2' } });
    expect(resolveWithRegistry(registry, 'listSources').url).toBe('/sources/v2');
    expect(resolveWithRegistry(registry, 'startAccountAggregation', { id: 'a' }).url).toBe('/sources/v2/a/load-accounts');
    expect(resolveWithRegistry(registry, 'startEntitlementAggregation', { sourceId: 'a' }).url).toBe('/sources/v2/a/load-entitlements');
    expect(resolveWithRegistry(registry, 'getTaskStatus', { id: 't' }).url).toBe('/task-status/v1/t');
    expect(resolveWithRegistry(registry, 'getAccountAggregationStatus', { id: 't' }).url).toBe('/account-aggregations/v1/t/status');
  });

  it('lets one endpoint pin a different version than its service', () => {
    const registry: RegistryConfig = {
      services: API_SERVICES,
      endpoints: { ...API_ENDPOINTS, getSource: { ...API_ENDPOINTS.getSource, version: 'v2' } },
    };
    expect(resolveWithRegistry(registry, 'getSource', { id: 'a' }).url).toBe('/sources/v2/a');
    expect(resolveWithRegistry(registry, 'listSources').url).toBe('/sources/v1');
  });

  it('falls back to a legacy collection with the version-first layout', () => {
    const registry = withServices({ taskStatus: { basePath: 'task-status', version: { legacy: 'v2026' } } });
    expect(resolveWithRegistry(registry, 'listTaskStatus').url).toBe('/v2026/task-status');
    expect(resolveWithRegistry(registry, 'getTaskStatus', { id: 't' }).url).toBe('/v2026/task-status/t');
    expect(versionPrefix('sources', { legacy: 'beta' })).toBe('/beta/sources');
  });

  it('rejects malformed service versions', () => {
    expect(() => versionPrefix('sources', 'v1beta' as `v${number}`)).toThrow(/Invalid service version/);
    expect(() =>
      resolveWithRegistry(withServices({ sources: { basePath: 'sources', version: 'V2' as `v${number}` } }), 'listSources'),
    ).toThrow();
  });

  it('encodes path params and rejects missing ones', () => {
    expect(resolveEndpoint('getSource', { id: 'a/b c' }).url).toBe('/sources/v1/a%2Fb%20c');
    expect(() => resolveWithRegistry(DEFAULT_REGISTRY, 'getSource', {})).toThrow(/Missing path param "id"/);
    expect(() => resolveWithRegistry(DEFAULT_REGISTRY, 'getSource', { id: '' })).toThrow(/Missing path param/);
  });

  it('rejects unknown endpoints', () => {
    expect(() => resolveWithRegistry(DEFAULT_REGISTRY, 'nope')).toThrow(/Unknown endpoint "nope"/);
  });

  it('encodes query values with %20 and skips empty values', () => {
    expect(buildQuery({ filters: 'name co "HR AD"', limit: 25, count: true, sorters: undefined, offset: null })).toBe(
      '?filters=name%20co%20%22HR%20AD%22&limit=25&count=true',
    );
    expect(buildQuery({})).toBe('');
    expect(resolveEndpoint('listSources', {}, { limit: 1 }).url).toBe('/sources/v1?limit=1');
  });

  it('types path params from the path template', () => {
    // @ts-expect-error getSource requires `id`
    expect(() => resolveEndpoint('getSource', {})).toThrow();
    // @ts-expect-error load-entitlements is keyed by `sourceId`, not `id`
    expect(() => resolveEndpoint('startEntitlementAggregation', { id: 'a' })).toThrow();
    expect(resolveEndpoint('startEntitlementAggregation', { sourceId: 'a' }).url).toBe('/sources/v1/a/load-entitlements');
  });

  it('only references configured services', () => {
    for (const key of ALL_KEYS) {
      expect(API_SERVICES[API_ENDPOINTS[key].service]).toBeDefined();
    }
  });

  it('lists a Phase 1 minimum scope as an authorizing scope for every endpoint', () => {
    const unlisted = ALL_KEYS.filter((key) => {
      const scopes: readonly string[] = API_ENDPOINTS[key].scopes;
      return scopes.length > 0 && !scopes.some((scope) => PHASE_1_MINIMUM_SCOPES.includes(scope));
    });
    expect(unlisted).toEqual([]);
  });

  it('has a manifest that grants every Phase 1 minimum scope, directly or through sp:scopes:all', () => {
    const granted = new Set(manifest.manifest.apiScopes);
    const missing = granted.has(BROAD_SCOPE) ? [] : PHASE_1_MINIMUM_SCOPES.filter((scope) => !granted.has(scope));
    expect(missing).toEqual([]);
  });

  it('keeps the manifest within the 20-scope plugin limit', () => {
    expect(manifest.manifest.apiScopes.length).toBeLessThanOrEqual(20);
  });
});
