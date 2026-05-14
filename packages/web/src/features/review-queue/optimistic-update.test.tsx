import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router';
import { ApproveDialog } from './ApproveDialog';
import { RejectDialog } from './RejectDialog';
import { stagedWriteQueryKey } from './use-staged-write-detail';
import { newRequestId } from '../../api/types';
import type { StagedWriteDetailDto } from '../../api/entities';

/**
 * Story 7.4 AC11 — optimistic-update tests for ApproveDialog and RejectDialog.
 *
 * Pattern: seed the QueryClient with a fake `['staged-write', requestId]`
 * cache entry, fire the mutation, assert the cache flips immediately to
 * approved/rejected (optimistic state), then resolve the mutation to a
 * Problem-Details rejection and assert the cache rolls back.
 */

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-request-id': newRequestId() },
  });
}

function problemResponse(status: number, problem: Record<string, unknown>): Response {
  return new Response(JSON.stringify(problem), {
    status,
    headers: { 'content-type': 'application/problem+json', 'x-request-id': newRequestId() },
  });
}

const STAGED_ID = '01HXSTAGED0000000000000000';

const SEED_DETAIL: StagedWriteDetailDto = {
  request_id: STAGED_ID,
  batch_id: 'batch-test',
  status: 'proposed',
  proposed_by: {
    kind: 'agent',
    model: 'claude-sonnet-4-7',
    version: '2026-04-30',
    prompt_template_id: 'research-v1',
  },
  proposed_at: '2026-05-13T12:00:00.000Z',
  target_entity: null,
  operation: 'create_source',
  payload: { title: 'original' },
  human_decision: null,
  human_reasoning: null,
  updated: '2026-05-13T12:00:00.000Z',
  updated_by: {
    kind: 'agent',
    model: 'claude-sonnet-4-7',
    version: '2026-04-30',
    prompt_template_id: 'research-v1',
  },
  body: '',
  file_path: 'staging/batch-test/01HXSTAGED0000000000000000.md',
};

function harnessWithSeed() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Seed the detail cache with a wrapper matching the ApiResult shape.
  client.setQueryData(stagedWriteQueryKey(STAGED_ID), {
    data: SEED_DETAIL,
    request_id: '01HXSEEDED000000000000000A',
  });
  // Seed the review-queue list with one matching row so we can verify it
  // also goes through the AC12 invalidation path.
  client.setQueryData(['review-queue'], { rows: [{ request_id: STAGED_ID, status: 'proposed' }] });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/review-queue/01HXSTAGED0000000000000000']}>
        <Routes>
          <Route path="/review-queue" element={<div>Review Queue</div>} />
          <Route path="/review-queue/:id" element={children} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { client, Wrapper };
}

describe('Story 7.4 AC11 — optimistic update', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let resolveFetch: ((response: Response) => void) | null = null;

  beforeEach(() => {
    fetchSpy = vi.fn();
    resolveFetch = null;
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('ApproveDialog: seeded cache flips to approved immediately, then rolls back on Problem-Details', async () => {
    // Pause the fetch so we can observe the optimistic state before the
    // server response arrives.
    fetchSpy.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const { client, Wrapper } = harnessWithSeed();
    render(
      <Wrapper>
        <ApproveDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
        />
      </Wrapper>,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Approve$/i }));

    // OPTIMISTIC PHASE: cache flipped to approved before server replied.
    await waitFor(() => {
      const cached = client.getQueryData(stagedWriteQueryKey(STAGED_ID)) as
        | { data: StagedWriteDetailDto }
        | undefined;
      expect(cached?.data.status).toBe('approved');
      expect(cached?.data.human_decision).toBe('approve');
    });

    // Resolve the fetch with a Problem-Details rejection.
    resolveFetch?.(
      problemResponse(400, {
        type: 'https://ancestry-manager.dev/errors/validation',
        title: 'Validation failed',
        status: 400,
        detail: 'simulated server rejection',
        instance: 'request:01HX',
      }),
    );

    // ROLLBACK PHASE: cache returns to proposed.
    await waitFor(() => {
      const cached = client.getQueryData(stagedWriteQueryKey(STAGED_ID)) as
        | { data: StagedWriteDetailDto }
        | undefined;
      expect(cached?.data.status).toBe('proposed');
      expect(cached?.data.human_decision).toBeNull();
    });
  });

  it('RejectDialog: seeded cache flips to rejected immediately, then rolls back on Problem-Details', async () => {
    fetchSpy.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const { client, Wrapper } = harnessWithSeed();
    render(
      <Wrapper>
        <RejectDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
        />
      </Wrapper>,
    );
    fireEvent.change(screen.getByLabelText(/Reasoning/), { target: { value: 'no good' } });
    fireEvent.click(screen.getByRole('button', { name: /^Reject$/ }));

    await waitFor(() => {
      const cached = client.getQueryData(stagedWriteQueryKey(STAGED_ID)) as
        | { data: StagedWriteDetailDto }
        | undefined;
      expect(cached?.data.status).toBe('rejected');
      expect(cached?.data.human_decision).toBe('reject');
      expect(cached?.data.human_reasoning).toBe('no good');
    });

    resolveFetch?.(
      problemResponse(500, {
        type: 'https://ancestry-manager.dev/errors/internal',
        title: 'Internal',
        status: 500,
        detail: 'oops',
        instance: 'request:01HX',
      }),
    );

    await waitFor(() => {
      const cached = client.getQueryData(stagedWriteQueryKey(STAGED_ID)) as
        | { data: StagedWriteDetailDto }
        | undefined;
      expect(cached?.data.status).toBe('proposed');
      expect(cached?.data.human_decision).toBeNull();
    });
  });

  it('ApproveDialog success path: optimistic state stays approved (server confirms)', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ request_id: newRequestId(), status: 'approved' })),
    );
    const { client, Wrapper } = harnessWithSeed();
    render(
      <Wrapper>
        <ApproveDialog
          open
          onClose={() => undefined}
          stagedRequestId={STAGED_ID}
          targetEntity={null}
        />
      </Wrapper>,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Approve$/i }));
    // Wait for the navigation effect to resolve.
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    // The mutation succeeds; the cache reflects the optimistic-then-confirmed
    // state OR the invalidated/refetching state. Either way, NOT proposed.
    const cached = client.getQueryData(stagedWriteQueryKey(STAGED_ID)) as
      | { data: StagedWriteDetailDto }
      | undefined;
    if (cached !== undefined) {
      expect(cached.data.status).not.toBe('proposed');
    }
  });
});
