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

// ─────────────────────────────────────────────────────────────────────────────
// Story 12.2 (post-12.1 consolidation): BORN_FACTS / DIED_FACTS /
// MARRIAGE_FACTS + the deterministic pickPreferred + markerTone — all
// promoted to this module so EnrichedIdentityHeader, OverviewTab, and the
// new LifeArcV2 / TimelineV2 / FactCard never fork their own copies.
//
// Story 12.1's P-DATA2 fix established the pattern: GEDCOM-imported data
// uses `fact: 'birth' / 'death'` while the schema doc lists `'born' /
// 'died'`. Both must work. Marriage adds `'married' / 'marriage'` for
// the same reason.
// ─────────────────────────────────────────────────────────────────────────────

export const BORN_FACTS = ['born', 'birth'] as const;
export const DIED_FACTS = ['died', 'death'] as const;
export const MARRIAGE_FACTS = ['married', 'marriage'] as const;

const SURETY_RANK: Record<string, number> = {
  certain: 5,
  high: 4,
  medium: 3,
  low: 2,
  negligible: 1,
};

/**
 * Pick the "best" Conclusion for a given fact: an explicit
 * `preferred:true` always wins. Otherwise sort by `(surety desc, id asc)`
 * so a re-write or merge that re-orders the array can't silently flip
 * which Conclusion the page surfaces.
 */
export function pickPreferred(
  conclusions: Conclusion[] | undefined,
  fact: string,
): Conclusion | undefined {
  if (!conclusions) return undefined;
  const matches = conclusions.filter((c) => c.fact === fact);
  if (matches.length === 0) return undefined;
  const explicit = matches.find((c) => c.preferred === true);
  if (explicit) return explicit;
  const sorted = [...matches].sort((a, b) => {
    const sa = SURETY_RANK[a.surety] ?? 0;
    const sb = SURETY_RANK[b.surety] ?? 0;
    if (sa !== sb) return sb - sa;
    return a.id.localeCompare(b.id);
  });
  return sorted[0];
}

/**
 * Try each candidate fact name in order; return the first
 * `pickPreferred` hit. Used for fact aliases like `['born', 'birth']`.
 */
export function pickPreferredAcrossFacts(
  conclusions: Conclusion[] | undefined,
  candidates: readonly string[],
): Conclusion | undefined {
  if (!conclusions) return undefined;
  for (const fact of candidates) {
    const found = pickPreferred(conclusions, fact);
    if (found) return found;
  }
  return undefined;
}

export type MarkerTone =
  | 'birth'
  | 'death'
  | 'marriage'
  | 'move'
  | 'residence'
  | 'other';

/**
 * Map a Conclusion's `fact` field to a visual tone bucket used by
 * LifeArcV2 (event-dot color), FactCard (icon + left-edge accent), and
 * future surfaces. Tolerates both schema-doc convention (`born/died`)
 * and GEDCOM-importer convention (`birth/death`).
 */
export function markerTone(fact: string): MarkerTone {
  const f = fact.toLowerCase();
  if (f === 'birth' || f === 'born' || f === 'baptism' || f === 'baptized') {
    return 'birth';
  }
  if (f === 'death' || f === 'died' || f === 'buried' || f === 'burial') {
    return 'death';
  }
  if (f === 'marriage' || f === 'married' || f === 'engagement' || f === 'divorce') {
    return 'marriage';
  }
  if (f === 'emigration' || f === 'immigration' || f === 'move' || f === 'migration') {
    return 'move';
  }
  if (f === 'residence' || f === 'residency' || f === 'address') {
    return 'residence';
  }
  return 'other';
}

/**
 * Color tokens per marker tone. Centralized so LifeArcV2's SVG dots and
 * FactCard's left-edge accent agree.
 */
export const MARKER_COLOR: Record<MarkerTone, string> = {
  birth: 'var(--primary-40)',
  death: 'var(--primary-30)',
  marriage: 'var(--secondary-60)',
  move: 'var(--tertiary-50)',
  residence: 'var(--neutral-60)',
  other: 'var(--neutral-70)',
};

/**
 * Material Symbols glyph per marker tone, used by FactCard's type-label
 * row and future timeline rail icons.
 */
export const MARKER_ICON: Record<MarkerTone, string> = {
  birth: 'cake',
  death: 'history_edu',
  marriage: 'favorite',
  move: 'directions_boat',
  residence: 'home',
  other: 'event',
};
