import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { getSourceById } from '../../api/entities';
import type { ApiResult } from '../../api';
import type { Evidence, SourceResponse } from './types';

/**
 * Resolved Evidence reference: the Source it lives in + the Evidence row.
 *
 * - `source === null` AND `error !== null`: the Source fetch failed.
 * - `source !== null` AND `evidence === null`: the Source loaded but the
 *   `EV-...` portion of the ref isn't present in its evidence array
 *   (Story 2.5 AC7 — broken composite ref, defensive).
 * - `source !== null` AND `evidence !== null`: happy path.
 */
export interface ResolvedEvidenceRef {
  refId: string; // The original composite (S-...#EV-...)
  sourceId: string;
  evidenceId: string;
  source: SourceResponse | null;
  evidence: Evidence | null;
  error: unknown;
  isLoading: boolean;
}

interface ParsedRef {
  refId: string;
  sourceId: string;
  evidenceId: string;
}

function parseRef(refId: string): ParsedRef | null {
  const hash = refId.indexOf('#');
  if (hash === -1) return null;
  const sourceId = refId.slice(0, hash);
  const evidenceId = refId.slice(hash + 1);
  if (sourceId.length === 0 || evidenceId.length === 0) return null;
  return { refId, sourceId, evidenceId };
}

/**
 * Resolve a flat list of `Conclusion.evidence_refs` (composite
 * `S-...#EV-...`) into per-Source fetches + per-ref lookups.
 *
 * - **Deduplication (AC6):** multiple refs pointing to the same Source share
 *   a single `useQuery` cache entry (`queryKey: ['source', sourceId]`).
 *   `useQueries` is used so TanStack stays in charge of the per-Source
 *   request lifecycle.
 * - Returns a stable array of `ResolvedEvidenceRef` keyed positionally by
 *   the input `evidenceRefs`. Callers map over the result rather than
 *   indexing into a Map (simpler render-loop ergonomics).
 *
 * Malformed refs (no `#`, empty halves) surface with both source/evidence
 * null + an error sentinel — the EvidenceClaim component renders a
 * "broken ref" caption.
 */
export function useEvidenceRefs(evidenceRefs: string[]): ResolvedEvidenceRef[] {
  // Story 2.5 review patch P10: memoize parse + unique-source-id derivation
  // so re-renders without a real input change don't churn allocations.
  const parsed = useMemo(
    () =>
      evidenceRefs.map(
        (refId): ParsedRef | { refId: string; broken: true } =>
          parseRef(refId) ?? { refId, broken: true },
      ),
    [evidenceRefs],
  );

  const uniqueSourceIds = useMemo(
    () =>
      Array.from(
        new Set(parsed.filter((p): p is ParsedRef => !('broken' in p)).map((p) => p.sourceId)),
      ),
    [parsed],
  );

  // One TanStack query per unique Source.
  const queries = useQueries({
    queries: uniqueSourceIds.map((sourceId) => ({
      queryKey: ['source', sourceId] as const,
      queryFn: () => getSourceById(sourceId),
    })),
  });

  // Build a lookup keyed by Source ID.
  type QueryState = {
    data: ApiResult<SourceResponse> | undefined;
    error: unknown;
    isLoading: boolean;
  };
  const bySource: Map<string, QueryState> = new Map();
  uniqueSourceIds.forEach((sourceId, i) => {
    const q = queries[i];
    if (q !== undefined) {
      bySource.set(sourceId, {
        data: q.data,
        error: q.error,
        isLoading: q.isLoading,
      });
    }
  });

  return parsed.map((p): ResolvedEvidenceRef => {
    if ('broken' in p) {
      return {
        refId: p.refId,
        sourceId: '',
        evidenceId: '',
        source: null,
        evidence: null,
        error: new Error(`Malformed evidence ref: "${p.refId}" — expected "S-...#EV-...".`),
        isLoading: false,
      };
    }
    const state = bySource.get(p.sourceId);
    const source = state?.data?.data ?? null;
    const evidence =
      source !== null
        ? (source.frontmatter.evidence ?? []).find((e) => e.id === p.evidenceId) ?? null
        : null;
    return {
      refId: p.refId,
      sourceId: p.sourceId,
      evidenceId: p.evidenceId,
      source,
      evidence,
      error: state?.error ?? null,
      isLoading: state?.isLoading ?? false,
    };
  });
}
