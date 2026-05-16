import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  __INTERNAL,
  composeLineageLabel,
  bfsLineage,
  useLineagePath,
} from './use-lineage-path';

// Mock the entity fetcher so tests don't hit the network.
vi.mock('../../api/entities', () => ({
  getPersonById: vi.fn(),
}));

import { getPersonById } from '../../api/entities';

interface MockPerson {
  id: string;
  sex?: 'male' | 'female' | 'unknown' | 'other';
  relations?: Array<{ kind: string; other_id: string; surety: 'medium' }>;
}

function asApiResult(person: MockPerson): { data: { frontmatter: MockPerson } } {
  return { data: { frontmatter: person } } as { data: { frontmatter: MockPerson } };
}

function setupMocks(rows: MockPerson[]) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  (getPersonById as unknown as ReturnType<typeof vi.fn>).mockImplementation(
    async (id: string) => {
      const p = byId.get(id);
      if (!p) throw new Error(`No mock for ${id}`);
      return asApiResult(p);
    },
  );
}

function wrapper(qc: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

function freshQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
}

// jsdom 25 in this project doesn't expose `Storage` on `window.localStorage`
// out of the box. Shim a minimal in-memory implementation so the hook can
// read / write the anchor key under test.
let storageBag: Record<string, string> = {};
beforeEach(() => {
  storageBag = {};
  const shim: Storage = {
    getItem: (k: string) => (k in storageBag ? storageBag[k]! : null),
    setItem: (k: string, v: string) => {
      storageBag[k] = String(v);
    },
    removeItem: (k: string) => {
      delete storageBag[k];
    },
    clear: () => {
      storageBag = {};
    },
    key: (i: number) => Object.keys(storageBag)[i] ?? null,
    get length() {
      return Object.keys(storageBag).length;
    },
  };
  Object.defineProperty(window, 'localStorage', {
    value: shim,
    configurable: true,
    writable: true,
  });
  (getPersonById as unknown as ReturnType<typeof vi.fn>).mockReset();
});

afterEach(() => {
  storageBag = {};
});

describe('composeLineageLabel', () => {
  it('returns "You" for an empty path', () => {
    expect(composeLineageLabel([], undefined)).toBe('You');
  });

  it('genders the 1-hop parent label by focal sex', () => {
    const hops = [{ kind: 'parent', personId: 'P-X' }];
    expect(composeLineageLabel(hops, 'female')).toBe('Your mother');
    expect(composeLineageLabel(hops, 'male')).toBe('Your father');
    expect(composeLineageLabel(hops, 'unknown')).toBe('Your parent');
    expect(composeLineageLabel(hops, undefined)).toBe('Your parent');
  });

  it('handles 1-hop child / spouse / sibling / partner', () => {
    expect(
      composeLineageLabel([{ kind: 'child', personId: 'P-X' }], 'female'),
    ).toBe('Your daughter');
    expect(
      composeLineageLabel([{ kind: 'spouse', personId: 'P-X' }], undefined),
    ).toBe('Your spouse');
    expect(
      composeLineageLabel([{ kind: 'sibling', personId: 'P-X' }], 'male'),
    ).toBe('Your brother');
    expect(
      composeLineageLabel([{ kind: 'partner', personId: 'P-X' }], undefined),
    ).toBe('Your partner');
  });

  it('handles 2-hop ascending chain (grandparent)', () => {
    const hops = [
      { kind: 'parent', personId: 'P-A' },
      { kind: 'parent', personId: 'P-B' },
    ];
    expect(composeLineageLabel(hops, 'female')).toBe('Your grandmother');
    expect(composeLineageLabel(hops, 'male')).toBe('Your grandfather');
  });

  it('handles 3-hop ascending chain (great-grandparent)', () => {
    const hops = [
      { kind: 'parent', personId: 'A' },
      { kind: 'parent', personId: 'B' },
      { kind: 'parent', personId: 'C' },
    ];
    expect(composeLineageLabel(hops, 'female')).toBe('Your great-grandmother');
  });

  it('handles 4-hop ascending chain (great-great-grandparent)', () => {
    const hops = [
      { kind: 'parent', personId: 'A' },
      { kind: 'parent', personId: 'B' },
      { kind: 'parent', personId: 'C' },
      { kind: 'parent', personId: 'D' },
    ];
    expect(composeLineageLabel(hops, 'male')).toBe('Your great-great-grandfather');
  });

  it('handles descending grandchild chains', () => {
    const hops = [
      { kind: 'child', personId: 'A' },
      { kind: 'child', personId: 'B' },
    ];
    expect(composeLineageLabel(hops, 'female')).toBe('Your granddaughter');
  });

  it('falls back to "Your relative" for mixed paths', () => {
    const hops = [
      { kind: 'parent', personId: 'A' },
      { kind: 'sibling', personId: 'B' },
    ];
    expect(composeLineageLabel(hops, undefined)).toBe('Your relative');
  });
});

