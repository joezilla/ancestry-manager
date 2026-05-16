import type { Conclusion } from './types';

/**
 * Story 12.1 P-MED7 (review) — shared helper used by both
 * `PersonView.evidenceCount` (tab badge) and `OverviewTab.sourcesCount`
 * (archive snapshot). Lives in its own module to avoid the circular
 * import that arose when one file tried to import from the other.
 *
 * Splits each `evidence_ref` (`S-…#EV-…` composite) on `#` and collects
 * the source id prefix. Empty/malformed refs are skipped.
 */
export function distinctSourceIds(
  conclusions: Pick<Conclusion, 'evidence_refs'>[] | undefined,
): Set<string> {
  const out = new Set<string>();
  for (const c of conclusions ?? []) {
    for (const ref of c.evidence_refs ?? []) {
      const sid = ref.split('#')[0];
      if (sid) out.add(sid);
    }
  }
  return out;
}
