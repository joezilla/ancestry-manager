import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useApproveStagedWrite, useRejectStagedWrite } from '../staging/use-staged-write-resolution';
import { renderHook } from '@testing-library/react';
import { newRequestId } from '../../api/types';
import { PendingReviewChip } from '../person/PendingReviewChip';

/**
 * Story 3.2 review P16 — locks in the D1 contract: when a Source-scoped chip
 * approves a staged write, only Source caches are invalidated; Person caches
 * stay untouched. Regression test for the "PendingReviewChip mutations
 * invalidate Person keys but never Source keys" finding.
 *
 * Renders an actual `PendingReviewChip` with `scope.entityType='source'`,
 * fires Approve, and asserts the cache-invalidation surface.
 */

const SOURCE_ID = 'S-01HXSOURCE00000000000000AB';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('SourceView ↔ PendingReviewChip approve flow (Story 3.2 P16)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn().mockResolvedValue(
      jsonResponse({ status: 'approved' }, { 'x-request-id': newRequestId() }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('approving a source-scoped staged write invalidates Source caches, not Person caches', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const Wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    const onResolved = vi.fn();
    render(
      <PendingReviewChip
        requestId="01HXSTAGED0000000000000000"
        scope={{ entityType: 'source', entityId: SOURCE_ID }}
        proposedReasoning="1 region on this Source"
        onResolved={onResolved}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByText('Pending review'));
    fireEvent.click(screen.getByRole('button', { name: 'approve staged write' }));
    await waitFor(() => expect(onResolved).toHaveBeenCalledTimes(1));

    const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);

    // SOURCE-family keys MUST be invalidated.
    expect(keys).toContainEqual(['source', SOURCE_ID]);
    expect(keys).toContainEqual(['source-backlinks', SOURCE_ID]);
    expect(keys).toContainEqual(['sources-list']);
    expect(keys).toContainEqual(['recent-edits']);

    // PERSON-family keys MUST NOT leak — this is the regression bar.
    expect(keys).not.toContainEqual(['person', SOURCE_ID]);
    expect(keys).not.toContainEqual(['people-list']);
    expect(keys).not.toContainEqual(['staged-writes', SOURCE_ID]);
  });

  it('rejecting a source-scoped staged write follows the same contract', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const Wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ status: 'rejected' }, { 'x-request-id': newRequestId() }),
    );

    const onResolved = vi.fn();
    render(
      <PendingReviewChip
        requestId="01HXSTAGED0000000000000000"
        scope={{ entityType: 'source', entityId: SOURCE_ID }}
        proposedReasoning="x"
        onResolved={onResolved}
      />,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getByText('Pending review'));
    fireEvent.click(screen.getByRole('button', { name: 'reject staged write' }));
    await waitFor(() => expect(onResolved).toHaveBeenCalledTimes(1));

    const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
    expect(keys).toContainEqual(['source', SOURCE_ID]);
    expect(keys).not.toContainEqual(['person', SOURCE_ID]);
  });

  // Defense-in-depth — symmetric assertion for the Person side, to lock in
  // that the polymorphic hook didn't accidentally invalidate both families.
  it('person-scoped approve does NOT touch Source caches', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const Wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => useApproveStagedWrite({ entityType: 'person', entityId: 'P-01HXPERSN00000000000000AAB' }),
      { wrapper: Wrapper },
    );
    result.current.mutate({
      staged_request_id: '01HXSTAGED0000000000000000',
      human_reasoning: 'ok',
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
    expect(keys).toContainEqual(['person', 'P-01HXPERSN00000000000000AAB']);
    expect(keys).not.toContainEqual(['source', 'P-01HXPERSN00000000000000AAB']);
    expect(keys).not.toContainEqual(['sources-list']);
    // useRejectStagedWrite is symmetric; tested separately in
    // use-staged-write-resolution.test.tsx. This file's job is to lock in the
    // chip→hook integration with the actual PendingReviewChip render.
    expect(useRejectStagedWrite).toBeDefined();
  });
});
