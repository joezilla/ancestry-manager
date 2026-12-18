import { useQueries } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { getPersonById } from '../../api/entities';
import type { PersonResponse } from './types';
import type { ApiResult } from '../../api';

/**
 * Story 12.1 — Lineage relationship-kicker hook.
 *
 * Reads a "you" anchor person from localStorage at key
 * `ancestry-manager:lineage-anchor` (a stable ULID, e.g. `P-01H...`).
 * When set, walks `Person.relations[]` BFS-style from the anchor looking
 * for a path to the focal person. When a path is found, composes a
 * deterministic label (parent / grandparent / great-grandparent etc.,
 * gendered by the focal's `sex` field when set).
 *
 * Implementation:
 *   - On each render, run a synchronous BFS over the relations data
 *     that's currently in the TanStack Query cache for `['person', id]`.
 *   - Whenever the BFS encounters a node whose `Person` row isn't yet in
 *     the cache, it adds that id to a "frontier" set that `useQueries`
 *     fetches in parallel. On their resolution the hook re-renders and
 *     the BFS extends one more layer.
 *
 * Bounds:
 *   - depth ≤ 8 hops, ≤ 200 nodes visited (defensive caps).
 *
 * Return shape:
 *   - `{ label: 'Your great-grandmother', isLoading: false }` once resolved
 *   - `{ label: null, isLoading: true }` while still expanding
 *   - `{ label: null, isLoading: false }` when no anchor is configured,
 *     focal id missing, or no path exists within bounds.
 */

const LINEAGE_ANCHOR_KEY = 'ancestry-manager:lineage-anchor';
// Story 12.1 P13 (review): bumped from 8 to 12 to cover deeply-researched
// genealogy stacks (great-great-…-great-grandparent at 6th-great is 8 hops;
// further is realistic for documented colonial-era lines).
const MAX_DEPTH = 12;
const MAX_NODES = 200;
// Story 12.1 P11 (review): whitelist BFS edges to parent/child only.
// Mixed-kind paths (e.g. anchor → spouse → spouse → child) collapsed
// to "Your relative" with no signal that the relationship was
// genealogically meaningless. Restricting traversal to the parent/child
// subgraph means the kicker either resolves a real ancestor/descendant
// relationship OR returns null — never a misleading "Your relative".
const TRAVERSABLE_KINDS = new Set<string>(['parent', 'child']);

export interface LineageHop {
  /** Kind from the previous node's perspective. */
  kind: string;
  personId: string;
}

interface UseLineagePathResult {
  label: string | null;
  isLoading: boolean;
}

/** The "you" anchor person, if one is configured in this browser. Also used by the tree explorer (Epic 18). */
export function readLineageAnchor(): string | null {
  return readAnchor();
}

function readAnchor(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const v = window.localStorage.getItem(LINEAGE_ANCHOR_KEY);
    if (typeof v !== 'string' || v.length === 0) return null;
    return v;
  } catch {
    return null;
  }
}

/**
 * Compose the kicker label from a path of hops (from anchor TO focal) and
 * the focal person's `sex`. See unit tests for the full label table.
 *
 * Hop semantics: each hop's `kind` is the relation kind on the PREVIOUS
 * node pointing AT this hop's person — e.g. `{kind: 'parent', personId: P-1}`
 * means "the previous node has a relation `kind: 'parent'` whose `other_id`
 * is `P-1`", i.e. `P-1` is the previous node's parent (focal is older).
 */
