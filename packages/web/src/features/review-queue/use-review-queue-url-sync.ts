import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';
import {
  parsePageFromSearchParams,
  serializeFilterToSearchParams,
  useReviewQueueFilterStore,
  type ReviewQueueFilter,
} from './use-review-queue-filter-store';

/**
 * Story 7.3 — bidirectional sync between the review-queue filter store
 * and URLSearchParams. Also synchronizes the caller's `page` state with
 * `?page=N` and resets page to 1 on user-initiated filter changes.
 *
 * Direction 1 (URL → store): on every URL change. After the initial
 * hydration we keep listening so the browser Back/Forward buttons
 * actually rewind the filter state (Story 7.3 review patch P7).
 *
 * Direction 2 (store → URL): on every store/page change. Replaces history
 * (not pushes) so filter tweaks don't pollute the back-button stack.
 *
 * Direction 3 (reset page on user-initiated filter changes): when filter
 * differs from the post-hydration baseline, reset page to 1 (P1). Only
 * runs after hydration so a `?status=approved&page=3` URL doesn't clobber
 * its own page on mount.
 *
 * To avoid hydrate↔serialize loops we remember the last URL string we
 * wrote and skip Direction 1 when the incoming URL matches.
 */
export function useReviewQueueUrlSync(
  page: number,
  setPage: (n: number) => void,
): void {
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = useReviewQueueFilterStore((s) => s.filter);
  const hydrateFromSearchParams = useReviewQueueFilterStore((s) => s.hydrateFromSearchParams);

  const lastUrlWroteRef = useRef<string | null>(null);
  // Story 7.3 review patch P14: track whether we've completed the first
  // hydration. Set AFTER `hydrateFromSearchParams` returns so a throw
  // during hydrate doesn't leave us in a half-initialized state.
  const hydratedRef = useRef(false);
  // Story 7.3 review patch P1: snapshot of the filter reference AS OF
  // the most recent hydration. The reset-page effect skips when the
  // current filter is still this reference (i.e., the change came from
  // hydration, not from a user setter).
  const lastFilterAfterHydrationRef = useRef<ReviewQueueFilter | null>(null);

  // Direction 1: hydrate from URL on every change unless the URL is our
  // own echo. This is what makes the browser Back button restore the
  // previous filter state.
  //
  // React Router returns a new `searchParams` object every render even
  // when the URL is unchanged, so we MUST compare the serialized string
  // and remember the last value we've already synced — otherwise the
  // effect loops indefinitely (hydrate → store set → re-render → effect
  // re-runs with a new but value-equal `searchParams`).
  useEffect(() => {
    const incoming = searchParams.toString();
    if (incoming === lastUrlWroteRef.current) {
      return;
    }
    hydrateFromSearchParams(searchParams);
    setPage(parsePageFromSearchParams(searchParams));
    hydratedRef.current = true;
    // Capture the post-hydrate filter reference so Direction 3 can
    // distinguish hydration-induced filter changes from user-initiated
    // ones.
    lastFilterAfterHydrationRef.current = useReviewQueueFilterStore.getState().filter;
    // Mark this URL as already synced so the next render's same-string
    // searchParams short-circuits.
    lastUrlWroteRef.current = incoming;
  }, [searchParams, hydrateFromSearchParams, setPage]);

  // Direction 3: reset page to 1 when the filter changes AFTER hydration
  // (user clicked a chip / typed an input). Skipped on hydration-induced
  // changes because hydration replaces the filter object even when the
  // values are equivalent.
  useEffect(() => {
    if (!hydratedRef.current) return;
    if (lastFilterAfterHydrationRef.current === filter) return;
    lastFilterAfterHydrationRef.current = filter;
    if (page !== 1) setPage(1);
    // We intentionally exclude `setPage` and `page` from deps to avoid
    // re-running when page itself changes — only filter changes should
    // trigger this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  // Direction 2: store + page → URL. Don't fire until Direction 1 has
  // completed the initial hydration (otherwise we'd echo the default
  // filter over any URL-supplied state).
  useEffect(() => {
    if (!hydratedRef.current) return;
    const next = serializeFilterToSearchParams(filter, page);
    const serialized = next.toString();
    if (serialized === searchParams.toString()) {
      return;
    }
    lastUrlWroteRef.current = serialized;
    setSearchParams(next, { replace: true });
    // We don't depend on `searchParams` here: only store/page changes
    // should trigger Direction 2.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, page]);
}
