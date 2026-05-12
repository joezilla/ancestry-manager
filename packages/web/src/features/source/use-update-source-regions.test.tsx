import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useUpdateSourceRegions } from './use-update-source-regions';
import { newRequestId } from '../../api/types';

const SOURCE_ID = 'S-01HXSOURCE00000000000000AB';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function makeWrapper(client?: QueryClient) {
  const qc =
    client ?? new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return {
    qc,
    Wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    ),
  };
}

describe('useUpdateSourceRegions (Story 3.2)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts to /api/update_source_regions with the caller-provided request_id', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000ABCD', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const requestId = newRequestId();
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useUpdateSourceRegions(), { wrapper: Wrapper });

    result.current.mutate({
      args: { entity_id: SOURCE_ID, regions: [] },
      requestId,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['x-request-id']).toBe(requestId);
    // HUMAN_UI_PROVENANCE_HEADERS applied.
    expect((init.headers as Record<string, string>)['x-ai-model']).toBe('human-ui');
  });

  it('P13: narrowly invalidates ONLY [source, id] on staging (broader caches deferred to approval)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000ABCD', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const { Wrapper } = makeWrapper(qc);
    const { result } = renderHook(() => useUpdateSourceRegions(), { wrapper: Wrapper });

    result.current.mutate({
      args: { entity_id: SOURCE_ID, regions: [] },
      requestId: newRequestId(),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
    expect(keys).toContainEqual(['source', SOURCE_ID]);
    // Staged writes don't change visible Source frontmatter (FR60) — broader
    // caches stay valid until the chip's approve/reject mutation runs.
    expect(keys).not.toContainEqual(['source-backlinks', SOURCE_ID]);
    expect(keys).not.toContainEqual(['sources-list']);
    expect(keys).not.toContainEqual(['recent-edits']);
  });
});
