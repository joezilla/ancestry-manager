import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listCategories, queryEntitiesByCategory } from './categories';
import { newRequestId } from './types';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': newRequestId(),
    },
  });
}

describe('api/categories — Story 8.3 wire shape', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('listCategories GETs /api/categories', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    await listCategories();
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('/api/categories');
  });

  it('queryEntitiesByCategory builds the URL with category_prefix encoded', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    await queryEntitiesByCategory({ category_prefix: 'category:family/reppot' });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('category_prefix=category%3Afamily%2Freppot');
  });

  it('queryEntitiesByCategory appends limit + offset when provided', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    await queryEntitiesByCategory({
      category_prefix: 'category:foo',
      limit: 50,
      offset: 100,
    });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('limit=50');
    expect(url).toContain('offset=100');
  });
});