export function composeLineageLabel(
  hops: LineageHop[],
  focalSex: string | undefined,
): string {
  if (hops.length === 0) return 'You';
  const female = focalSex === 'female';
  const male = focalSex === 'male';

  if (hops.length === 1) {
    const k = hops[0]!.kind;
    if (k === 'parent') return female ? 'Your mother' : male ? 'Your father' : 'Your parent';
    if (k === 'child') return female ? 'Your daughter' : male ? 'Your son' : 'Your child';
    if (k === 'spouse') return 'Your spouse';
    if (k === 'partner') return 'Your partner';
    if (k === 'sibling') {
      return female ? 'Your sister' : male ? 'Your brother' : 'Your sibling';
    }
    if (k === 'guardian') return 'Your guardian';
    if (k === 'ward') return 'Your ward';
    if (k === 'godparent') return 'Your godparent';
    if (k === 'godchild') return 'Your godchild';
    return 'Your relative';
  }

  const allParent = hops.every((h) => h.kind === 'parent');
  const allChild = hops.every((h) => h.kind === 'child');

  if (allParent) {
    const generations = hops.length;
    const noun = female ? 'grandmother' : male ? 'grandfather' : 'grandparent';
    if (generations === 2) return `Your ${noun}`;
    return `Your ${'great-'.repeat(generations - 2)}${noun}`;
  }
  if (allChild) {
    const generations = hops.length;
    const noun = female ? 'granddaughter' : male ? 'grandson' : 'grandchild';
    if (generations === 2) return `Your ${noun}`;
    return `Your ${'great-'.repeat(generations - 2)}${noun}`;
  }
  return 'Your relative';
}

/**
 * Synchronous BFS over a `personId → relations[]` map. Returns the path
 * from anchor TO focal (excluding the anchor itself), or null if no path
 * found within MAX_DEPTH hops / MAX_NODES nodes. Also returns the set of
 * ids the BFS reached but couldn't expand (because the cache didn't have
 * their relations yet) — the caller passes these to `useQueries` to fetch.
 */
export function bfsLineage(
  anchorId: string,
  focalId: string,
  relationsByPerson: Map<string, Array<{ kind: string; other_id: string }>>,
): { path: LineageHop[] | null; pendingIds: Set<string> } {
  if (anchorId === focalId) return { path: [], pendingIds: new Set() };

  const visited = new Set<string>([anchorId]);
  const pendingIds = new Set<string>();
  // Queue items: [currentNodeId, pathSoFar]
  const queue: Array<[string, LineageHop[]]> = [[anchorId, []]];

  while (queue.length > 0) {
    if (visited.size > MAX_NODES) break;
    const [nodeId, path] = queue.shift()!;
    if (path.length >= MAX_DEPTH) continue;
    const relations = relationsByPerson.get(nodeId);
    if (!relations) {
      // Node's relations aren't cached yet — defer.
      pendingIds.add(nodeId);
      continue;
    }
    for (const rel of relations) {
      if (visited.has(rel.other_id)) continue;
      // Story 12.1 P11 (review): only traverse parent/child edges so
      // the resulting label is always either a true ancestor/descendant
      // chain or null. Spouse/sibling/etc. are not genealogically
      // chainable for kicker purposes.
      if (!TRAVERSABLE_KINDS.has(rel.kind)) continue;
      // Story 12.1 P-Edge-MED9 (review): also enforce MAX_NODES inside
      // the inner relation loop so a high fan-out node can't push us
      // hundreds of nodes over the cap before the outer loop notices.
      if (visited.size >= MAX_NODES) break;
      visited.add(rel.other_id);
      const newPath: LineageHop[] = [...path, { kind: rel.kind, personId: rel.other_id }];
      if (rel.other_id === focalId) {
        return { path: newPath, pendingIds: new Set() };
      }
      queue.push([rel.other_id, newPath]);
    }
  }
  return { path: null, pendingIds };
}

