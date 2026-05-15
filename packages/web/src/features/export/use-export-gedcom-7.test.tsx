import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useExportGedcom7 } from './use-export-gedcom-7';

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

const REQUEST_ID = '01HX7TESTREQUEST7TESTREQU7';

const SUCCESS_BODY = {
  ok: true as const,
  gedcom_file_path: 'exports/ancestry-manager-2026-05-14T15-00-00-000Z.ged',
  fidelity_report_path: 'reports/gedcom-export-2026-05-14T15-00-00-000Z.md',
  commit_sha: '0123456789abcdef0123456789abcdef01234567',
  entities_emitted: { persons: 1, sources: 0, artifacts: 0, places: 0, events: 0 },
  fidelity_summary: {},
  replayed: false,
};

describe('useExportGedcom7 (Story 7.7)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts to /api/export_gedcom_7 with an empty JSON body', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse(SUCCESS_BODY, { 'x-request-id': REQUEST_ID }));
    const { Wrapper } = makeWrapper();
    const { result } = renderHook(() => useExportGedcom7(), { wrapper: Wrapper });

    await result.current.mutateAsync();

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/export_gedcom_7');
    expect((init as RequestInit).method).toBe('POST');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({});
  });

  it('invalidates the recent-edits cache on success', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse(SUCCESS_BODY, { 'x-request-id': REQUEST_ID }));
    const { qc, Wrapper } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const { result } = renderHook(() => useExportGedcom7(), { wrapper: Wrapper });
    await result.current.mutateAsync();

    await waitFor(() => {
      const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
      expect(keys).toContainEqual(['recent-edits']);
    });
  });

  it('does NOT invalidate the review-queue cache (exports do not stage)', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse(SUCCESS_BODY, { 'x-request-id': REQUEST_ID }));
    const { qc, Wrapper } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const { result } = renderHook(() => useExportGedcom7(), { wrapper: Wrapper });
    await result.current.mutateAsync();

    await waitFor(() => {
      const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
      expect(keys).not.toContainEqual(['review-queue']);
    });
  });

  it('does NOT invalidate recent-edits when the response is a replay (no new commit)', async () => {
    const replayedBody = { ...SUCCESS_BODY, replayed: true };
    fetchSpy.mockResolvedValueOnce(jsonResponse(replayedBody, { 'x-request-id': REQUEST_ID }));
    const { qc, Wrapper } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const { result } = renderHook(() => useExportGedcom7(), { wrapper: Wrapper });
    await result.current.mutateAsync();

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    const keys = invalidateSpy.mock.calls.map((c) => c[0]?.queryKey);
    expect(keys).not.toContainEqual(['recent-edits']);
  });
});
