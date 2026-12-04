import { API_SERVICES } from './api-versions';
import type { RegistryConfig } from './endpoint-resolver';
import { API_ENDPOINTS } from './endpoints';
import { IscApiError } from './isc-api-error';
import { DEFAULT_RATE_LIMIT, IscHttpClient, parseRetryAfter, type IscHttpClientOptions } from './isc-http-client';

const BASE = 'https://acme.api.identitynow.com/';

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function setup(responses: Response[], options: Partial<IscHttpClientOptions> = {}) {
  const fetchImpl = vi.fn<typeof fetch>();
  for (const response of responses) {
    fetchImpl.mockResolvedValueOnce(response);
  }
  const getToken = vi.fn(async (force?: boolean) => (force ? 'fresh-token' : 'token'));
  const sleep = vi.fn(async () => undefined);
  const client = new IscHttpClient({ baseUrl: () => BASE, tokens: { getToken }, fetchImpl, sleep, ...options });
  const call = (i: number) => {
    const [url, init] = fetchImpl.mock.calls[i];
    return { url: String(url), init: init as RequestInit, headers: new Headers((init as RequestInit).headers) };
  };
  return { client, fetchImpl, getToken, sleep, call };
}

describe('IscHttpClient', () => {
  it('resolves the endpoint through the registry and sends the bearer token', async () => {
    const { client, call } = setup([json(200, [{ id: '1', name: 'AD' }], { 'X-Total-Count': '42' })]);
    const response = await client.request('listSources', { query: { limit: 25, count: true, filters: 'name co "AD"' } });

    expect(call(0).url).toBe('https://acme.api.identitynow.com/sources/v1?limit=25&count=true&filters=name%20co%20%22AD%22');
    expect(call(0).init.method).toBe('GET');
    expect(call(0).headers.get('Authorization')).toBe('Bearer token');
    expect(call(0).headers.has('X-SailPoint-Experimental')).toBe(false);
    expect(response.data).toEqual([{ id: '1', name: 'AD' }]);
    expect(response.totalCount).toBe(42);
  });

  it('sends no body and no Content-Type when body is omitted (direct-source aggregation)', async () => {
    const { client, call } = setup([json(202, { success: true, task: { id: 't1' } })]);
    await client.request('startAccountAggregation', { params: { id: 'src 1' } });

    expect(call(0).url).toBe('https://acme.api.identitynow.com/sources/v1/src%201/load-accounts');
    expect(call(0).init.method).toBe('POST');
    expect(call(0).init.body).toBeUndefined();
    expect(call(0).headers.has('Content-Type')).toBe(false);
  });

  it('passes FormData through untouched so the browser sets the multipart boundary', async () => {
    const { client, call } = setup([json(202, { id: 't2' })]);
    const form = new FormData();
    form.append('file', new Blob(['id,name']), 'accounts.csv');
    await client.request('startEntitlementAggregation', { params: { sourceId: 's' }, body: form });

    expect(call(0).init.body).toBe(form);
    expect(call(0).headers.has('Content-Type')).toBe(false);
  });

  it('serializes JSON bodies with the endpoint content type', async () => {
    const registry: RegistryConfig = {
      services: API_SERVICES,
      endpoints: {
        ...API_ENDPOINTS,
        patchTask: { ...API_ENDPOINTS.listTaskStatus, path: '/{id}', method: 'PATCH', contentType: 'application/json-patch+json' },
      },
    };
    const { client, call } = setup([json(200, {})], { registry });
    // `patchTask` exists only in this test registry, so it is outside the typed EndpointKey union.
    await client.request('patchTask' as never, { params: { id: 'x' }, body: [{ op: 'replace' }] } as never);
    expect(call(0).url).toBe('https://acme.api.identitynow.com/task-status/v1/x');
    expect(call(0).init.method).toBe('PATCH');
    expect(call(0).headers.get('Content-Type')).toBe('application/json-patch+json');
    expect(call(0).init.body).toBe('[{"op":"replace"}]');
  });

  it('adds X-SailPoint-Experimental for experimental endpoints', async () => {
    const registry: RegistryConfig = {
      services: API_SERVICES,
      endpoints: { ...API_ENDPOINTS, listSources: { ...API_ENDPOINTS.listSources, experimental: true } },
    };
    const { client, call } = setup([json(200, [])], { registry });
    await client.request('listSources', {});
    expect(call(0).headers.get('X-SailPoint-Experimental')).toBe('true');
  });

  it('retries once with a forced token refresh after a 401', async () => {
    const { client, call, getToken } = setup([json(401, { error: 'expired' }), json(200, { timeZone: 'UTC' })]);
    await expect(client.request('getOrgConfig', {})).resolves.toMatchObject({ data: { timeZone: 'UTC' } });
    expect(getToken).toHaveBeenLastCalledWith(true);
    expect(call(1).headers.get('Authorization')).toBe('Bearer fresh-token');
  });

  it('does not loop on repeated 401s', async () => {
    const { client, fetchImpl } = setup([json(401, {}), json(401, { messages: [{ locale: 'en-US', text: 'Unauthorized' }] })]);
    await expect(client.request('getOrgConfig', {})).rejects.toMatchObject({ status: 401, detail: 'Unauthorized' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('waits Retry-After and retries a 429, including POSTs', async () => {
    const { client, sleep, fetchImpl } = setup([
      json(429, { message: 'Rate Limit Exceeded' }, { 'Retry-After': '3' }),
      json(202, { id: 't' }),
    ]);
    await client.request('startEntitlementAggregation', { params: { sourceId: 's' } });
    expect(sleep).toHaveBeenCalledWith(3000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('caps request starts per window below the gateway limit of 100 per 10 s', async () => {
    expect(DEFAULT_RATE_LIMIT).toEqual({ requests: 80, windowMs: 10_000 });
    const { client, sleep, fetchImpl } = setup([json(200, []), json(200, [])], { rateLimit: { requests: 2, windowMs: 60_000 } });
    sleep.mockImplementation(() => new Promise<undefined>(() => undefined));
    await client.request('listSources', {});
    await client.request('listSources', {});
    expect(sleep).not.toHaveBeenCalled();
    void client.request('listSources', {});
    await vi.waitFor(() => expect(sleep).toHaveBeenCalledTimes(1));
    expect((sleep.mock.calls[0] as unknown[])[0]).toBeGreaterThan(50_000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('gives up after the configured number of 429 retries', async () => {
    const limited = () => json(429, {}, { 'Retry-After': '1' });
    const { client, fetchImpl } = setup([limited(), limited(), limited()], { maxRateLimitRetries: 2 });
    await expect(client.request('listSources', {})).rejects.toMatchObject({ status: 429 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('retries transient 5xx for GET but never replays a POST trigger', async () => {
    const get = setup([json(503, {}), json(200, [])]);
    await expect(get.client.request('listTaskStatus', {})).resolves.toMatchObject({ status: 200 });
    expect(get.fetchImpl).toHaveBeenCalledTimes(2);

    const post = setup([json(503, { message: 'unavailable' })]);
    await expect(post.client.request('startAccountAggregation', { params: { id: 's' } })).rejects.toBeInstanceOf(IscApiError);
    expect(post.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not retry network errors for POST', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    const client = new IscHttpClient({
      baseUrl: () => BASE,
      tokens: { getToken: async () => 't' },
      fetchImpl,
      sleep: async () => undefined,
    });
    await expect(client.request('startAccountAggregation', { params: { id: 's' } })).rejects.toThrow('Failed to fetch');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('raises IscApiError with endpoint, status and server message', async () => {
    const { client } = setup([
      json(400, { detailCode: '400.1 Bad Request', trackingId: 'abc', messages: [{ locale: 'en-US', text: 'File is required' }] }),
    ]);
    const error = await client.request('startAccountAggregation', { params: { id: 's' } }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IscApiError);
    expect(error).toMatchObject({ status: 400, endpoint: 'startAccountAggregation', trackingId: 'abc', detail: 'File is required' });
  });

  it('reports X-Deprecated once per endpoint', async () => {
    const onDeprecated = vi.fn();
    const { client } = setup([json(200, [], { 'X-Deprecated': 'true' }), json(200, [], { 'X-Deprecated': 'true' })], { onDeprecated });
    await client.request('listTaskStatus', {});
    await client.request('listTaskStatus', {});
    expect(onDeprecated).toHaveBeenCalledTimes(1);
    expect(onDeprecated).toHaveBeenCalledWith('listTaskStatus', '/task-status/v1');
  });

  it('ignores an X-Total-Count that is not a number', async () => {
    const { client } = setup([json(200, [], { 'X-Total-Count': 'many' })]);
    expect((await client.request('listSources', {})).totalCount).toBeUndefined();
  });

  it('returns undefined data for 204 and leaves totalCount unset without the header', async () => {
    const { client } = setup([new Response(null, { status: 204 })]);
    const response = await client.request('listSources', {});
    expect(response.data).toBeUndefined();
    expect(response.totalCount).toBeUndefined();
  });
});

describe('parseRetryAfter', () => {
  it('handles seconds, HTTP dates, garbage and caps long waits', () => {
    expect(parseRetryAfter('2')).toBe(2000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(parseRetryAfter('soon')).toBe(2000);
    expect(parseRetryAfter(null)).toBe(2000);
    expect(parseRetryAfter('3600')).toBe(60_000);
  });
});
