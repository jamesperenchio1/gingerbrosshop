import { describe, it, expect, vi, afterEach } from 'vitest';
import { ApiError, OFFLINE_MESSAGE, getJson, postJson } from '@/lib/http';

const originalFetch = globalThis.fetch;

function respondWith(body: string, status = 200, contentType = 'application/json') {
  globalThis.fetch = vi.fn(async () => new Response(body, { status, headers: { 'Content-Type': contentType } })) as unknown as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('http helper', () => {
  it('parses a normal JSON response', async () => {
    respondWith(JSON.stringify({ ok: true }));
    await expect(getJson<{ ok: boolean }>('/api/x')).resolves.toEqual({ ok: true });
  });

  it('turns an HTML 500 page into a readable message instead of a SyntaxError', async () => {
    respondWith('<html><body>Internal Server Error</body></html>', 500, 'text/html');

    const error = await getJson('/api/checkout').catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(500);
    expect((error as ApiError).retryable).toBe(true);
    expect((error as ApiError).message).not.toMatch(/Unexpected token|</);
    expect((error as ApiError).message).toMatch(/Something went wrong/i);
  });

  it('keeps a customer-written 4xx message from the server', async () => {
    respondWith(JSON.stringify({ error: "That recipient email doesn't look right." }), 400);

    const error = await postJson('/api/checkout', {}).catch((err: unknown) => err);
    expect((error as ApiError).status).toBe(400);
    expect((error as ApiError).message).toBe("That recipient email doesn't look right.");
    expect((error as ApiError).retryable).toBe(false);
  });

  it('treats a successful response with no body as a server fault', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 200 })) as unknown as typeof fetch;

    const error = await getJson('/api/x').catch((err: unknown) => err);
    expect((error as ApiError).status).toBe(502);
  });

  it('reports a network failure as a retryable offline message', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    const error = await getJson('/api/x').catch((err: unknown) => err);
    expect((error as ApiError).message).toBe(OFFLINE_MESSAGE);
    expect((error as ApiError).retryable).toBe(true);
  });

  it('times out instead of hanging forever', async () => {
    globalThis.fetch = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }),
    ) as unknown as typeof fetch;

    const error = await getJson('/api/x', { timeoutMs: 10 }).catch((err: unknown) => err);
    expect((error as ApiError).status).toBe(0);
    expect((error as ApiError).message).toMatch(/took too long/i);
  });
});
