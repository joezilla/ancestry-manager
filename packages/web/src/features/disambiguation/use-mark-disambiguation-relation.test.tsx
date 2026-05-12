import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useMarkDisambiguationRelation } from './use-mark-disambiguation-relation';
import { newRequestId } from '../../api/types';

const PERSON_A = 'P-01HXPERSON00000000000000A1';
const PERSON_B = 'P-01HXPERSON00000000000000A2';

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

describe('useMarkDisambiguationRelation (Story 5.3)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts to /api/mark_disambiguation_relation with the right shape', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED00000000000DISAMB', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const requestId = newRequestId();
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useMarkDisambiguationRelation(), { wrapper: Wrapper });

    await result.current.mutateAsync({
      args: { entity_id_a: PERSON_A, entity_id_b: PERSON_B, relation: 'different' },
      requestId,
    });

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/mark_disambiguation_relation');
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body).toEqual({
      entity_id_a: PERSON_A,
      entity_id_b: PERSON_B,
      relation: 'different',
    });
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['x-ai-model']).toBe('human-ui');
    expect(headers['x-request-id']).toBe(requestId);
  });

  it('invalidates BOTH Persons\' caches on success', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED00000000000DISAMB', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const { qc, Wrapper } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const { result } = renderHook(() => useMarkDisambiguationRelation(), { wrapper: Wrapper });
    await result.current.mutateAsync({
      args: {
        entity_id_a: PERSON_A,
        entity_id_b: PERSON_B,
        relation: 'candidate_same',
        reasoning: 'Same dates and birthplace.',
      },
      requestId: newRequestId(),
    });

    await waitFor(() => {
      const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
      // Both Persons' detail caches must be invalidated since both files mutate.
      expect(keys).toContainEqual(['person', PERSON_A]);
      expect(keys).toContainEqual(['person', PERSON_B]);
    });
  });
});
