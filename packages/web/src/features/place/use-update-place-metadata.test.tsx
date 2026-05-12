import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useUpdatePlaceMetadata } from './use-update-place-metadata';
import { newRequestId } from '../../api/types';

const PLACE_ID = 'PL-01HXPLACE00000000000000XY';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    qc,
    Wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    ),
  };
}

describe('useUpdatePlaceMetadata (Story 5.1)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts to /api/update_place_metadata with the caller-provided request_id', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED000000000000PLACE', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const requestId = newRequestId();
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useUpdatePlaceMetadata(), { wrapper: Wrapper });

    await result.current.mutateAsync({
      args: { place_id: PLACE_ID, frontmatter: { display_name: 'Köln' } },
      requestId,
    });

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/update_place_metadata');
    expect((init as RequestInit).method).toBe('POST');
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body).toEqual({
      place_id: PLACE_ID,
      frontmatter: { display_name: 'Köln' },
    });
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['x-ai-model']).toBe('human-ui');
    expect(headers['x-request-id']).toBe(requestId);
  });

  it('invalidates all four Place caches on success', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED000000000000PLACE', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const { qc, Wrapper } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const { result } = renderHook(() => useUpdatePlaceMetadata(), { wrapper: Wrapper });
    await result.current.mutateAsync({
      args: { place_id: PLACE_ID, frontmatter: { display_name: 'x' } },
      requestId: newRequestId(),
    });

    await waitFor(() => {
      const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
      expect(keys).toContainEqual(['place', PLACE_ID]);
      expect(keys).toContainEqual(['place-backlinks', PLACE_ID]);
      expect(keys).toContainEqual(['places-list']);
      expect(keys).toContainEqual(['recent-edits']);
    });
  });
});
