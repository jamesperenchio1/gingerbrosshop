/**
 * One HTTP helper for every browser → /api call.
 *
 * Two failure modes used to reach customers as raw text:
 *  - `await res.json()` on a 500 throws a SyntaxError ("Unexpected token '<'"),
 *    because Vercel answers with an HTML error page;
 *  - a stalled connection leaves `fetch` pending forever, so the button spins
 *    until the shopper gives up.
 *
 * Both are handled here, and 5xx bodies are replaced with a message a customer
 * can act on (the real error stays in the server logs / PostHog).
 */

const DEFAULT_TIMEOUT_MS = 20_000;

export class ApiError extends Error {
  status: number;
  /** True when retrying the same request could plausibly work. */
  retryable: boolean;
  /** Stable server reason (e.g. MIXED_SUBSCRIPTION_INTERVALS), when one was sent. */
  code?: string;

  constructor(message: string, status: number, retryable?: boolean, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryable = retryable ?? (status === 0 || status >= 500 || status === 429);
    this.code = code;
  }
}

export const OFFLINE_MESSAGE =
  "We couldn't reach the shop. Check your connection and try again.";
const TIMEOUT_MESSAGE = 'That took too long. Please try again.';
const SERVER_MESSAGE = 'Something went wrong on our side. Please try again in a moment.';

type RequestOptions = {
  timeoutMs?: number;
  signal?: AbortSignal;
};

async function request<T>(
  url: string,
  init: RequestInit,
  options: RequestOptions = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort);

  let res: Response;
  let text: string;
  try {
    res = await fetch(url, { ...init, signal: controller.signal });
    // Keep the deadline active if headers arrive but the response body stalls.
    text = await res.text();
  } catch (err) {
    if (controller.signal.aborted && !options.signal?.aborted) {
      throw new ApiError(TIMEOUT_MESSAGE, 0, true);
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError('Request cancelled', 0, false);
    }
    throw new ApiError(OFFLINE_MESSAGE, 0, true);
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }

  let payload: unknown = undefined;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = undefined;
    }
  }

  if (!res.ok) {
    const serverMessage =
      payload && typeof payload === 'object' && typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : '';
    const serverCode =
      payload && typeof payload === 'object' && typeof (payload as { code?: unknown }).code === 'string'
        ? (payload as { code: string }).code
        : undefined;
    // 4xx messages are written for customers; 5xx text may name internals.
    const message = res.status < 500 && serverMessage ? serverMessage : SERVER_MESSAGE;
    throw new ApiError(message, res.status, undefined, serverCode);
  }

  if (payload === undefined) {
    throw new ApiError(SERVER_MESSAGE, res.status >= 400 ? res.status : 502);
  }

  return payload as T;
}

export function getJson<T>(url: string, options?: RequestOptions): Promise<T> {
  return request<T>(url, { method: 'GET', headers: { Accept: 'application/json' } }, options);
}

export function postJson<T>(
  url: string,
  body: unknown,
  options?: RequestOptions,
): Promise<T> {
  return request<T>(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    },
    options,
  );
}
