import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAttachmentDetail } from './use-attachment-detail';

/**
 * Story 14.1 Task 3 — `useAttachmentDetail` hook tests.
 *
 * Minimal coverage: happy-path fetch returns the Attachment entity, and the
 * `enabled` gate suppresses the fetch for empty/undefined IDs.
 */

const AT_ID = 'AT-01HXATTACH0000000000000ABCD';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX141ATT0000000000000000000',
    },
  });
}

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

describe('useAttachmentDetail (Story 14.1)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('fetches the Attachment entity by AT-ULID and returns the frontmatter', async () => {
    fetchSpy.mockImplementation((url: string) => {
      expect(url).toContain(`/api/get_entity?id=${encodeURIComponent(AT_ID)}`);
      return Promise.resolve(
        jsonResponse({
          frontmatter: {
            id: AT_ID,
            type: 'attachment',
            schema_version: 1,
            visibility: 'private',
            created: '2026-05-21T00:00:00.000Z',
            updated: '2026-05-21T00:00:00.000Z',
            created_by_kind: 'human',
            created_by_agent: null,
            kind: 'doc',
            mime: 'application/pdf',
            local_path: 'attachments/doc/test.pdf',
            sha256: 'a'.repeat(64),
            size_bytes: 1024,
            original_filename: 'test.pdf',
          },
          body: '',
        }),
      );
    });

    const { result } = renderHook(() => useAttachmentDetail(AT_ID), { wrapper: makeWrapper() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.data.frontmatter.kind).toBe('doc');
    expect(result.current.data?.data.frontmatter.local_path).toBe('attachments/doc/test.pdf');
  });

  it('skips fetch when id is undefined (enabled gate)', () => {
    const { result } = renderHook(() => useAttachmentDetail(undefined), { wrapper: makeWrapper() });
    expect(result.current.fetchStatus).toBe('idle');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('skips fetch when id is empty string (enabled gate)', () => {
    const { result } = renderHook(() => useAttachmentDetail(''), { wrapper: makeWrapper() });
    expect(result.current.fetchStatus).toBe('idle');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