describe('bfsLineage', () => {
  it('returns empty path when anchor === focal', () => {
    const r = bfsLineage('P-A', 'P-A', new Map());
    expect(r.path).toEqual([]);
  });

  it('finds a 2-hop path', () => {
    const m = new Map<string, Array<{ kind: string; other_id: string }>>();
    m.set('P-anchor', [{ kind: 'parent', other_id: 'P-mid' }]);
    m.set('P-mid', [{ kind: 'parent', other_id: 'P-focal' }]);
    const r = bfsLineage('P-anchor', 'P-focal', m);
    expect(r.path?.map((h) => h.personId)).toEqual(['P-mid', 'P-focal']);
    expect(r.path?.every((h) => h.kind === 'parent')).toBe(true);
  });

  it('reports pendingIds when cache lacks relations for a reachable node', () => {
    const m = new Map<string, Array<{ kind: string; other_id: string }>>();
    m.set('P-anchor', [{ kind: 'parent', other_id: 'P-mid' }]);
    // P-mid not in map → pending
    const r = bfsLineage('P-anchor', 'P-focal', m);
    expect(r.path).toBeNull();
    expect(r.pendingIds.has('P-mid')).toBe(true);
  });

  // Story 12.1 P11 (review): BFS only traverses parent/child edges. A
  // spouse hop must NOT extend the chain (a `spouse → child` path used
  // to be labeled "Your relative" — now it's null, which is honest).
  it('refuses to traverse non-parent/child edges (spouse/sibling are skipped)', () => {
    const m = new Map<string, Array<{ kind: string; other_id: string }>>();
    m.set('P-anchor', [{ kind: 'spouse', other_id: 'P-spouse' }]);
    m.set('P-spouse', [{ kind: 'child', other_id: 'P-focal' }]);
    const r = bfsLineage('P-anchor', 'P-focal', m);
    expect(r.path).toBeNull();
  });
});

describe('useLineagePath', () => {
  it('returns { label: null, isLoading: false } when no anchor is configured', async () => {
    const qc = freshQueryClient();
    const { result } = renderHook(() => useLineagePath('P-FOCAL'), {
      wrapper: wrapper(qc),
    });
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.label).toBeNull();
  });

  it('returns "You" when anchor === focal', async () => {
    window.localStorage.setItem(__INTERNAL.LINEAGE_ANCHOR_KEY, 'P-ME');
    const qc = freshQueryClient();
    const { result } = renderHook(() => useLineagePath('P-ME'), {
      wrapper: wrapper(qc),
    });
    await waitFor(() => {
      expect(result.current.label).toBe('You');
    });
  });

  it('resolves "Your mother" for a 1-hop parent chain', async () => {
    window.localStorage.setItem(__INTERNAL.LINEAGE_ANCHOR_KEY, 'P-ME');
    setupMocks([
      { id: 'P-ME', sex: 'male', relations: [{ kind: 'parent', other_id: 'P-MOM', surety: 'medium' }] },
      { id: 'P-MOM', sex: 'female', relations: [] },
    ]);
    const qc = freshQueryClient();
    const { result } = renderHook(() => useLineagePath('P-MOM'), {
      wrapper: wrapper(qc),
    });
    await waitFor(() => {
      expect(result.current.label).toBe('Your mother');
    });
  });
});
