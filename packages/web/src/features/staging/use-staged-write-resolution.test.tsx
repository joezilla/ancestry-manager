import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useApproveStagedWrite,
  useRejectStagedWrite,
} from './use-staged-write-resolution';
import { newRequestId } from '../../api/types';

/**
 * Story 3.2 review D1 — verifies that the polymorphic approve/reject hooks
 * dispatch cache invalidation to the right entity-type family. The
 * `scope` discriminator MUST drive which keys are invalidated; using
 * `entityType: 'source'` MUST NOT touch Person caches and vice versa.
 */

const PERSON_ID = 'P-01HXPERSN00000000000000AAB';
const SOURCE_ID = 'S-01HXSOURCE00000000000000AB';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function makeWrapper(qc: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

describe('useApproveStagedWrite (Story 3.2 D1)', () => {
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

  it('person scope → invalidates Person-family keys only', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const { result } = renderHook(
      () => useApproveStagedWrite({ entityType: 'person', entityId: PERSON_ID }),
      { wrapper: makeWrapper(qc) },
    );
    result.current.mutate({
      staged_request_id: '01HXSTAGED0000000000000000',
      human_reasoning: 'ok',
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const keys = spy.mock.calls.map((c) => c[0]?.queryKey);
    // Person-family keys MUST be invalidated.
    expect(keys).toContainEqual(['person', PERSON_ID]);
    expect(keys).toContainEqual(['person-backlinks', PERSON_ID]);
    expect(keys).toContainEqual(['people-list']);
    expect(keys).toContainEqual(['staged-writes', PERSON_ID]);
    expect(keys).toContainEqual(['recent-edits']);
    // Source-family keys MUST NOT be invalidated.
    expect(keys).not.toContainEqual(['source', PERSON_ID]);
    expect(keys).not.toContainEqual(['sources-list']);
  });

  it('source scope → invalidates Source-family keys only (no Person-cache pollution)', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const { result } = renderHook(
      () => useApproveStagedWrite({ entityType: 'source', entityId: SOURCE_ID }),
      { wrapper: makeWrapper(qc) },
    );
    result.current.mutate({
      staged_request_id: '01HXSTAGED0000000000000000',
      human_reasoning: 'ok',
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const keys = spy.mock.calls.map((c) => c[0]?.queryKey);
    expect(keys).toContainEqual(['source', SOURCE_ID]);
    expect(keys).toContainEqual(['source-backlinks', SOURCE_ID]);
    expect(keys).toContainEqual(['sources-list']);
    expect(keys).toContainEqual(['recent-edits']);
    // Person-family keys MUST NOT be invalidated.
    expect(keys).not.toContainEqual(['person', SOURCE_ID]);
    expect(keys).not.toContainEqual(['people-list']);
    expect(keys).not.toContainEqual(['staged-writes', SOURCE_ID]);
  });
});

describe('useRejectStagedWrite (Story 3.2 D1)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchSpy = vi.fn().mockResolvedValue(
      jsonResponse({ status: 'rejected' }, { 'x-request-id': newRequestId() }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('source scope → invalidates Source-family keys', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    const { result } = renderHook(
      () => useRejectStagedWrite({ entityType: 'source', entityId: SOURCE_ID }),
      { wrapper: makeWrapper(qc) },
    );
    result.current.mutate({
      staged_request_id: '01HXSTAGED0000000000000000',
      human_reasoning: 'wrong source',
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const keys = spy.mock.calls.map((c) => c[0]?.queryKey);
    expect(keys).toContainEqual(['source', SOURCE_ID]);
    expect(keys).toContainEqual(['sources-list']);
  });
});
