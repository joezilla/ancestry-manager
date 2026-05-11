import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRecentEdits } from './use-recent-edits';
import { newRequestId } from '../../api/types';

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('useRecentEdits', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches /api/query?limit=20&order_by=updated_desc on mount', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    const { result } = renderHook(() => useRecentEdits(), { wrapper: makeWrapper() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('limit=20');
    expect(url).toContain('order_by=updated_desc');
  });

  it('returns the QueryResponse rows + total via TanStack Query', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          rows: [{ id: 'P-01HX0000000000000000000A', display_name: 'Test Person', type: 'person', updated: '2026-05-11T11:00:00.000Z' }],
          total: 1,
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    const { result } = renderHook(() => useRecentEdits(), { wrapper: makeWrapper() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.data.rows).toHaveLength(1);
    expect(result.current.data?.data.total).toBe(1);
  });
});
