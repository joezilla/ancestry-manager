import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { apiGet, __resetMissingHeaderWarning } from './client';
import { ApiError, newRequestId } from './types';
import { ERROR_TYPES } from './problem-details';

/**
 * Integration test proving useQuery + apiGet compose correctly: the success
 * path surfaces `result.data`, and the failure path surfaces an `ApiError`
 * instance through `result.error`. This is the contract Story 2.4+ relies on.
 */

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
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

describe('useQuery + apiGet integration', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    __resetMissingHeaderWarning();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('useQuery succeeds and surfaces ApiResult shape', async () => {
    const responseId = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [{ id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X' }] }, { 'x-request-id': responseId }),
    );

    const { result } = renderHook(
      () =>
        useQuery({
          queryKey: ['probe'],
          queryFn: () => apiGet<{ rows: { id: string }[] }>('/api/query'),
        }),
      { wrapper: makeWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.request_id).toBe(responseId);
    expect(result.current.data?.data.rows[0]?.id).toBe('P-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('useQuery surfaces ApiError on Problem-Details response', async () => {
    const responseId = newRequestId();
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: ERROR_TYPES.not_found,
          title: 'Not found',
          status: 404,
          detail: 'Synthetic test entity does not exist',
          instance: `request:${responseId}`,
        }),
        {
          status: 404,
          headers: {
            'content-type': 'application/problem+json',
            'x-request-id': responseId,
          },
        },
      ),
    );

    const { result } = renderHook(
      () =>
        useQuery({
          queryKey: ['probe-error'],
          queryFn: () => apiGet('/api/get-entity?id=P-01HXNOPE'),
        }),
      { wrapper: makeWrapper() },
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    const err = result.current.error as ApiError;
    expect(err.problem.type).toBe(ERROR_TYPES.not_found);
    expect(err.request_id).toBe(responseId);
  });
});
