/**
 * Synthetic GEDCOM 5.5.1 fixture generator.
 *
 * Builds a deterministic GEDCOM file with N synthetic Persons, M synthetic
 * Sources, and a sprinkling of FAM records linking them. No real ancestor
 * data is committed; synthetic-only per project-context.md Testing Rules.
 *
 * Used by `parser-551.bench.test.ts` and `gedcom.integration.test.ts`.
 */

export interface FixtureOptions {
  personCount: number;
  /** How many Sources to emit. Defaults to personCount / 5. */
  sourceCount?: number;
  /** How many FAM records to emit. Defaults to personCount / 4. */
  familyCount?: number;
  /** Seed for the per-fixture name selector. Defaults to 42. */
  seed?: number;
}

const GIVEN_NAMES = [
  'Otto', 'Maria', 'Hans', 'Klara', 'Wilhelm', 'Anna', 'Friedrich', 'Margarete',
  'Heinrich', 'Elisabeth', 'Karl', 'Gertrude', 'Ernst', 'Helene', 'Paul', 'Käthe',
];
const SURNAMES = [
  'Reppot', 'Schmidt', 'Müller', 'Schneider', 'Fischer', 'Weber',
  'Meyer', 'Wagner', 'Becker', 'Hoffmann',
];
const PLACES = ['Köln', 'Hamburg', 'München', 'Berlin', 'Düsseldorf', 'Leipzig'];

/**
 * Generate a synthetic GEDCOM 5.5.1 string with the requested entity counts.
 * Output is deterministic for a given `seed`.
 */
export function generateSyntheticGedcom(opts: FixtureOptions): string {
  const seed = opts.seed ?? 42;
  const sourceCount = opts.sourceCount ?? Math.floor(opts.personCount / 5);
  const familyCount = opts.familyCount ?? Math.floor(opts.personCount / 4);

  const rand = mulberry32(seed);
  const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)]!;

  const lines: string[] = ['0 HEAD', '1 CHAR UTF-8', '1 SOUR SYNTHETIC_FIXTURE'];

  for (let i = 1; i <= opts.personCount; i++) {
    const given = pick(GIVEN_NAMES);
    const surname = pick(SURNAMES);
    const place = pick(PLACES);
    const birthYear = 1800 + Math.floor(rand() * 150);
    const deathYear = birthYear + 20 + Math.floor(rand() * 70);
    const sex = rand() > 0.5 ? 'M' : 'F';
    lines.push(`0 @I${i}@ INDI`);
    lines.push(`1 NAME ${given} /${surname}/`);
    lines.push(`1 SEX ${sex}`);
    lines.push(`1 BIRT`);
    lines.push(`2 DATE ${birthYear}`);
    lines.push(`2 PLAC ${place}`);
    lines.push(`1 DEAT`);
    lines.push(`2 DATE ${deathYear}`);
  }

  for (let i = 1; i <= sourceCount; i++) {
    lines.push(`0 @S${i}@ SOUR`);
    lines.push(`1 TITL Synthetic Source ${i}`);
    lines.push(`1 AUTH Test Author ${i}`);
  }

  for (let i = 1; i <= familyCount && i * 3 < opts.personCount; i++) {
    const husb = (i - 1) * 3 + 1;
    const wife = (i - 1) * 3 + 2;
    const child = (i - 1) * 3 + 3;
    if (child > opts.personCount) break;
    lines.push(`0 @F${i}@ FAM`);
    lines.push(`1 HUSB @I${husb}@`);
    lines.push(`1 WIFE @I${wife}@`);
    lines.push(`1 CHIL @I${child}@`);
  }

  lines.push('0 TRLR');
  return lines.join('\n') + '\n';
}

/**
 * Tiny PRNG so fixtures are deterministic across runs without pulling in
 * a dependency. Mulberry32: simple, well-mixed, plenty good for test data.
 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
