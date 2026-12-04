import { DEFAULT_REGISTRY, resolveWithRegistry, type QueryParams, type RegistryConfig } from './endpoint-resolver';
import type { EndpointKey, EndpointParams } from './endpoints';
import { IscApiError } from './isc-api-error';
import { RateLimiter } from './rate-limiter';

export interface TokenSource {
  getToken(forceRefresh?: boolean): Promise<string>;
}

export interface IscHttpClientOptions {
  /** Tenant API base URL, e.g. `https://acme.api.identitynow.com`. */
  readonly baseUrl: () => string | Promise<string>;
  readonly tokens: TokenSource;
  readonly fetchImpl?: typeof fetch;
  readonly registry?: RegistryConfig;
  /** Attempts after a 429 before giving up. */
  readonly maxRateLimitRetries?: number;
  /** Attempts after a 502/503/504 or network error. GET only: triggers are never replayed. */
  readonly maxTransientRetries?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Called once per endpoint when a response carries `X-Deprecated: true`. */
  readonly onDeprecated?: (endpoint: string, url: string) => void;
  /** Client-side limit on request starts, retries included. Defaults to `DEFAULT_RATE_LIMIT`; `null` turns it off. */
  readonly rateLimit?: { readonly requests: number; readonly windowMs: number } | null;
}

/** Below the gateway's 100 requests per 10 s, leaving headroom for other traffic on the same client. */
export const DEFAULT_RATE_LIMIT = { requests: 80, windowMs: 10_000 } as const;

type ParamNames<K extends EndpointKey> = keyof EndpointParams<K>;

export type RequestOptions<K extends EndpointKey> = ([ParamNames<K>] extends [never]
  ? { readonly params?: EndpointParams<K> }
  : { readonly params: EndpointParams<K> }) & {
  readonly query?: QueryParams;
  /** JSON-serializable value, `FormData` for multipart, or omitted for no body. */
  readonly body?: unknown;
  readonly signal?: AbortSignal;
};

export interface IscResponse<T> {
  readonly data: T;
  readonly status: number;
  readonly headers: Headers;
  /** Parsed `X-Total-Count`, present when the request used `count=true`. */
  readonly totalCount?: number;
}

const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const DEFAULT_RETRY_AFTER_MS = 2000;
const MAX_RETRY_AFTER_MS = 60_000;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `Retry-After` is either delay-seconds or an HTTP date. */
export function parseRetryAfter(value: string | null, now = Date.now()): number {
  if (!value) {
    return DEFAULT_RETRY_AFTER_MS;
  }
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  if (!Number.isFinite(ms) || ms < 0) {
    return DEFAULT_RETRY_AFTER_MS;
  }
  return Math.min(ms, MAX_RETRY_AFTER_MS);
}

/**
 * The plugin's only HTTP path to SailPoint. Wraps `fetch` with the SDK's scoped
 * token so it can do what `sdk.api.get/post` cannot: PATCH/DELETE, multipart
 * bodies, custom headers (`X-SailPoint-Experimental`) and response headers
 * (`X-Total-Count`, `X-Deprecated`).
 */
export class IscHttpClient {
  private readonly fetchImpl: typeof fetch;
  private readonly registry: RegistryConfig;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRateLimitRetries: number;
  private readonly maxTransientRetries: number;
  private readonly reportedDeprecations = new Set<string>();
  private readonly limiter: RateLimiter | null;

  constructor(private readonly options: IscHttpClientOptions) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.registry = options.registry ?? DEFAULT_REGISTRY;
    this.sleep = options.sleep ?? defaultSleep;
    const limit = options.rateLimit === undefined ? DEFAULT_RATE_LIMIT : options.rateLimit;
    this.limiter = limit ? new RateLimiter({ ...limit, sleep: this.sleep }) : null;
    this.maxRateLimitRetries = options.maxRateLimitRetries ?? 3;
    this.maxTransientRetries = options.maxTransientRetries ?? 2;
  }

  async request<T, K extends EndpointKey = EndpointKey>(key: K, options: RequestOptions<K>): Promise<IscResponse<T>> {
    const resolved = resolveWithRegistry(this.registry, key, (options.params ?? {}) as Readonly<Record<string, string>>, options.query);
    const { definition } = resolved;
    const url = `${(await this.options.baseUrl()).replace(/\/+$/, '')}${resolved.url}`;

    const headers = new Headers({ Accept: 'application/json' });
    if (definition.experimental) {
      headers.set('X-SailPoint-Experimental', 'true');
    }
    let body: BodyInit | undefined;
    if (options.body instanceof FormData) {
      body = options.body;
    } else if (options.body !== undefined) {
      body = JSON.stringify(options.body);
      headers.set('Content-Type', definition.contentType ?? 'application/json');
    }

    let rateLimitRetries = 0;
    let transientRetries = 0;
    let refreshedToken = false;

    for (;;) {
      headers.set('Authorization', `Bearer ${await this.options.tokens.getToken(refreshedToken)}`);
      await this.limiter?.acquire();
      let response: Response;
      try {
        response = await this.fetchImpl(url, { method: definition.method, headers, body, signal: options.signal });
      } catch (error) {
        if (definition.method === 'GET' && transientRetries < this.maxTransientRetries && !options.signal?.aborted) {
          await this.sleep(500 * 2 ** transientRetries++);
          continue;
        }
        throw error;
      }

      if (response.status === 401 && !refreshedToken) {
        refreshedToken = true;
        continue;
      }
      // A 429 is rejected before the request is processed, so replaying a POST is safe.
      if (response.status === 429 && rateLimitRetries < this.maxRateLimitRetries) {
        rateLimitRetries++;
        await this.sleep(parseRetryAfter(response.headers.get('Retry-After')));
        continue;
      }
      if (TRANSIENT_STATUSES.has(response.status) && definition.method === 'GET' && transientRetries < this.maxTransientRetries) {
        await this.sleep(500 * 2 ** transientRetries++);
        continue;
      }

      this.reportDeprecation(key, resolved.url, response.headers);
      const payload = await readBody(response);
      if (!response.ok) {
        throw new IscApiError({ status: response.status, endpoint: key, method: definition.method, url: resolved.url, body: payload });
      }
      const total = response.headers.get('X-Total-Count');
      return {
        data: payload as T,
        status: response.status,
        headers: response.headers,
        totalCount: total !== null && total !== '' && Number.isFinite(Number(total)) ? Number(total) : undefined,
      };
    }
  }

  private reportDeprecation(key: string, url: string, headers: Headers): void {
    if (headers.get('X-Deprecated')?.toLowerCase() !== 'true' || this.reportedDeprecations.has(key)) {
      return;
    }
    this.reportedDeprecations.add(key);
    this.options.onDeprecated?.(key, url);
  }
}

async function readBody(response: Response): Promise<unknown> {
  if (response.status === 204) {
    return undefined;
  }
  const text = await response.text().catch(() => '');
  if (!text) {
    return undefined;
  }
  if ((response.headers.get('Content-Type') ?? '').includes('json')) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}
