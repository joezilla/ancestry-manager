import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useAsymmetricCheck } from './use-asymmetric-check';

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

describe('useAsymmetricCheck', () => {
  it('returns "symmetric" when the reciprocal relation exists', async () => {
    (getPersonById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        frontmatter: {
          id: 'P-OTHER',
          relations: [
            { kind: 'child', other_id: 'P-FOCAL', surety: 'medium' },
          ],
        },
      },
      requestId: 'r',
    });
    const qc = freshClient();
    const { result } = renderHook(
      () => useAsymmetricCheck('P-FOCAL', 'P-OTHER', 'parent'),
      { wrapper: wrap(qc) },
    );
    await waitFor(() => expect(result.current).toBe('symmetric'));
  });

  it('returns "asymmetric" when the reciprocal is missing', async () => {
    (getPersonById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        frontmatter: {
          id: 'P-OTHER',
          relations: [
            // Reciprocal would be {kind: 'child', other_id: 'P-FOCAL'};
            // here we have an unrelated `sibling` relation instead.
            { kind: 'sibling', other_id: 'P-OTHER2', surety: 'medium' },
          ],
        },
      },
      requestId: 'r',
    });
    const qc = freshClient();
    const { result } = renderHook(
      () => useAsymmetricCheck('P-FOCAL', 'P-OTHER', 'parent'),
      { wrapper: wrap(qc) },
    );
    await waitFor(() => expect(result.current).toBe('asymmetric'));
  });

  it('returns "loading" while the OTHER person is in flight', () => {
    (getPersonById as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise(() => {}),
    );
    const qc = freshClient();
    const { result } = renderHook(
      () => useAsymmetricCheck('P-FOCAL', 'P-OTHER', 'parent'),
      { wrapper: wrap(qc) },
    );
    expect(result.current).toBe('loading');
  });

  it('returns "unverifiable" when the OTHER person fails to load', async () => {
    (getPersonById as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('boom'),
    );
    const qc = freshClient();
    const { result } = renderHook(
      () => useAsymmetricCheck('P-FOCAL', 'P-OTHER', 'parent'),
      { wrapper: wrap(qc) },
    );
    await waitFor(() => expect(result.current).toBe('unverifiable'));
  });
});
