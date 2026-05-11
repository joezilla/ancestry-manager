import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiGet, apiPost, __resetMissingHeaderWarning } from './client';
import { ApiError, newRequestId, type RequestId } from './types';
import { ERROR_TYPES } from './problem-details';

/**
 * Tests exercise the REAL `apiGet` / `apiPost` against a mocked `globalThis.fetch`.
 * Critical anti-pattern guard: NEVER inline-reimplement the wrapper inside a
 * test. If a test passes by reproducing the wrapper's logic in the test body,
 * the production code has zero coverage (Story 2.1 F1 finding).
 */

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
    ...init,
  });
}

function problemResponse(
  body: unknown,
  status: number,
  responseRequestId: string,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/problem+json',
      'x-request-id': responseRequestId,
    },
  });
}

describe('apiGet', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    __resetMissingHeaderWarning();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('mints a ULID-shaped x-request-id header when none is provided', async () => {
    const echoed = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ ok: true }, { headers: { 'x-request-id': echoed } }),
    );

    await apiGet('/api/probe');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['x-request-id']).toMatch(ULID_PATTERN);
  });

  it('honors a caller-provided request_id verbatim (no regeneration)', async () => {
    const callerId = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ ok: true }, { headers: { 'x-request-id': callerId } }),
    );

    await apiGet('/api/probe', { request_id: callerId });

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['x-request-id']).toBe(callerId);
  });

  it("returns the server's echoed x-request-id, not the request-side one", async () => {
    const requestId = newRequestId();
    const serverMintedId = newRequestId();
    expect(requestId).not.toBe(serverMintedId);
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { rows: [] },
        { headers: { 'x-request-id': serverMintedId } },
      ),
    );

    const result = await apiGet<{ rows: unknown[] }>('/api/query', {
      request_id: requestId,
    });

    expect(result.request_id).toBe(serverMintedId);
    expect(result.data).toEqual({ rows: [] });
  });

  it('falls back to the request-side id and warns once when the response is missing the header', async () => {
    const requestId = newRequestId();
    // jsonResponse without x-request-id in headers.
    // Fresh Response per call — the body can only be read once per instance.
    fetchSpy.mockImplementation(() => Promise.resolve(jsonResponse({ ok: true })));
    vi.stubEnv('DEV', true);

    const r1 = await apiGet('/api/probe', { request_id: requestId });
    const r2 = await apiGet('/api/probe', { request_id: requestId });
    const r3 = await apiGet('/api/probe', { request_id: requestId });

    expect(r1.request_id).toBe(requestId);
    expect(r2.request_id).toBe(requestId);
    expect(r3.request_id).toBe(requestId);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });

  it('falls back to the request-side id when the server returns a malformed (non-ULID) header', async () => {
    const requestId = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ ok: true }, { headers: { 'x-request-id': 'not-a-ulid' } }),
    );

    const result = await apiGet('/api/probe', { request_id: requestId });
    expect(result.request_id).toBe(requestId);
  });

  it('parses non-2xx Problem-Details into a thrown ApiError', async () => {
    const responseId = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      problemResponse(
        {
          type: ERROR_TYPES.not_found,
          title: 'Not found',
          status: 404,
          detail: 'Entity P-01HX… does not exist',
          instance: `request:${responseId}`,
        },
        404,
        responseId,
      ),
    );

    await expect(apiGet('/api/get-entity?id=P-01HXNOPE')).rejects.toMatchObject({
      name: 'ApiError',
      problem: { type: ERROR_TYPES.not_found, status: 404 },
      request_id: responseId,
    });
  });

  it('synthesizes ApiError for non-2xx without Problem-Details (gateway error)', async () => {
    const requestId = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      new Response('<html>Bad Gateway</html>', {
        status: 502,
        statusText: 'Bad Gateway',
        headers: { 'content-type': 'text/html' },
      }),
    );

    let caught: unknown = null;
    try {
      await apiGet('/api/probe', { request_id: requestId });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const err = caught as ApiError;
    expect(err.problem.type).toBe(ERROR_TYPES.internal);
    expect(err.problem.status).toBe(502);
    expect(err.request_id).toBe(requestId);
  });

  it('propagates AbortSignal to fetch', async () => {
    const controller = new AbortController();
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ ok: true }, { headers: { 'x-request-id': newRequestId() } }),
    );

    await apiGet('/api/probe', { signal: controller.signal });

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal).toBe(controller.signal);
  });

  it('handles empty 200 body without crashing on JSON parse', async () => {
    const responseId = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      new Response('', {
        status: 200,
        headers: { 'x-request-id': responseId, 'content-type': 'application/json' },
      }),
    );
    const result = await apiGet('/api/probe');
    expect(result.request_id).toBe(responseId);
    expect(result.data).toBeUndefined();
  });
});

