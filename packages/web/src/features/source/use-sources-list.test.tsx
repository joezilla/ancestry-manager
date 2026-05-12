import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSourcesList } from './use-sources-list';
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

describe('useSourcesList', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('constructs the URL with type=source, created_desc, and the right offset', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    const { result } = renderHook(() => useSourcesList({ page: 1, pageSize: 50 }), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('type=source');
    expect(url).toContain('limit=50');
    expect(url).toContain('offset=0');
    expect(url).toContain('order_by=created_desc');
  });

  it('computes offset for page=3', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 200 }, { 'x-request-id': newRequestId() }),
    );
    renderHook(() => useSourcesList({ page: 3, pageSize: 50 }), { wrapper: makeWrapper() });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('offset=100');
  });

  it('derives totalPages / hasNext / hasPrev from server total', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { rows: new Array(50).fill({ id: 'S-x', display_name: 'x', type: 'source' }), total: 137 },
        { 'x-request-id': newRequestId() },
      ),
    );
    const { result } = renderHook(() => useSourcesList({ page: 2, pageSize: 50 }), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(result.current.totalPages).toBe(3);
    expect(result.current.hasPrev).toBe(true);
    expect(result.current.hasNext).toBe(true);
  });

  it('totalPages floor is 1 even when total=0', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    const { result } = renderHook(() => useSourcesList({ page: 1, pageSize: 50 }), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(result.current.totalPages).toBe(1);
    expect(result.current.hasNext).toBe(false);
    expect(result.current.hasPrev).toBe(false);
  });
});
