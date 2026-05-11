import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEvidenceRefs } from './use-evidence-refs';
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

function sourceWithEvidence(id: string, evidenceIds: string[]) {
  return {
    frontmatter: {
      id,
      type: 'source',
      title: `Source ${id}`,
      evidence: evidenceIds.map((eid) => ({
        id: eid,
        statement: `Statement for ${eid}`,
        surety: 'medium',
        // Schema-required fields (Story 2.5 patch P3).
        created: '2026-05-01T00:00:00.000Z',
        created_by: { kind: 'human' },
      })),
    },
    body: '',
  };
}

describe('useEvidenceRefs', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('deduplicates Source fetches when multiple refs point to the same Source (AC6)', async () => {
    const SRC_A = 'S-01HXSOURCEA000000000000000';
    const SRC_B = 'S-01HXSOURCEB000000000000000';
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes(SRC_A)) {
        return Promise.resolve(
          jsonResponse(
            sourceWithEvidence(SRC_A, ['EV-01HXEVA0000000000000000A', 'EV-01HXEVA0000000000000000B']),
            { 'x-request-id': newRequestId() },
          ),
        );
      }
      if (url.includes(SRC_B)) {
        return Promise.resolve(
          jsonResponse(sourceWithEvidence(SRC_B, ['EV-01HXEVB0000000000000000A']), {
            'x-request-id': newRequestId(),
          }),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    // 3 refs total: 2 to SRC_A, 1 to SRC_B. Expect 2 fetches (one per unique Source).
    const refs = [
      `${SRC_A}#EV-01HXEVA0000000000000000A`,
      `${SRC_A}#EV-01HXEVA0000000000000000B`,
      `${SRC_B}#EV-01HXEVB0000000000000000A`,
    ];
    const { result } = renderHook(() => useEvidenceRefs(refs), { wrapper: makeWrapper() });
    await waitFor(() => expect(result.current.every((r) => !r.isLoading)).toBe(true));

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.current).toHaveLength(3);
    expect(result.current[0].evidence?.id).toBe('EV-01HXEVA0000000000000000A');
    expect(result.current[1].evidence?.id).toBe('EV-01HXEVA0000000000000000B');
    expect(result.current[2].evidence?.id).toBe('EV-01HXEVB0000000000000000A');
  });

  it('returns null evidence + null error when the Source loads but EV-id is missing (AC7)', async () => {
    const SRC = 'S-01HXSOURCEM000000000000000';
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(sourceWithEvidence(SRC, ['EV-01HXEXISTS00000000000000']), {
        'x-request-id': newRequestId(),
      }),
    );

    const refs = [`${SRC}#EV-01HXNONEXIST0000000000000`];
    const { result } = renderHook(() => useEvidenceRefs(refs), { wrapper: makeWrapper() });
    await waitFor(() => expect(result.current[0].isLoading).toBe(false));

    const r = result.current[0];
    expect(r.source).not.toBeNull();
    expect(r.evidence).toBeNull();
    expect(r.error).toBeNull();
  });

  it('surfaces an error when the parent Source fetch fails', async () => {
    const SRC = 'S-01HXSOURCEX000000000000000';
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/not-found',
          title: 'Not found',
          status: 404,
          detail: 'no such source',
          instance: `request:${newRequestId()}`,
        }),
        {
          status: 404,
          headers: {
            'content-type': 'application/problem+json',
            'x-request-id': newRequestId(),
          },
        },
      ),
    );

    const { result } = renderHook(
      () => useEvidenceRefs([`${SRC}#EV-01HXEV00000000000000000Z`]),
      { wrapper: makeWrapper() },
    );
    await waitFor(() => expect(result.current[0].isLoading).toBe(false));

    expect(result.current[0].source).toBeNull();
    expect(result.current[0].error).not.toBeNull();
  });

  it('handles a malformed ref (no "#" or empty halves) — surfaces an error, never crashes', async () => {
    const { result } = renderHook(
      () => useEvidenceRefs(['malformed-no-hash', 'S-only-source-side', '#EV-only-evidence-side']),
      { wrapper: makeWrapper() },
    );
    expect(result.current).toHaveLength(3);
    result.current.forEach((r) => {
      expect(r.source).toBeNull();
      expect(r.evidence).toBeNull();
      expect(r.error).not.toBeNull();
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns an empty array for empty input (no fetches)', async () => {
    const { result } = renderHook(() => useEvidenceRefs([]), { wrapper: makeWrapper() });
    expect(result.current).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
