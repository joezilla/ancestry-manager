import type { Conclusion } from './types';
import { extractYear } from './extract-year';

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

// Story 12.1 P-DATA2 (post-review): GEDCOM importer emits `birth/death`,
// the schema doc suggests `born/died`. Read path accepts both.
function pickAcross(
  conclusions: Conclusion[] | undefined,
  candidates: string[],
): Conclusion | undefined {
  for (const f of candidates) {
    const found = pickConclusion(conclusions, f);
    if (found) return found;
  }
  return undefined;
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
  const born = pickAcross(conclusions, ['born', 'birth']);
  const died = pickAcross(conclusions, ['died', 'death']);
  const bornYear = born ? extractYear(born.value) : null;
  const diedYear = died ? extractYear(died.value) : null;

  if (!bornYear && !diedYear) return '';
  if (bornYear && diedYear) return `(${bornYear}–${diedYear})`;
  if (bornYear) return `(${bornYear}– )`;
  return `( –${diedYear})`;
}

// Re-export so callers that previously imported via format-lifespan can
// keep working without churn (Story 12.1 migration).
export { extractYear } from './extract-year';
