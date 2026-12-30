import type { InvalidateQueryFilters, QueryClient } from '@tanstack/react-query';
import type { ChangedEvent } from '../api/sse';
import { invalidatePersonQueries } from '../features/person/person-query-keys';
import { invalidateSourceQueries } from '../features/source/source-query-keys';
import { invalidateArtifactQueries } from '../features/artifact/artifact-query-keys';
import { invalidatePlaceQueries } from '../features/place/place-query-keys';

/**
 * Story 21.3 — what to refresh when the server reports a committed write.
 *
 * Invalidation only refetches ACTIVE queries (on screen), so broad prefixes
 * are cheap; anything not on screen is just marked stale. Reuses each
 * feature's own invalidation helper so the keys stay defined in one place.
 */
/** The only client method the live-invalidation rules may use (see `collectInvalidations`). */
export type InvalidatingClient = Pick<QueryClient, 'invalidateQueries'>;

export function invalidateForChange(qc: InvalidatingClient, event: ChangedEvent): void {
  const inv = (queryKey: readonly unknown[]) => void qc.invalidateQueries({ queryKey });
  let any = false;

  for (const e of event.entities) {
    any = true;
    inv(['entity', e.id]);
    // Epic 23: scores and statistics depend on people, sources, media and to-dos.
    if (['person', 'source', 'attachment', 'place', 'todo'].includes(e.type)) inv(['quality']);
    switch (e.type) {
      case 'person':
        invalidatePersonQueries(qc, e.id);
        inv(['tree', 'neighborhood']);
        inv(['tree', 'home-person']);
        break;
      case 'source':
        invalidateSourceQueries(qc, e.id);
        inv(['collections']); // a document date or title shows in collections
        inv(['source-people', e.id]);
        inv(['person-documents']);
        inv(['source', 'detail', e.id]);
        inv(['person-gallery']); // "From sources" sections (Story 21.6)
        break;
      case 'artifact':
        invalidateArtifactQueries(qc, e.id);
        break;
      case 'place':
        invalidatePlaceQueries(qc, e.id);
        break;
      case 'attachment':
        inv(['attachment', e.id]);
        inv(['attachment-text', e.id]);
        inv(['person-gallery']); // any gallery may show it (Story 21.6)
        break;
      case 'saved_view':
        inv(['tree', 'saved-views']);
        break;
      case 'todo':
        inv(['todos']);
        break;
      case 'album':
        inv(['albums']);
        break;
      case 'collection':
        inv(['collections']);
        inv(['source-people']);
        break;
      case 'photo':
        inv(['photos']);
        inv(['albums']);
        inv(['person-gallery']);
        break;
      case 'smart_group':
        inv(['smart-groups']);
        inv(['smart-group-embed']);
        break;
      default:
        break;
    }
  }

  if (any) {
    // Evidence on one record changes another's backlinks; titles change
    // search results and lists.
    for (const k of ['person-backlinks', 'source-backlinks', 'artifact-backlinks', 'place-backlinks']) inv([k]);
    for (const k of ['people-list', 'sources-list', 'artifacts-list', 'places-list']) inv([k]);
    inv(['search']);
    inv(['recent-edits']);
    inv(['categories']);
  }

  if (event.staged.length > 0) {
    inv(['review-queue']);
    inv(['review-queue-spotcheck']);
    inv(['batch-header-list']);
    inv(['batch-header-counts']);
    for (const s of event.staged) {
      inv(['staged-write', s.request_id]);
      if (s.target_entity) {
        inv(['staged-writes', 'by-target', s.target_entity]);
        inv(['staged-writes', s.target_entity]);
      }
    }
  }
}

/**
 * Story 25.4 — a canonical identity for an invalidation filter, so filters
 * that mean the same thing dedupe however they were written. Null for
 * filters holding a function (e.g. `predicate`): those are never merged.
 */
export function filterKey(f: InvalidateQueryFilters): string | null {
  if (Object.values(f).some((v) => typeof v === 'function')) return null;
  return JSON.stringify([f.queryKey ?? null, f.exact ?? false, f.type ?? 'all', f.refetchType ?? 'active', f.stale ?? null]);
}

/** Deduplicate filters by `filterKey` (function-holding filters are all kept). */
export function mergeFilters(...lists: ReadonlyArray<readonly InvalidateQueryFilters[]>): InvalidateQueryFilters[] {
  const seen = new Map<string, InvalidateQueryFilters>();
  const unmergeable: InvalidateQueryFilters[] = [];
  for (const list of lists) {
    for (const f of list) {
      const key = filterKey(f);
      if (key === null) unmergeable.push(f);
      else if (!seen.has(key)) seen.set(key, f);
    }
  }
  return [...seen.values(), ...unmergeable];
}

/**
 * Story 25.4 — the invalidations `invalidateForChange` would make for these
 * events, deduplicated: each filter appears once however many events ask
 * for it. Collected (synchronously) through a stand-in client typed as the
 * rules' `InvalidatingClient`, so a rule that needs another client method
 * fails to compile rather than at runtime. A malformed event is skipped; it
 * never costs the rest of the batch.
 */
export function collectInvalidations(events: readonly ChangedEvent[]): InvalidateQueryFilters[] {
  const collected: InvalidateQueryFilters[] = [];
  const collector: InvalidatingClient = {
    invalidateQueries: ((filters?: InvalidateQueryFilters) => {
      if (filters) collected.push(filters);
      return Promise.resolve();
    }) as InvalidatingClient['invalidateQueries'],
  };
  for (const e of events) {
    try {
      invalidateForChange(collector, e);
    } catch {
      // A malformed or unexpected event: skip it, keep the batch.
    }
  }
  return mergeFilters(collected);
}
