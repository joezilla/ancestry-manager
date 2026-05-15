import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSmartGroupDetail } from './use-smart-group-detail';

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73TESTREQUEST00000000AA',
    },
  });
}

describe('useSmartGroupDetail', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is disabled when id is undefined', () => {
    renderHook(() => useSmartGroupDetail(undefined), { wrapper });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns the detail when id is given', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        id: 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
        name: 'Cologne Reppots',
        query: { text: 'Reppot' },
        created: '2026-05-15T00:00:00.000Z',
        updated: '2026-05-15T00:00:00.000Z',
      }),
    );
    const { result } = renderHook(
      () => useSmartGroupDetail('SG-01HX5K3J9P0E2VKQ8M2NWNZA0X'),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.name).toBe('Cologne Reppots');
  });
});
