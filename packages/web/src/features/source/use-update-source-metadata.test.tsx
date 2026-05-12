import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useUpdateSourceMetadata } from './use-update-source-metadata';
import { newRequestId } from '../../api/types';

const SOURCE_ID = 'S-01HXSOURCE00000000000000AB';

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

describe('useUpdateSourceMetadata (Story 3.4)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts to /api/update_source_metadata with the caller-provided request_id', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000ABCD', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const requestId = newRequestId();
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useUpdateSourceMetadata(), { wrapper: Wrapper });

    await result.current.mutateAsync({
      args: { source_id: SOURCE_ID, frontmatter: { title: 'New title' } },
      requestId,
    });

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/update_source_metadata');
    expect((init as RequestInit).method).toBe('POST');
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body).toEqual({
      source_id: SOURCE_ID,
      frontmatter: { title: 'New title' },
    });
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['x-ai-model']).toBe('human-ui');
    expect(headers['x-request-id']).toBe(requestId);
  });

  it('invalidates all four Source caches on success', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000ABCD', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const { qc, Wrapper } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const { result } = renderHook(() => useUpdateSourceMetadata(), { wrapper: Wrapper });
    await result.current.mutateAsync({
      args: { source_id: SOURCE_ID, frontmatter: { title: 'x' } },
      requestId: newRequestId(),
    });

    await waitFor(() => {
      const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
      expect(keys).toContainEqual(['source', SOURCE_ID]);
      expect(keys).toContainEqual(['source-backlinks', SOURCE_ID]);
      expect(keys).toContainEqual(['sources-list']);
      expect(keys).toContainEqual(['recent-edits']);
    });
  });
});
