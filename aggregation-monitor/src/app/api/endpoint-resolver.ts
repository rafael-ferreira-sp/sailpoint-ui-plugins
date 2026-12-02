import { API_SERVICES, type ServiceRegistry, type VersionSelector } from './api-versions';
import { API_ENDPOINTS, type EndpointDefinition, type EndpointKey, type EndpointParams, type EndpointRegistry } from './endpoints';

export type QueryValue = string | number | boolean | null | undefined;
export type QueryParams = Readonly<Record<string, QueryValue>>;

export interface ResolvedEndpoint {
  readonly key: string;
  readonly definition: EndpointDefinition;
  /** Path and query, relative to the tenant API base URL. */
  readonly url: string;
}

export interface RegistryConfig {
  readonly services: ServiceRegistry;
  readonly endpoints: EndpointRegistry;
}

export const DEFAULT_REGISTRY: RegistryConfig = { services: API_SERVICES, endpoints: API_ENDPOINTS };

const SERVICE_VERSION = /^v\d+$/;

export function versionPrefix(basePath: string, version: VersionSelector): string {
  if (typeof version === 'string') {
    if (!SERVICE_VERSION.test(version)) {
      throw new Error(`Invalid service version "${version}" for "${basePath}"; expected v1, v2, ...`);
    }
    return `/${basePath}/${version}`;
  }
  return `/${version.legacy}/${basePath}`;
}

function fillPath(key: string, template: string, params: Readonly<Record<string, string>>): string {
  return template.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined || value === '') {
      throw new Error(`Missing path param "${name}" for endpoint "${key}"`);
    }
    return encodeURIComponent(value);
  });
}

/** Encodes spaces as %20 rather than `+`, which ISC filter expressions need. */
export function buildQuery(query: QueryParams | undefined): string {
  if (!query) {
    return '';
  }
  const parts = Object.entries(query)
    .filter((entry): entry is [string, string | number | boolean] => entry[1] !== undefined && entry[1] !== null)
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

/** Untyped resolver, for alternative registries (tests, previews of a version bump). */
export function resolveWithRegistry(
  registry: RegistryConfig,
  key: string,
  params: Readonly<Record<string, string>> = {},
  query?: QueryParams,
): ResolvedEndpoint {
  const definition = registry.endpoints[key];
  if (!definition) {
    throw new Error(`Unknown endpoint "${key}"`);
  }
  const service = registry.services[definition.service];
  const prefix = versionPrefix(service.basePath, definition.version ?? service.version);
  return {
    key,
    definition,
    url: `${prefix}${fillPath(key, definition.path, params)}${buildQuery(query)}`,
  };
}

export function resolveEndpoint<K extends EndpointKey>(key: K, params: EndpointParams<K>, query?: QueryParams): ResolvedEndpoint {
  return resolveWithRegistry(DEFAULT_REGISTRY, key, params, query);
}
