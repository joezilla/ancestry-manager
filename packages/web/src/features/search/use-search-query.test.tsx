import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSearchQuery } from './use-search-query';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73TESTREQUEST7TESTREQU',
    },
  });
}

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

describe('useSearchQuery (Story 8.1)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse({ hits: [] })));
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is disabled (no fetch) when the query is empty', () => {
    const Wrapper = makeWrapper();
    renderHook(() => useSearchQuery(''), { wrapper: Wrapper });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('is disabled (no fetch) when the query is whitespace-only', () => {
    const Wrapper = makeWrapper();
    renderHook(() => useSearchQuery('   '), { wrapper: Wrapper });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fires GET /api/search?text=… when the query is non-empty', async () => {
    const Wrapper = makeWrapper();
    const { result } = renderHook(() => useSearchQuery('john'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchSpy).toHaveBeenCalled();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toMatch(/\/api\/search\?/);
    expect(url).toMatch(/text=john/);
    expect((init as RequestInit).method).toBe('GET');
  });

  it('passes an AbortSignal through to fetch (AC11 stale-query cancellation)', async () => {
    const Wrapper = makeWrapper();
    const { result } = renderHook(() => useSearchQuery('john'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const [, init] = fetchSpy.mock.calls[0]!;
    expect((init as RequestInit).signal).toBeDefined();
    expect((init as RequestInit).signal).toBeInstanceOf(AbortSignal);
  });
});
