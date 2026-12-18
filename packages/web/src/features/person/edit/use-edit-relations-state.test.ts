import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import {
  useEditRelationsState,
  summarizeRelationChanges,
  type PageState,
  diffRelationValues,
} from './use-edit-relations-state';
import type { PersonFrontmatter } from '../types';

const FOCAL = 'P-FFFFFFFFFFFFFFFFFFFFFFFFFF';
const OTHER1 = 'P-01111111111111111111111111';
const OTHER2 = 'P-02222222222222222222222222';

function buildPerson(): PersonFrontmatter {
  return {
    id: FOCAL,
    type: 'person',
    schema_version: 1,
    display_name: 'Otto Reppot',
    visibility: 'private',
    created: '2026-04-01T12:00:00Z',
    updated: '2026-04-01T12:00:00Z',
    conclusions: [],
    relations: [
      { kind: 'parent', other_id: OTHER1, surety: 'high' },
      { kind: 'spouse', other_id: OTHER2, surety: 'medium', qualifiers: { start_time: '1972' } },
    ],
  };
}

function newQc() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe('useEditRelationsState (Story 12.6)', () => {
  beforeEach(() => {
    // Default fetch stub — Implementation (not value) so each call gets a
    // fresh Response. mockResolvedValue returns the SAME Response object
    // every time, and Response bodies are single-use streams.
    globalThis.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ request_id: '01HXSTUB000000000000000000', status: 'staged' }),
          {
            status: 202,
            headers: {
              'content-type': 'application/json',
              'x-request-id': '01HXSTUB000000000000000000',
            },
          },
        ),
      ),
    ) as unknown as typeof fetch;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hydrates pageState from the Person frontmatter (in useEffect, not render)', async () => {
    const qc = newQc();
    const person = buildPerson();
    const { result } = renderHook(() =>
      useEditRelationsState({ personId: FOCAL, person, queryClient: qc }),
    );
    await waitFor(() => {
      expect(result.current.pageState).not.toBeNull();
    });
    expect(result.current.pageState?.cards).toHaveLength(2);
    expect(result.current.dirty).toBe(false);
    expect(result.current.changeCount).toBe(0);
  });

  it('addDraft appends a new draft card', async () => {
    const qc = newQc();
    const { result } = renderHook(() =>
      useEditRelationsState({ personId: FOCAL, person: buildPerson(), queryClient: qc }),
    );
    await waitFor(() => expect(result.current.pageState).not.toBeNull());
    act(() => result.current.addDraft('child'));
    expect(result.current.pageState?.cards).toHaveLength(3);
    const draft = result.current.pageState!.cards[2]!;
    expect(draft.kind).toBe('draft');
    if (draft.kind === 'draft') expect(draft.current.kind).toBe('child');
    expect(result.current.dirty).toBe(true);
  });

  it('updateCard changes an existing relation surety and marks dirty', async () => {
    const qc = newQc();
    const { result } = renderHook(() =>
      useEditRelationsState({ personId: FOCAL, person: buildPerson(), queryClient: qc }),
    );
    await waitFor(() => expect(result.current.pageState).not.toBeNull());
    const first = result.current.pageState!.cards[0]!;
    if (first.kind === 'existing') {
      act(() =>
        result.current.updateCard(0, {
          ...first,
          current: { ...first.current, surety: 'low' },
        }),
      );
    }
    expect(result.current.dirty).toBe(true);
    expect(result.current.changeCount).toBe(1);
  });

  it('deleteCard removes a card and counts as a change', async () => {
    const qc = newQc();
    const { result } = renderHook(() =>
      useEditRelationsState({ personId: FOCAL, person: buildPerson(), queryClient: qc }),
    );
    await waitFor(() => expect(result.current.pageState).not.toBeNull());
    act(() => result.current.deleteCard(0));
    expect(result.current.pageState?.cards).toHaveLength(1);
    expect(result.current.changeCount).toBe(1);
  });

  it('discard resets pageState to loadedSnapshot', async () => {
    const qc = newQc();
    const { result } = renderHook(() =>
      useEditRelationsState({ personId: FOCAL, person: buildPerson(), queryClient: qc }),
    );
    await waitFor(() => expect(result.current.pageState).not.toBeNull());
    act(() => result.current.addDraft('sibling'));
    expect(result.current.dirty).toBe(true);
    act(() => result.current.discard());
    expect(result.current.dirty).toBe(false);
    expect(result.current.pageState?.cards).toHaveLength(2);
  });

  it('save fires one updatePersonRelations per dirty op + clears dirty', async () => {
    const qc = newQc();
    const { result } = renderHook(() =>
      useEditRelationsState({ personId: FOCAL, person: buildPerson(), queryClient: qc }),
    );
    await waitFor(() => expect(result.current.pageState).not.toBeNull());

    // Add a draft + delete an existing relation.
    act(() => result.current.addDraft('child'));
    act(() => {
      const lastCard = result.current.pageState!.cards[2]!;
      if (lastCard.kind === 'draft') {
        result.current.updateCard(2, {
          ...lastCard,
          current: { ...lastCard.current, other_id: OTHER1 },
        });
      }
    });
    act(() => result.current.deleteCard(0));
    expect(result.current.changeCount).toBeGreaterThan(0);

    const saveResult = await act(async () => result.current.save());
    expect(saveResult.ok).toBe(true);
    // Two ops: add (the new draft) + delete (the removed first relation).
    expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(2);
    // H12 — after save the dirty flag is cleared.
    expect(result.current.dirty).toBe(false);
  });

  // Review patch (LOW-P21 + HIGH-P3): partial-failure → retry behavior.
  // The implementation must track per-op success in a Set keyed by
  // composite ids so a retry fires ONLY the previously-failed op (no
  // duplicate firings of succeeded ops).
  it('save partial-failure → retry fires ONLY the previously-failed op (per-op tracking via ref)', async () => {
    const qc = newQc();
    // Each call gets a unique requestId so we can correlate. First add
    // succeeds; second add fails. On retry, second add succeeds.
    let callCount = 0;
    const calls: Array<{ url: string; body: unknown }> = [];
    globalThis.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      callCount += 1;
      const body = init?.body ? JSON.parse(init.body as string) : null;
      calls.push({ url, body });
      // First call (first add) succeeds. Second call (second add) fails.
      // Third call (retry of second add) succeeds.
      const isSuccess = callCount === 1 || callCount === 3;
      if (isSuccess) {
        return new Response(
          JSON.stringify({ request_id: `01HXOK${callCount}000000000000000000`, status: 'staged' }),
          {
            status: 202,
            headers: {
              'content-type': 'application/json',
              'x-request-id': `01HXOK${callCount}000000000000000000`,
            },
          },
        );
      }
      return new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/validation',
          title: 'validation',
          status: 400,
          detail: 'fake',
        }),
        {
          status: 400,
          headers: {
            'content-type': 'application/problem+json',
            'x-request-id': '01HXFAIL0000000000000000000',
          },
        },
      );
    }) as unknown as typeof fetch;
    const { result } = renderHook(() =>
      useEditRelationsState({ personId: FOCAL, person: buildPerson(), queryClient: qc }),
    );
    await waitFor(() => expect(result.current.pageState).not.toBeNull());

    act(() => result.current.addDraft('child'));
    act(() => {
      const c = result.current.pageState!.cards[2]!;
      if (c.kind === 'draft') {
        result.current.updateCard(2, {
          ...c,
          current: { ...c.current, other_id: OTHER1 },
        });
      }
    });
    act(() => result.current.addDraft('sibling'));
    act(() => {
      const c = result.current.pageState!.cards[3]!;
      if (c.kind === 'draft') {
        result.current.updateCard(3, {
          ...c,
          current: { ...c.current, other_id: OTHER2 },
        });
      }
    });

    // First save: 2 ops fire; one succeeds, one fails.
    const r1 = await act(async () => result.current.save());
    expect(r1.ok).toBe(false);
    expect(callCount).toBe(2);
    expect(result.current.saveStatus).toBe('error');
    expect(result.current.dirty).toBe(true);

    // Retry: the succeeded draft (call 1) must NOT re-fire. Only the
    // failed draft (call 2) should retry → callCount goes to 3, not 4.
    const r2 = await act(async () => result.current.save());
    expect(r2.ok).toBe(true);
    expect(callCount).toBe(3); // critical: succeeded draft skipped on retry
    expect(result.current.dirty).toBe(false);
  });

  it('save with no changes returns ok=true and does not call fetch', async () => {
    const qc = newQc();
    const { result } = renderHook(() =>
      useEditRelationsState({ personId: FOCAL, person: buildPerson(), queryClient: qc }),
    );
    await waitFor(() => expect(result.current.pageState).not.toBeNull());
    const saveResult = await act(async () => result.current.save());
    expect(saveResult.ok).toBe(true);
    expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
  });
});

