import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { usePersonLifespan } from './use-person-lifespan';

vi.mock('../../api/entities', () => ({ getPersonById: vi.fn() }));

import { getPersonById } from '../../api/entities';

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
  (getPersonById as unknown as ReturnType<typeof vi.fn>).mockReset();
});

describe('usePersonLifespan', () => {
  it('returns a formatted lifespan when conclusions resolve', async () => {
    (getPersonById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        frontmatter: {
          id: 'P-A',
          conclusions: [
            { id: 'b', fact: 'birth', value: { precision: 'exact', value: '1872', surety: 'medium' }, surety: 'medium' },
            { id: 'd', fact: 'death', value: { precision: 'exact', value: '1951', surety: 'medium' }, surety: 'medium' },
          ],
        },
      },
      requestId: 'r',
    });
    const qc = freshClient();
    const { result } = renderHook(() => usePersonLifespan('P-A'), { wrapper: wrap(qc) });
    await waitFor(() => expect(result.current).toBe('(1872–1951)'));
  });

  it('returns null while loading', () => {
    (getPersonById as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise(() => {}),
    );
    const qc = freshClient();
    const { result } = renderHook(() => usePersonLifespan('P-A'), { wrapper: wrap(qc) });
    expect(result.current).toBeNull();
  });
});
