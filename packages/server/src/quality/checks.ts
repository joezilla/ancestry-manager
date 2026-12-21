/**
 * Story 23.1 — the tree-quality check catalogue.
 *
 * Each check belongs to one area. A person's area score starts at 100 and
 * loses `weight` points per issue, at most `cap` points per check.
 */

export type Area = 'missing' | 'inconsistent' | 'evidence' | 'duplicates';
export const AREAS: Area[] = ['missing', 'inconsistent', 'evidence', 'duplicates'];
export const AREA_LABEL: Record<Area, string> = {
  missing: 'Missing data',
  inconsistent: 'Inconsistencies',
  evidence: 'Evidence gaps',
  duplicates: 'Duplicates',
};

/** Person-page tab that best shows the problem. */
export type PersonTab = 'overview' | 'facts' | 'family' | 'evidence' | 'gallery';

export interface CheckDef {
  id: string;
  area: Area;
  /** Short name for lists ("No birth record"). */
  title: string;
  /** What fixes it. */
  hint: string;
  weight: number;
  cap: number;
  tab: PersonTab;
  /** To-do kind when turned into a to-do. */
  todoKind: 'missing' | 'inconsistent' | 'duplicate' | 'unsourced' | 'question' | 'other';
}

export const CHECKS: CheckDef[] = [
  // Missing data
  { id: 'no-birth', area: 'missing', title: 'No birth record', hint: 'Find a birth or baptism record and add the fact with its source.', weight: 40, cap: 40, tab: 'facts', todoKind: 'missing' },
  { id: 'no-death', area: 'missing', title: 'No death record', hint: 'Born over 110 years ago: look for a death or burial record.', weight: 30, cap: 30, tab: 'facts', todoKind: 'missing' },
  { id: 'no-parents', area: 'missing', title: 'Parents unknown', hint: 'A direct ancestor with no parents: the end of this line. Look for parents in baptism or marriage records.', weight: 20, cap: 20, tab: 'family', todoKind: 'missing' },
  { id: 'vague-date', area: 'missing', title: 'Vague date', hint: 'Only a year or an approximate date: a record with the full date would pin it down.', weight: 5, cap: 15, tab: 'facts', todoKind: 'missing' },
  { id: 'place-unlinked', area: 'missing', title: 'Place not linked', hint: 'The place is text only: link it to a Place so maps and place searches find it.', weight: 3, cap: 9, tab: 'facts', todoKind: 'missing' },
  { id: 'no-sex', area: 'missing', title: 'Sex not recorded', hint: 'Record the sex; it drives father/mother labels and the parent-age checks.', weight: 10, cap: 10, tab: 'overview', todoKind: 'missing' },
  // Inconsistencies
  { id: 'death-before-birth', area: 'inconsistent', title: 'Died before born', hint: 'Birth and death dates contradict each other: check both records.', weight: 60, cap: 60, tab: 'facts', todoKind: 'inconsistent' },
  { id: 'lifespan', area: 'inconsistent', title: 'Implausible lifespan', hint: 'Lived more than 110 years: one of the dates, or the identity, is probably wrong.', weight: 40, cap: 40, tab: 'facts', todoKind: 'inconsistent' },
  { id: 'parent-age', area: 'inconsistent', title: 'Unlikely parent age', hint: 'A parent was very young or old at this birth: check the parent link and both birth dates.', weight: 30, cap: 60, tab: 'family', todoKind: 'inconsistent' },
  { id: 'born-after-parent-died', area: 'inconsistent', title: 'Born after a parent died', hint: 'Born after the mother died, or more than 9 months after the father died.', weight: 40, cap: 80, tab: 'family', todoKind: 'inconsistent' },
  { id: 'conflicting-facts', area: 'inconsistent', title: 'Conflicting facts', hint: 'Two records give different dates for the same event and none is marked preferred.', weight: 20, cap: 40, tab: 'facts', todoKind: 'inconsistent' },
  { id: 'one-sided-relation', area: 'inconsistent', title: 'One-sided relationship', hint: 'A relationship recorded on only one of the two people, or pointing at someone missing.', weight: 15, cap: 30, tab: 'family', todoKind: 'inconsistent' },
  { id: 'parents-same-sex', area: 'inconsistent', title: 'Parents of the same sex', hint: 'Both birth parents are recorded as the same sex: one link or sex is probably wrong.', weight: 25, cap: 25, tab: 'family', todoKind: 'inconsistent' },
  // Evidence gaps
  { id: 'unsourced-fact', area: 'evidence', title: 'Fact without a source', hint: 'A birth, baptism, marriage, death or burial with no evidence cited.', weight: 10, cap: 30, tab: 'facts', todoKind: 'unsourced' },
  { id: 'low-surety', area: 'evidence', title: 'Low-confidence fact', hint: 'The only record of this event is low or negligible confidence.', weight: 5, cap: 15, tab: 'facts', todoKind: 'unsourced' },
  { id: 'media-not-on-fact', area: 'evidence', title: 'Scan not on a fact', hint: 'A scanned record in the gallery (supporting scan) that is not linked to the fact it supports.', weight: 3, cap: 9, tab: 'gallery', todoKind: 'other' },
  { id: 'uncited-evidence', area: 'evidence', title: 'Evidence not cited', hint: 'Evidence names this person, but no fact anywhere cites it: link it to the fact it supports.', weight: 5, cap: 15, tab: 'evidence', todoKind: 'unsourced' },
  // Duplicates
  { id: 'possible-duplicate', area: 'duplicates', title: 'Possible duplicate', hint: 'Same name, birth within two years: compare the records and merge or mark them as different people.', weight: 50, cap: 50, tab: 'overview', todoKind: 'duplicate' },
];

export const CHECK_BY_ID = new Map(CHECKS.map((c) => [c.id, c]));

/** Red / amber / green for a 0–100 score. */
export type Rag = 'green' | 'amber' | 'red';
export const ragFor = (score: number): Rag => (score >= 85 ? 'green' : score >= 60 ? 'amber' : 'red');