describe('summarizeRelationChanges (Story 12.6 AC13)', () => {
  it('emits add lines for drafts', () => {
    const original: PageState = { cards: [] };
    const current: PageState = {
      cards: [
        {
          kind: 'draft',
          draftId: 'd1',
          current: {
            kind: 'spouse',
            other_id: OTHER1,
            surety: 'medium',
            qualifiers: {},
            reasoning: '',
            evidence_refs: [],
            autoMirror: true,
          },
        },
      ],
    };
    const summary = summarizeRelationChanges(current, original);
    expect(summary).toContain('add: kind=spouse');
    expect(summary).toContain('auto_mirror=true');
  });
});

describe('diffRelationValues — Story 18.1 pedigree', () => {
  const base = {
    kind: 'parent' as const,
    other_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA01',
    surety: 'high' as const,
    qualifiers: {},
    reasoning: '',
    pedigree: 'birth' as const,
    evidence_refs: [],
    autoMirror: true,
  };
  it('patches pedigree when it changes on a parent/child relation', () => {
    expect(diffRelationValues(base, { ...base, pedigree: 'candidate' })).toEqual({ pedigree: 'candidate' });
  });
  it('ignores pedigree on other kinds', () => {
    expect(diffRelationValues({ ...base, kind: 'spouse' }, { ...base, kind: 'spouse', pedigree: 'adoptive' })).toBeNull();
  });
  it('no change, no patch', () => {
    expect(diffRelationValues(base, { ...base })).toBeNull();
  });
});
