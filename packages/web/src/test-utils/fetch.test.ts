import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, mockFetch, reply } from './fetch';

/** The typed fetch stub other web tests trust. */
describe('mockFetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.fails('a test that ends with an unhandled request fails', async () => {
    mockFetch();
    await fetch('/api/moved_route?id=1');
  });

  it('allowUnhandled lets the test check `unhandled` itself (answered as a 404 problem)', async () => {
    const api = mockFetch({}, { allowUnhandled: true });
    const res = await fetch('/api/nowhere');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toBe('application/problem+json');
    expect(api.unhandled.map((c) => c.route)).toEqual(['GET /api/nowhere']);
  });

  it('reads method, headers and the JSON body from a Request as from an init', async () => {
    const api = mockFetch({ 'PUT /api/things': ({ body, headers, query }) => reply({ got: body, h: headers.get('x-test'), q: query.get('branch') }) });
    const viaRequest = await fetch(new Request('http://localhost/api/things?branch=dev', { method: 'PUT', headers: { 'x-test': 'r' }, body: JSON.stringify({ a: 1 }) }));
    expect(await viaRequest.json()).toEqual({ got: { a: 1 }, h: 'r', q: 'dev' });
    const viaInit = await fetch('/api/things', { method: 'PUT', headers: { 'x-test': 'i' }, body: JSON.stringify({ b: 2 }) });
    expect(await viaInit.json()).toEqual({ got: { b: 2 }, h: 'i', q: null });
    expect(api.callsTo('PUT /api/things')).toHaveLength(2);
  });

  it('answers that may not carry a body (204, 205, 304) come back empty instead of throwing', async () => {
    for (const status of [204, 205, 304]) {
      const res = jsonResponse({ ignored: true }, status);
      expect(res.status).toBe(status);
      expect(await res.text()).toBe('');
    }
  });

  it('restore puts back only fetch; other stubbed globals stay', async () => {
    const before = globalThis.fetch;
    vi.stubGlobal('matchMedia', () => 'kept');
    const api = mockFetch();
    expect(globalThis.fetch).toBe(api.fetch);
    api.restore();
    expect(globalThis.fetch).toBe(before);
    expect((globalThis as unknown as { matchMedia: () => string }).matchMedia()).toBe('kept');
  });
});
