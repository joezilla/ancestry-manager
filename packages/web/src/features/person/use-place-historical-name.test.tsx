import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { usePlaceHistoricalName } from './use-place-historical-name';

vi.mock('../../api/entities', () => ({
  getPlaceById: vi.fn(),
}));

import { getPlaceById } from '../../api/entities';

function asApiResult(frontmatter: Record<string, unknown>) {
  return { data: { frontmatter }, requestId: 'req-test' };
}

function freshClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
}

function wrap(qc: QueryClient) {
  return function W({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

beforeEach(() => {
  (getPlaceById as unknown as ReturnType<typeof vi.fn>).mockReset();
});

describe('usePlaceHistoricalName', () => {
  it('returns the historical name when the year falls within a names[] entry bound', async () => {
    (getPlaceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      asApiResult({
        id: 'PL-X',
        type: 'place',
        display_name: 'Skibbereen, Co. Cork, Ireland',
        names: [
          {
            name: 'Skibbereen, Cork, UKGBI',
            from: { precision: 'exact', value: '1801', surety: 'medium' },
            to: { precision: 'exact', value: '1922', surety: 'medium' },
          },
        ],
      }),
    );

    const qc = freshClient();
    const { result } = renderHook(() => usePlaceHistoricalName('PL-X', '1894'), {
      wrapper: wrap(qc),
    });
    await waitFor(() => {
      expect(result.current.name).toBe('Skibbereen, Cork, UKGBI');
    });
    expect(result.current.isHistorical).toBe(true);
    expect(result.current.displayName).toBe('Skibbereen, Co. Cork, Ireland');
  });

  it('falls back to display_name when no names[] entry covers the year', async () => {
    (getPlaceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      asApiResult({
        id: 'PL-Y',
        type: 'place',
        display_name: 'Modern Place',
        names: [
          {
            name: 'Old Name',
            from: { precision: 'exact', value: '1500', surety: 'medium' },
            to: { precision: 'exact', value: '1600', surety: 'medium' },
          },
        ],
      }),
    );

    const qc = freshClient();
    const { result } = renderHook(() => usePlaceHistoricalName('PL-Y', '2024'), {
      wrapper: wrap(qc),
    });
    await waitFor(() => {
      expect(result.current.name).toBe('Modern Place');
    });
    expect(result.current.isHistorical).toBe(false);
  });

  it('returns nulls when placeId is undefined', () => {
    const qc = freshClient();
    const { result } = renderHook(() => usePlaceHistoricalName(undefined, '1894'), {
      wrapper: wrap(qc),
    });
    expect(result.current.name).toBeNull();
    expect(result.current.displayName).toBeNull();
    expect(result.current.isHistorical).toBe(false);
  });
});
