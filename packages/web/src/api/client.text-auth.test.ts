import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiGetText, apiHeadContentType } from './client';
import { AUTH_ERROR_TYPES, setAuthHooks, type AuthHooks } from './auth-hooks';
import { ApiError } from './types';

/** Story 35.9 (review I-20) — text and HEAD requests report auth errors like every other call. */
let hooks: { onAuthError: ReturnType<typeof vi.fn>; refreshSession: ReturnType<typeof vi.fn> };
const realFetch = globalThis.fetch;

beforeEach(() => {
  hooks = { onAuthError: vi.fn(), refreshSession: vi.fn(() => Promise.resolve()) };
  setAuthHooks({ csrfToken: () => 'csrf-1', ...hooks } as unknown as AuthHooks);
});
afterEach(() => {
  setAuthHooks(null);
  globalThis.fetch = realFetch;
});

const problem = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify({ title: 'x', status, detail: 'd', instance: '01HX73ROUTE0000000000000000', ...body }), { status, headers: { 'content-type': 'application/problem+json', 'x-request-id': '01HX73ROUTE0000000000000000' } });

describe('apiGetText', () => {
  it('sends the session cookie (same-origin credentials) and returns the text', async () => {
    const f = vi.fn(() => Promise.resolve(new Response('Ida Holm, born 1871', { status: 200, headers: { 'x-request-id': '01HX73ROUTE0000000000000000' } })));
    globalThis.fetch = f as unknown as typeof fetch;
    await expect(apiGetText('/api/serve_attachment/AT-1')).resolves.toBe('Ida Holm, born 1871');
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].credentials).toBe('same-origin');
    expect(hooks.onAuthError).not.toHaveBeenCalled();
  });

  it('a 401 reaches the auth state (sign-in) and still throws the problem', async () => {
    globalThis.fetch = vi.fn(() => Promise.resolve(problem(401, { type: AUTH_ERROR_TYPES.unauthenticated, detail: 'session expired' }))) as unknown as typeof fetch;
    await expect(apiGetText('/api/serve_attachment/AT-1')).rejects.toBeInstanceOf(ApiError);
    expect(hooks.onAuthError).toHaveBeenCalledWith('unauthenticated');
  });

  it('a workspace refusal re-reads the session', async () => {
    globalThis.fetch = vi.fn(() => Promise.resolve(problem(403, { type: AUTH_ERROR_TYPES.forbidden, code: 'workspace_only' }))) as unknown as typeof fetch;
    await expect(apiGetText('/api/serve_attachment/AT-1')).rejects.toBeInstanceOf(ApiError);
    expect(hooks.refreshSession).toHaveBeenCalled();
  });

  it('other errors do not touch the auth state', async () => {
    globalThis.fetch = vi.fn(() => Promise.resolve(problem(404, { type: 'https://ancestry-manager.dev/errors/not-found' }))) as unknown as typeof fetch;
    await expect(apiGetText('/api/serve_attachment/AT-1')).rejects.toBeInstanceOf(ApiError);
    expect(hooks.onAuthError).not.toHaveBeenCalled();
  });
});

describe('apiHeadContentType', () => {
  it('review 35.9: a 401 or 403 from the app re-reads the session (no body says why) before answering null', async () => {
    globalThis.fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 401 }))) as unknown as typeof fetch;
    await expect(apiHeadContentType('/api/blobs/abc')).resolves.toBeNull();
    expect(hooks.refreshSession).toHaveBeenCalledTimes(1);
    globalThis.fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 403 }))) as unknown as typeof fetch;
    await expect(apiHeadContentType('/api/blobs/abc')).resolves.toBeNull();
    expect(hooks.refreshSession).toHaveBeenCalledTimes(2);
    // never a sign-out by itself (a 401 may come from something else)
    expect(hooks.onAuthError).not.toHaveBeenCalled();
  });

  it('review 35.9: a 401 from another origin touches nothing', async () => {
    globalThis.fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 401 }))) as unknown as typeof fetch;
    await expect(apiHeadContentType('https://blobs.example.invalid/api/x')).resolves.toBeNull();
    expect(hooks.refreshSession).not.toHaveBeenCalled();
    expect(hooks.onAuthError).not.toHaveBeenCalled();
  });

  it('answers the content type, and null for a 404 without touching the auth state', async () => {
    globalThis.fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg; charset=binary' } }))) as unknown as typeof fetch;
    await expect(apiHeadContentType('/api/blobs/abc')).resolves.toBe('image/jpeg');
    globalThis.fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 404 }))) as unknown as typeof fetch;
    await expect(apiHeadContentType('/api/blobs/abc')).resolves.toBeNull();
    expect(hooks.onAuthError).not.toHaveBeenCalled();
  });
});
