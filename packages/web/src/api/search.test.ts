import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchEntities } from './search';
import { newRequestId } from './types';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('api/search — searchEntities (Story 8.1 AC7)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('GETs /api/search with percent-encoded text', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ hits: [] }, { 'x-request-id': newRequestId() }),
    );
    await searchEntities({ text: '"john reppot"' });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url.startsWith('/api/search?')).toBe(true);
    // `URLSearchParams` percent-encodes `"` as `%22` and space as `+`.
    expect(url).toContain('text=%22john+reppot%22');
  });

  it('appends limit when provided', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ hits: [] }, { 'x-request-id': newRequestId() }),
    );
    await searchEntities({ text: 'john', limit: 25 });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('text=john');
    expect(url).toContain('limit=25');
  });

  it('omits limit when undefined (server default applies)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ hits: [] }, { 'x-request-id': newRequestId() }),
    );
    await searchEntities({ text: 'john' });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).not.toContain('limit=');
  });

  it('plumbs opts.signal through to fetch (AC11 abort)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ hits: [] }, { 'x-request-id': newRequestId() }),
    );
    const controller = new AbortController();
    await searchEntities({ text: 'john' }, { signal: controller.signal });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal).toBe(controller.signal);
  });

  it('returns the parsed hits shape on success', async () => {
    const hit = {
      id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X',
      type: 'person' as const,
      displayName: 'John Reppot',
      snippet: 'born <mark>John</mark>',
      rank: -1,
    };
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ hits: [hit] }, { 'x-request-id': newRequestId() }),
    );
    const result = await searchEntities({ text: 'john' });
    expect(result.data.hits).toEqual([hit]);
  });
});
