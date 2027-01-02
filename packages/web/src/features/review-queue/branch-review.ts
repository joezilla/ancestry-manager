/**
 * Story 29.7 — the branch review item's logic, kept pure so it is tested on
 * its own: the order records are reviewed in, the summary by type, which
 * conflicts can take an edited value, and the merge request built from the
 * reviewer's decisions (git-refs-spec §9 as built 29.6: `decisions[]`, `all`,
 * `tip`, `main`, resolutions per conflict path).
 */
export { canEditConflict, conflictLabel, editedResolution, editSeed } from '../../ui/merge-conflict';
import type { MergeConflict, MergeDecisionInput, MergePlan, MergePlanEntry, MergeResolution } from '../../api/branches';

export type Decision = { decision: 'approve' | 'reject'; reasoning?: string };
export type Decisions = Record<string, Decision>;
export type Resolutions = Record<string, Record<string, MergeResolution>>;

const CHANGE_ORDER: Record<MergePlanEntry['change'], number> = { deleted: 0, modified: 1, added: 2 };

/** Records with conflicts first (they need the most attention), then deletions, changes, additions; by name within. */
export function orderEntries(entries: readonly MergePlanEntry[]): MergePlanEntry[] {
  return [...entries].sort((a, b) => {
    const ca = a.conflicts.length > 0 ? 0 : 1;
    const cb = b.conflicts.length > 0 ? 0 : 1;
    if (ca !== cb) return ca - cb;
    if (a.change !== b.change) return CHANGE_ORDER[a.change] - CHANGE_ORDER[b.change];
    return (a.name ?? '').localeCompare(b.name ?? '') || a.id.localeCompare(b.id);
  });
}

const TYPE_PLURAL: Record<string, string> = {
  person: 'People',
  source: 'Sources',
  artifact: 'Artifacts',
  place: 'Places',
  event: 'Events',
  smart_group: 'Saved searches',
  attachment: 'Files',
  saved_view: 'Tree views',
  todo: 'To-dos',
  album: 'Albums',
  photo: 'Photos',
  collection: 'Collections',
};

export const typePlural = (type: string): string => TYPE_PLURAL[type] ?? `${type.charAt(0).toUpperCase()}${type.slice(1).replace(/_/g, ' ')}s`;

const CHANGE_WORD: Record<MergePlanEntry['change'], string> = { added: 'added', modified: 'changed', deleted: 'deleted' };
export const changeWord = (c: MergePlanEntry['change']): string => CHANGE_WORD[c];

/** One line per record type: "People: 2 added, 1 changed" (types in a fixed order, then by name). */
export function summaryByType(entries: readonly MergePlanEntry[]): { type: string; label: string; text: string; total: number }[] {
  const by = new Map<string, Record<MergePlanEntry['change'], number>>();
  for (const e of entries) {
    const c = by.get(e.type) ?? { added: 0, modified: 0, deleted: 0 };
    c[e.change] += 1;
    by.set(e.type, c);
  }
  const order = Object.keys(TYPE_PLURAL);
  const rank = (t: string) => (order.includes(t) ? order.indexOf(t) : order.length);
  return [...by.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([type, c]) => ({
      type,
      label: typePlural(type),
      total: c.added + c.modified + c.deleted,
      text: (['added', 'modified', 'deleted'] as const)
        .filter((k) => c[k] > 0)
        .map((k) => `${c[k]} ${CHANGE_WORD[k]}`)
        .join(', '),
    }));
}

/** Conflicts of a record that no resolution settles yet. */
export function openConflicts(e: MergePlanEntry, resolutions: Resolutions): MergeConflict[] {
  const mine = resolutions[e.id] ?? {};
  return e.conflicts.filter((c) => mine[c.path] === undefined);
}

export interface MergeRequestPlan {
  /** The body for `POST /api/branches/merge` (without reasoning and keep_branch). */
  decisions: MergeDecisionInput[];
  all: boolean;
  approved: number;
  rejected: number;
  /** Undecided records without conflicts: approved by `all`. */
  implicit: number;
  /** Review 29.7 — those records by name (deletions first), so the merge dialog shows what `all` approves. */
  implicitEntries: MergePlanEntry[];
  /** Undecided records with conflicts: they block the merge (decide them first). */
  blocking: MergePlanEntry[];
  /** Approved records with a conflict still open: they block too. */
  unresolved: MergePlanEntry[];
}

/** Build the merge from the reviewer's decisions (AC6). */
export function buildMergeRequest(plan: Pick<MergePlan, 'entries'>, decisions: Decisions, resolutions: Resolutions): MergeRequestPlan {
  const out: MergeDecisionInput[] = [];
  let approved = 0;
  let rejected = 0;
  let implicit = 0;
  const implicitEntries: MergePlanEntry[] = [];
  const blocking: MergePlanEntry[] = [];
  const unresolved: MergePlanEntry[] = [];
  for (const e of plan.entries) {
    const d = decisions[e.id];
    if (!d) {
      if (e.conflicts.length > 0) blocking.push(e);
      else {
        implicit += 1;
        implicitEntries.push(e);
      }
      continue;
    }
    const line: MergeDecisionInput = { id: e.id, decision: d.decision };
    if (d.reasoning) line.reasoning = d.reasoning;
    if (d.decision === 'approve') {
      approved += 1;
      if (openConflicts(e, resolutions).length > 0) unresolved.push(e);
      // Only the paths the plan names, and never on a rejection (the server refuses both).
      const mine = resolutions[e.id] ?? {};
      const used = Object.fromEntries(e.conflicts.filter((c) => mine[c.path] !== undefined).map((c) => [c.path, mine[c.path]!]));
      if (Object.keys(used).length > 0) line.resolutions = used;
    } else {
      rejected += 1;
    }
    out.push(line);
  }
  return { decisions: out, all: implicit > 0, approved, rejected, implicit, implicitEntries: orderEntries(implicitEntries), blocking, unresolved };
}
