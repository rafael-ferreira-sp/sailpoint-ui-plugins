/** A non-2xx response from the SailPoint API. `body` is untrusted server data. */
export class IscApiError extends Error {
  readonly status: number;
  readonly endpoint: string;
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
  readonly trackingId?: string;

  constructor(init: { status: number; endpoint: string; method: string; url: string; body: unknown }) {
    const detail = extractErrorMessage(init.body);
    super(`${init.method} ${init.url} failed with ${init.status}${detail ? `: ${detail}` : ''}`);
    this.name = 'IscApiError';
    this.status = init.status;
    this.endpoint = init.endpoint;
    this.method = init.method;
    this.url = init.url;
    this.body = init.body;
    this.trackingId = readString(init.body, 'trackingId');
  }

  /** Server-provided message suitable for display as plain text. */
  get detail(): string | undefined {
    return extractErrorMessage(this.body);
  }
}

function readString(body: unknown, field: string): string | undefined {
  if (body && typeof body === 'object' && field in body) {
    const value = (body as Record<string, unknown>)[field];
    return typeof value === 'string' ? value : undefined;
  }
  return undefined;
}

/**
 * ISC errors are usually `{ detailCode, trackingId, messages: [{ locale, text }] }`;
 * some services return `{ message }` or `{ error }` instead.
 */
export function extractErrorMessage(body: unknown): string | undefined {
  if (typeof body === 'string') {
    return body.trim() || undefined;
  }
  if (!body || typeof body !== 'object') {
    return undefined;
  }
  const record = body as Record<string, unknown>;
  const messages = record['messages'];
  if (Array.isArray(messages)) {
    const preferred =
      messages.find((m) => m && typeof m === 'object' && String((m as Record<string, unknown>)['locale']).startsWith('en')) ?? messages[0];
    const text = preferred && typeof preferred === 'object' ? (preferred as Record<string, unknown>)['text'] : undefined;
    if (typeof text === 'string' && text.trim()) {
      return text.trim();
    }
  }
  return readString(body, 'message') ?? readString(body, 'error') ?? readString(body, 'detailCode');
}
