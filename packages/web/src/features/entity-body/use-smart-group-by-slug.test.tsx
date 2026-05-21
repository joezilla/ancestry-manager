import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSmartGroupBySlug } from './use-smart-group-by-slug';
import { useUpdateSmartGroup } from '../smart-groups/use-smart-group-mutations';

/**
 * Story 8.5 Task 8.4 — invalidation symmetry test.
 *
 * Validates AC #4: when `useUpdateSmartGroup` succeeds, the
 * `['smart-group-embed', slug]` cache is invalidated and refetched.
 */

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX85EMBED00000000000000000',
    },
  });
}

const SG_ID = 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X';

describe('useSmartGroupBySlug — invalidation (Story 8.5 AC #4)', () => {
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

  it('AC #4: useUpdateSmartGroup success invalidates [smart-group-embed] cache and refetches', async () => {
    // Track slug-lookup fetches to assert they re-fire after a mutation.
    let slugLookupCount = 0;
    fetchSpy.mockImplementation((url: string, init?: RequestInit) => {
      if (url.startsWith('/api/smart_groups?slug=')) {
        slugLookupCount += 1;
        return Promise.resolve(jsonResponse({ rows: [], match_count: 0 }));
      }
      if (init?.method === 'PATCH' && url === `/api/smart_groups/${SG_ID}`) {
        return Promise.resolve(
          jsonResponse({
            smart_group_id: SG_ID,
            name: 'Renamed',
            query: { text: 'foo' },
            fields_changed: ['name'],
            commit_sha: 'a'.repeat(40),
            replayed: false,
          }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );

    // Mount both hooks together so they share the same QueryClient.
    const { result } = renderHook(
      () => ({
        embed: useSmartGroupBySlug('living-reppots'),
        update: useUpdateSmartGroup(SG_ID),
      }),
      { wrapper },
    );

    // Wait for the initial slug lookup to fire AND its result to land in the
    // hook's data state.
    await waitFor(() => expect(slugLookupCount).toBe(1));
    await waitFor(() =>
      expect(result.current.embed.data?.kind).toBe('not_found'),
    );

    // Fire the mutation — onSuccess invalidates ['smart-group-embed'].
    await act(async () => {
      await result.current.update.mutateAsync({ name: 'Renamed' });
    });

    // After invalidation, the embed query refetches.
    await waitFor(() => expect(slugLookupCount).toBe(2));
  });
});
