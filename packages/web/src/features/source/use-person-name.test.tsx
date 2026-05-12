import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { usePersonName } from './use-person-name';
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

const PERSON_ID = 'P-01HXPERSN00000000000000AAB';

describe('usePersonName (Story 3.1 P17)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns null on first render, then the display_name after fetch resolves', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          frontmatter: { id: PERSON_ID, type: 'person', display_name: 'Otto Reppot' },
          body: '',
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    const { result } = renderHook(() => usePersonName(PERSON_ID), {
      wrapper: makeWrapper(),
    });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe('Otto Reppot'));
  });

  it('returns null when id is undefined (no fetch fires)', () => {
    const { result } = renderHook(() => usePersonName(undefined), {
      wrapper: makeWrapper(),
    });
    expect(result.current).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns null when the Person has no display_name on the frontmatter', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { frontmatter: { id: PERSON_ID, type: 'person' }, body: '' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const { result } = renderHook(() => usePersonName(PERSON_ID), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    // Once resolved, display_name is missing → null fallback.
    await waitFor(() => expect(result.current).toBeNull());
  });

  it('uses the existing /api/get_entity endpoint (shared cache with usePersonDetail)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { frontmatter: { id: PERSON_ID, type: 'person', display_name: 'X' }, body: '' },
        { 'x-request-id': newRequestId() },
      ),
    );
    renderHook(() => usePersonName(PERSON_ID), { wrapper: makeWrapper() });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe(`/api/get_entity?id=${PERSON_ID}`);
  });
});
