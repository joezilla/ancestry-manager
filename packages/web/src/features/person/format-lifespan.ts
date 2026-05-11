import type { Conclusion, DateValue } from './types';

// Match a 4-digit year at the START of a string. Refuses 3-digit and
// 5+digit cases by requiring exactly 4 digits before a non-digit boundary
// (or end-of-string). Non-numeric leading characters reject.
const LEADING_YEAR_PATTERN = /^(\d{4})(?:\D|$)/;

/**
 * Extract the year (YYYY) from a DateValue or a bare string value.
 * Returns null if no valid 4-digit year can be derived.
 */
function extractYear(value: Conclusion['value']): string | null {
  if (typeof value === 'string') {
    // Bare-string values: first try to match a 4-digit year at the start,
    // else fall back to "any 4-digit year anywhere" (handles "Born 1857").
    const m = LEADING_YEAR_PATTERN.exec(value) ?? value.match(/\b(\d{4})\b/);
    return m ? m[1]! : null;
  }
  if (value && typeof value === 'object' && 'precision' in value) {
    const dv = value as DateValue;
    let raw: string;
    switch (dv.precision) {
      case 'exact':
      case 'circa':
      case 'before':
      case 'after':
        raw = dv.value;
        break;
      case 'between':
        // Use the earlier bound for the lifespan range presentation.
        raw = dv.from;
        break;
    }
    const m = LEADING_YEAR_PATTERN.exec(raw);
    return m ? m[1]! : null;
  }
  return null;
}

/**
 * Pick the "best" Conclusion for a given fact: preferred=true wins; else the
 * first occurrence is used. Returns undefined if no Conclusion matches.
 */
function pickConclusion(
  conclusions: Conclusion[] | undefined,
  factName: string,
): Conclusion | undefined {
  if (!conclusions || conclusions.length === 0) return undefined;
  const matches = conclusions.filter((c) => c.fact === factName);
  if (matches.length === 0) return undefined;
  const preferred = matches.find((c) => c.preferred === true);
  return preferred ?? matches[0];
}

/**
 * Render a Person's lifespan from their `conclusions[]` array.
 *
 *   "(1857–1908)"  — both born and died known
 *   "(1857– )"     — born only
 *   "( –1908)"     — died only
 *   ""             — neither — caller should hide the lifespan element
 */
export function formatLifespan(conclusions: Conclusion[] | undefined): string {
  const born = pickConclusion(conclusions, 'born');
  const died = pickConclusion(conclusions, 'died');
  const bornYear = born ? extractYear(born.value) : null;
  const diedYear = died ? extractYear(died.value) : null;

  if (!bornYear && !diedYear) return '';
  if (bornYear && diedYear) return `(${bornYear}–${diedYear})`;
  if (bornYear) return `(${bornYear}– )`;
  return `( –${diedYear})`;
}
