import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useUpdateArtifactMetadata } from './use-update-artifact-metadata';
import { newRequestId } from '../../api/types';

const ARTIFACT_ID = 'A-01HXARTIFACT0000000000ABCD';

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

describe('useUpdateArtifactMetadata (Story 4.1)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts to /api/update_artifact_metadata with the caller-provided request_id', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000ABCD', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const requestId = newRequestId();
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useUpdateArtifactMetadata(), { wrapper: Wrapper });

    await result.current.mutateAsync({
      args: {
        artifact_id: ARTIFACT_ID,
        frontmatter: { display_name: 'New name' },
      },
      requestId,
    });

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/update_artifact_metadata');
    expect((init as RequestInit).method).toBe('POST');
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['x-request-id']).toBe(requestId);
  });

  it('invalidates all four Artifact caches on success', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000ABCD', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const { qc, Wrapper } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const { result } = renderHook(() => useUpdateArtifactMetadata(), { wrapper: Wrapper });
    await result.current.mutateAsync({
      args: { artifact_id: ARTIFACT_ID, frontmatter: { display_name: 'x' } },
      requestId: newRequestId(),
    });

    await waitFor(() => {
      const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
      expect(keys).toContainEqual(['artifact', ARTIFACT_ID]);
      expect(keys).toContainEqual(['artifact-backlinks', ARTIFACT_ID]);
      expect(keys).toContainEqual(['artifacts-list']);
      expect(keys).toContainEqual(['recent-edits']);
    });
  });
});