export function useLineagePath(focalId: string | undefined): UseLineagePathResult {
  const [anchor, setAnchor] = useState<string | null>(() => readAnchor());

  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key === LINEAGE_ANCHOR_KEY) setAnchor(readAnchor());
    }
    // Story 12.1 P-MED1 (review): browser fires `storage` only across
    // tabs/windows. For same-tab anchor changes (when a future Settings
    // UI lands), listen for a custom `'lineage-anchor-changed'` event
    // that the setter must dispatch. Both listeners attached so either
    // side updates the kicker.
    function onCustom() {
      setAnchor(readAnchor());
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener('lineage-anchor-changed', onCustom);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('lineage-anchor-changed', onCustom);
    };
  }, []);

  // First fetch: the anchor person. Subsequent renders' useQueries call
  // expands as the BFS discovers new ids.
  const [discoveredIds, setDiscoveredIds] = useState<string[]>(() =>
    anchor ? [anchor] : [],
  );

  useEffect(() => {
    setDiscoveredIds(anchor ? [anchor] : []);
  }, [anchor]);

  // Always fetch the focal too (we need its `sex` for label gendering).
  const idsToFetch = focalId
    ? Array.from(new Set([...discoveredIds, focalId]))
    : discoveredIds;

  const queries = useQueries({
    queries: idsToFetch.map((id) => ({
      queryKey: ['person', id] as const,
      queryFn: () => getPersonById(id),
      enabled: anchor !== null && focalId !== undefined,
      staleTime: 5 * 60 * 1000,
    })),
  });

  // Build the relations map from whatever's currently resolved.
  const relationsByPerson = new Map<
    string,
    Array<{ kind: string; other_id: string }>
  >();
  for (let i = 0; i < idsToFetch.length; i++) {
    const id = idsToFetch[i]!;
    const q = queries[i] as
      | { data?: ApiResult<PersonResponse> | undefined }
      | undefined;
    if (q?.data) {
      const fm = q.data.data.frontmatter;
      relationsByPerson.set(id, fm.relations ?? []);
    }
  }

  // Run BFS over what's cached.
  let result: { path: LineageHop[] | null; pendingIds: Set<string> } = {
    path: null,
    pendingIds: new Set(),
  };
  if (anchor && focalId) {
    result = bfsLineage(anchor, focalId, relationsByPerson);
  }

  // Story 12.1 P1 (review): Expand the discovery set ONLY with ids the BFS
  // actually deferred (i.e. nodes whose relations weren't yet cached when
  // BFS hit them). Previously this also folded in EVERY reachable
  // `rel.other_id` from the cached relations map, fanning out to ~MAX_NODES
  // queries for any moderately-sized tree. The bounded BFS naturally
  // expands one layer per render: as each pending id resolves, the next
  // BFS pass surfaces any new pending ids one hop deeper. Use a stable
  // dep key (sorted join) so the effect only fires when the pending set
  // actually changes, not on every Set identity change.
  const pendingKey = Array.from(result.pendingIds).sort().join(',');
  useEffect(() => {
    if (result.pendingIds.size === 0) return;
    let changed = false;
    setDiscoveredIds((prev) => {
      const next = new Set(prev);
      for (const id of result.pendingIds) {
        if (!next.has(id) && next.size < MAX_NODES) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? Array.from(next) : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingKey]);

  if (!anchor) return { label: null, isLoading: false };
  if (!focalId) return { label: null, isLoading: false };
  if (anchor === focalId) return { label: 'You', isLoading: false };

  if (result.path) {
    const focalQuery = queries[idsToFetch.indexOf(focalId)] as
      | { data?: ApiResult<PersonResponse> | undefined }
      | undefined;
    const focalSex = focalQuery?.data?.data.frontmatter.sex as string | undefined;
    return { label: composeLineageLabel(result.path, focalSex), isLoading: false };
  }

  // Still expanding? Report loading.
  const anyLoading = queries.some((q) => q.isLoading || q.isFetching);
  if (anyLoading || result.pendingIds.size > 0) {
    return { label: null, isLoading: true };
  }
  // Story 12.1 P13 (review): when BFS exhausted the search space without
  // finding focal AND we've hit MAX_NODES (signal that the graph kept
  // expanding), surface a "Your distant relative" hint so the user
  // knows a relationship exists somewhere — distinct from "no path".
  // We approximate "hit MAX_NODES" by checking discoveredIds size.
  if (discoveredIds.length >= MAX_NODES) {
    return { label: 'Your distant relative', isLoading: false };
  }
  return { label: null, isLoading: false };
}

// Exports for testing
export const __INTERNAL = {
  LINEAGE_ANCHOR_KEY,
};
