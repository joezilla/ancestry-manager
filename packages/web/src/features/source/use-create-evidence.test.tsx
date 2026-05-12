import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCreateEvidence } from './use-create-evidence';
import { newRequestId } from '../../api/types';

const SOURCE_ID = 'S-01HXSOURCE00000000000000AB';
const PERSON_ID = 'P-01HXPERSON00000000000000CD';
const EVIDENCE_ID = 'EV-01HXEVIDENCE000000000000EF';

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

describe('useCreateEvidence (Story 3.3)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts to /api/create_evidence with the caller-provided request_id + evidence_id', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000ABCD', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const requestId = newRequestId();
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useCreateEvidence(), { wrapper: Wrapper });

    await result.current.mutateAsync({
      args: {
        target_source_id: SOURCE_ID,
        statement: 'Otto Reppot, age 43',
        surety: 'medium',
        evidence_id: EVIDENCE_ID,
      },
      requestId,
    });

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/create_evidence');
    expect((init as RequestInit).method).toBe('POST');
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.target_source_id).toBe(SOURCE_ID);
    expect(body.evidence_id).toBe(EVIDENCE_ID);
    expect(body.statement).toBe('Otto Reppot, age 43');
    expect(body.surety).toBe('medium');
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['x-ai-model']).toBe('human-ui');
    expect(headers['x-request-id']).toBe(requestId);
  });

  it('invalidates the target Source detail cache on success', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000ABCD', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const { qc, Wrapper } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const { result } = renderHook(() => useCreateEvidence(), { wrapper: Wrapper });
    await result.current.mutateAsync({
      args: { target_source_id: SOURCE_ID, statement: 'x' },
      requestId: newRequestId(),
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['source', SOURCE_ID] });
    });
  });

  it('invalidates Person caches for each subject_ref ending in P-', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000ABCD', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const { qc, Wrapper } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const { result } = renderHook(() => useCreateEvidence(), { wrapper: Wrapper });
    await result.current.mutateAsync({
      args: {
        target_source_id: SOURCE_ID,
        statement: 'x',
        subject_refs: [PERSON_ID, 'S-01HXOTHERSOURCE000000ABCD'],
      },
      requestId: newRequestId(),
    });

    await waitFor(() => {
      const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
      // Person scope (Story 3.5 polymorphic invalidator dispatches all five Person caches)
      expect(keys).toContainEqual(['person', PERSON_ID]);
      // Source caches
      expect(keys).toContainEqual(['source', SOURCE_ID]);
    });
  });
});
