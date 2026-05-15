import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSmartGroup,
  deleteSmartGroup,
  getSmartGroup,
  listSmartGroups,
  updateSmartGroup,
} from './smart-groups';
import { newRequestId } from './types';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('api/smart-groups — Story 8.2 wire shape', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('listSmartGroups GETs /api/smart_groups with limit + offset query string', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    await listSmartGroups({ limit: 25, offset: 50 });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/smart_groups?limit=25&offset=50');
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('GET');
  });

  it('listSmartGroups omits query string when no args', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    await listSmartGroups();
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/smart_groups');
  });

  it('getSmartGroup encodes the id in the path', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          id: 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          name: 'x',
          query: { text: 'y' },
          created: '2026-05-15T00:00:00.000Z',
          updated: '2026-05-15T00:00:00.000Z',
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    await getSmartGroup('SG-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/smart_groups/SG-01HX5K3J9P0E2VKQ8M2NWNZA0X');
  });

  it('createSmartGroup POSTs JSON to /api/smart_groups with the expected body', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          smart_group_id: 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          name: 'Test',
          query: { text: 'reppot' },
          commit_sha: 'abc',
          replayed: false,
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    await createSmartGroup({ name: 'Test', query: { text: 'reppot' } });
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('/api/smart_groups');
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      name: 'Test',
      query: { text: 'reppot' },
    });
  });

  it('updateSmartGroup PATCHes JSON to /api/smart_groups/:id', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          smart_group_id: 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          name: 'New',
          query: { text: 'reppot' },
          fields_changed: ['name'],
          commit_sha: 'abc',
          replayed: false,
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    await updateSmartGroup('SG-01HX5K3J9P0E2VKQ8M2NWNZA0X', { name: 'New' });
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(
      '/api/smart_groups/SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
    );
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body as string)).toEqual({ name: 'New' });
  });

  it('deleteSmartGroup DELETEs /api/smart_groups/:id', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          deleted: true,
          smart_group_id: 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          commit_sha: 'abc',
          replayed: false,
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    await deleteSmartGroup('SG-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(
      '/api/smart_groups/SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
    );
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('DELETE');
  });

  it('plumbs opts.signal through to fetch on getSmartGroup', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          id: 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          name: 'x',
          query: { text: 'y' },
          created: '',
          updated: '',
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    const controller = new AbortController();
    await getSmartGroup('SG-01HX5K3J9P0E2VKQ8M2NWNZA0X', { signal: controller.signal });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal).toBe(controller.signal);
  });
});