describe('apiPost', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    __resetMissingHeaderWarning();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends body as JSON with content-type: application/json', async () => {
    const echoed = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ id: 'S-01HX…' }, { headers: { 'x-request-id': echoed } }),
    );

    await apiPost('/api/create-source', { title: 'Birth certificate' });

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['content-type']).toBe('application/json');
    expect(init.body).toBe('{"title":"Birth certificate"}');
  });

  it('sends body keys verbatim (does NOT silently snake_case)', async () => {
    const echoed = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ ok: true }, { headers: { 'x-request-id': echoed } }),
    );

    // The whole point: snake_case is the caller's responsibility.
    await apiPost('/api/create-source', { created_by: 'human:mark' });

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({ created_by: 'human:mark' });
  });

  it('REGRESSION GUARD: pass-through is not snake_casing camelCase keys', async () => {
    // If a future refactor adds a camelToSnake helper to apiPost, this
    // test fails — proving the prior snake_case test was tautological.
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ ok: true }, { headers: { 'x-request-id': newRequestId() } }),
    );

    await apiPost('/api/probe', { createdBy: 'human:mark', someNestedField: { innerCamel: 1 } });

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const wire = init.body as string;
    expect(wire).toContain('"createdBy"');
    expect(wire).toContain('"someNestedField"');
    expect(wire).toContain('"innerCamel"');
    expect(wire).not.toContain('"created_by"');
    expect(wire).not.toContain('"some_nested_field"');
    expect(wire).not.toContain('"inner_camel"');
  });

  it('propagates AbortSignal to fetch', async () => {
    const controller = new AbortController();
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ ok: true }, { headers: { 'x-request-id': newRequestId() } }),
    );

    await apiPost('/api/probe', { x: 1 }, { signal: controller.signal });

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal).toBe(controller.signal);
  });

  it('honors caller-provided request_id', async () => {
    const callerId: RequestId = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ ok: true }, { headers: { 'x-request-id': callerId } }),
    );

    await apiPost('/api/probe', { x: 1 }, { request_id: callerId });

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['x-request-id']).toBe(callerId);
  });

  it('passes FormData body verbatim and DOES NOT set content-type (fetch infers it)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ ok: true }, { headers: { 'x-request-id': newRequestId() } }),
    );

    const fd = new FormData();
    fd.append('field', 'value');
    await apiPost('/api/upload', fd);

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.body).toBe(fd);
    const headers = init.headers as Record<string, string>;
    expect(headers['content-type']).toBeUndefined();
  });

  it('merges opts.headers into the request, with caller values overriding defaults', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ ok: true }, { headers: { 'x-request-id': newRequestId() } }),
    );

    await apiPost(
      '/api/create-source',
      { x: 1 },
      {
        headers: {
          'x-ai-model': 'claude-opus-4-7',
          'x-ai-version': '2026-04-30',
          'x-ai-prompt-template-id': 'research-v1',
          accept: 'application/problem+json',
        },
      },
    );

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['x-ai-model']).toBe('claude-opus-4-7');
    expect(headers['x-ai-version']).toBe('2026-04-30');
    expect(headers['x-ai-prompt-template-id']).toBe('research-v1');
    // Caller override won: 'application/problem+json' instead of default 'application/json'.
    expect(headers['accept']).toBe('application/problem+json');
  });

  it('reserved `x-request-id` header from caller is silently dropped', async () => {
    const callerId = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ ok: true }, { headers: { 'x-request-id': callerId } }),
    );

    await apiPost(
      '/api/probe',
      { x: 1 },
      {
        request_id: callerId,
        headers: { 'x-request-id': 'attempted-override' },
      },
    );

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['x-request-id']).toBe(callerId);
  });

  it('throws ApiError synchronously when body has a BigInt', async () => {
    // JSON.stringify on BigInt throws — must surface as ApiError, not a raw TypeError.
    let caught: unknown = null;
    try {
      await apiPost('/api/probe', { count: 1n });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const err = caught as ApiError;
    expect(err.problem.title).toBe('Invalid request body');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('throws ApiError when JSON.stringify returns undefined (body was undefined / function / symbol)', async () => {
    let caught: unknown = null;
    try {
      await apiPost('/api/probe', undefined);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const err = caught as ApiError;
    expect(err.problem.detail).toMatch(/serialized to undefined/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('error normalization (AbortError, network failures, malformed JSON)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    __resetMissingHeaderWarning();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes AbortError into ApiError with title "Request aborted"', async () => {
    const abortErr = new DOMException('aborted', 'AbortError');
    fetchSpy.mockRejectedValueOnce(abortErr);

    let caught: unknown = null;
    try {
      await apiGet('/api/probe');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const err = caught as ApiError;
    expect(err.problem.title).toBe('Request aborted');
    expect(err.problem.status).toBe(0);
  });

  it('normalizes network failures (TypeError) into ApiError', async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(apiGet('/api/probe')).rejects.toMatchObject({
      name: 'ApiError',
      problem: { title: 'Network error', status: 0 },
    });
  });

  it('normalizes a 2xx response with non-JSON body into ApiError, not raw SyntaxError', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response('<html>not json</html>', {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-request-id': newRequestId() },
      }),
    );

    await expect(apiGet('/api/probe')).rejects.toMatchObject({
      name: 'ApiError',
      problem: { detail: expect.stringMatching(/non-JSON body/) },
    });
  });

  it('normalizes problem+json with malformed body into ApiError, not raw SyntaxError', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response('{ not valid json', {
        status: 500,
        headers: {
          'content-type': 'application/problem+json',
          'x-request-id': newRequestId(),
        },
      }),
    );

    await expect(apiGet('/api/probe')).rejects.toMatchObject({
      name: 'ApiError',
      problem: { detail: expect.stringMatching(/did not parse as JSON/) },
    });
  });
});
