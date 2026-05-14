import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useStagedWriteDetail, stagedWriteQueryKey } from './use-staged-write-detail';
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

function problemResponse(status: number, problem: Record<string, unknown>): Response {
  return new Response(JSON.stringify(problem), {
    status,
    headers: { 'content-type': 'application/problem+json', 'x-request-id': newRequestId() },
  });
}

const STAGED_REQUEST_ID = '01HXSTAGED0000000000000000';

const HAPPY_DETAIL = {
  request_id: STAGED_REQUEST_ID,
  batch_id: 'batch-test',
  status: 'proposed' as const,
  proposed_by: {
    kind: 'agent' as const,
    model: 'claude-sonnet-4-7',
    version: '2026-04-30',
    prompt_template_id: 'research-v1',
  },
  proposed_at: '2026-05-13T12:00:00.000Z',
  target_entity: null,
  operation: 'create_source',
  payload: { title: 'detail under test' },
  human_decision: null,
  human_reasoning: null,
  updated: '2026-05-13T12:00:00.000Z',
  updated_by: {
    kind: 'agent' as const,
    model: 'claude-sonnet-4-7',
    version: '2026-04-30',
    prompt_template_id: 'research-v1',
  },
  body: '',
  file_path: 'staging/batch-test/01HXSTAGED0000000000000000.md',
};

describe('useStagedWriteDetail', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches detail by request_id and returns the DTO on success', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse(HAPPY_DETAIL, { 'x-request-id': newRequestId() })),
    );

    const { result } = renderHook(() => useStagedWriteDetail(STAGED_REQUEST_ID), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.data.request_id).toBe(STAGED_REQUEST_ID);
    expect(result.current.data?.data.operation).toBe('create_source');
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe(`/api/get_staged_write?request_id=${STAGED_REQUEST_ID}`);
  });

  it('surfaces 404 Problem-Details as a query error', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        problemResponse(404, {
          type: 'https://ancestry-manager.dev/errors/not-found',
          title: 'Not found',
          status: 404,
          detail: `get_staged_write: no staged write found for request_id ${STAGED_REQUEST_ID}`,
          instance: `request:${STAGED_REQUEST_ID}`,
        }),
      ),
    );
    const { result } = renderHook(() => useStagedWriteDetail(STAGED_REQUEST_ID), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    // The ApiError exposes the Problem-Details on `.problem`.
    const err = result.current.error as { problem: { status: number; type: string } };
    expect(err.problem.status).toBe(404);
    expect(err.problem.type).toBe('https://ancestry-manager.dev/errors/not-found');
  });

  it('does not fire when requestId is undefined', async () => {
    const { result } = renderHook(() => useStagedWriteDetail(undefined), {
      wrapper: makeWrapper(),
    });
    // The hook is disabled — wait for the microtask queue to drain so any
    // queued fetch would have fired, then assert none did.
    await waitFor(() => {
      expect(result.current.isFetching).toBe(false);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('exposes a stable query-key helper for invalidations', () => {
    expect(stagedWriteQueryKey(STAGED_REQUEST_ID)).toEqual(['staged-write', STAGED_REQUEST_ID]);
  });
});
