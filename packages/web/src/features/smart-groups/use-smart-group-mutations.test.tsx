import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useCreateSmartGroup,
  useDeleteSmartGroup,
  useUpdateSmartGroup,
} from './use-smart-group-mutations';

const SG_ID = 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73TESTREQUEST00000000AA',
    },
  });
}

function makeWrapper(): { wrapper: ({ children }: { children: ReactNode }) => JSX.Element; qc: QueryClient } {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { wrapper, qc };
}

describe('use-smart-group-mutations', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('useCreateSmartGroup invalidates the smart-groups query tree on success', async () => {
    const { wrapper, qc } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        smart_group_id: SG_ID,
        name: 'x',
        query: { text: 'y' },
        commit_sha: 'abc',
        replayed: false,
      }),
    );
    const { result } = renderHook(() => useCreateSmartGroup(), { wrapper });
    act(() => {
      result.current.mutate({ name: 'x', query: { text: 'y' } });
    });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['smart-groups'], exact: false }),
    );
  });

  it('useUpdateSmartGroup invalidates BOTH the list tree AND the detail key on success', async () => {
    const { wrapper, qc } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        smart_group_id: SG_ID,
        name: 'new',
        query: { text: 'y' },
        fields_changed: ['name'],
        commit_sha: 'abc',
        replayed: false,
      }),
    );
    const { result } = renderHook(() => useUpdateSmartGroup(SG_ID), { wrapper });
    act(() => {
      result.current.mutate({ name: 'new' });
    });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['smart-groups'], exact: false }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['smart-groups', 'detail', SG_ID] }),
    );
  });

  it('useDeleteSmartGroup invalidates BOTH the list tree AND the detail key on success', async () => {
    const { wrapper, qc } = makeWrapper();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        deleted: true,
        smart_group_id: SG_ID,
        commit_sha: 'abc',
        replayed: false,
      }),
    );
    const { result } = renderHook(() => useDeleteSmartGroup(SG_ID), { wrapper });
    act(() => {
      result.current.mutate();
    });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['smart-groups'], exact: false }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['smart-groups', 'detail', SG_ID] }),
    );
  });
});
