import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useUpdateConclusion } from './use-update-conclusion';
import { newRequestId } from '../../api/types';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return {
    client,
    wrapper: function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    },
  };
}

describe('useUpdateConclusion', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls updateConclusion with the right payload and surfaces staged status', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000000', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );

    const { wrapper } = makeWrapper();
    const { result } = renderHook(() => useUpdateConclusion(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        entity_id: 'P-01HXPERSON00000000000000A',
        conclusion_id: 'CO-01HXCONCLUSION00000000AA',
        reasoning: 'gravestone confirms',
      });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.data.status).toBe('staged');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('invalidates [person, entityId] and [people-list] and [staged-writes, entityId] on success', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000000', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );

    const { client, wrapper } = makeWrapper();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    const { result } = renderHook(() => useUpdateConclusion(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({
        entity_id: 'P-01HXPERSON00000000000000A',
        conclusion_id: 'CO-01HXCONCLUSION00000000AA',
        reasoning: 'x',
      });
    });

    const keys = invalidateSpy.mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey);
    expect(keys).toContainEqual(['person', 'P-01HXPERSON00000000000000A']);
    expect(keys).toContainEqual(['people-list']);
    expect(keys).toContainEqual(['staged-writes', 'P-01HXPERSON00000000000000A']);
    // Story 2.6 review patch P1: dashboard must refresh after writes.
    expect(keys).toContainEqual(['recent-edits']);
  });

  it('surfaces ApiError on server failure', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/validation',
          title: 'Validation failed',
          status: 400,
          detail: 'reasoning too long',
          instance: 'request:01HXFAILED000000000000000',
        }),
        {
          status: 400,
          headers: {
            'content-type': 'application/problem+json',
            'x-request-id': newRequestId(),
          },
        },
      ),
    );

    const { wrapper } = makeWrapper();
    const { result } = renderHook(() => useUpdateConclusion(), { wrapper });

    await act(async () => {
      try {
        await result.current.mutateAsync({
          entity_id: 'P-01HXPERSON00000000000000A',
          conclusion_id: 'CO-01HXCONCLUSION00000000AA',
          reasoning: 'too long',
        });
      } catch {
        // expected
      }
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeDefined();
  });
});
