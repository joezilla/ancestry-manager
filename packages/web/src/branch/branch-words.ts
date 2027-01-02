import type { BranchInfo } from '../api/branches';
import { MAIN_BRANCH } from './branch-store';

/**
 * The words for a branch, used by
 * History and the review queue (one source, UX spec §11.10).
 */

/** A branch's name for people: its title, else the branch name. */
export const branchTitle = (b: Pick<BranchInfo, 'title' | 'name'>): string => b.title || b.name;

/** Is `by` the person using the app ("owner" in local mode)? */
export const isMe = (by: string | null | undefined, me: string | null): boolean => !!by && (by === me || (me === null && by === 'owner'));

/** Your own branch: the server's answer (`yours`), else the opener's name. */
export const isYours = (b: BranchInfo, me: string | null): boolean => b.yours ?? isMe(b.opened_by, me);

/**
 * Whose branch it is, in words (ADR-P6 decision 14): "Claude's branch" for an
 * agent's (an agent in local mode is "an agent"), "opened by you" or "opened by
 * Anna" for the others; null when nobody is recorded.
 */
export function whoseLine(b: BranchInfo, me: string | null): string | null {
  if (b.name === MAIN_BRANCH || !b.opened_by) return null;
  if (b.kind === 'ai') return b.opened_by === 'owner' ? 'An agent’s branch' : `${b.opened_by}’s branch`;
  // A workspace belongs to the person its name says.
  if (b.kind === 'work') {
    const who = /^work\/([^/]+)\//.exec(b.name)?.[1];
    return isYours(b, me) ? 'Your workspace' : who ? `Workspace of ${who}` : 'A workspace';
  }
  return isYours(b, me) ? 'Opened by you' : `Opened by ${b.opened_by}`;
}

/** The words for a branch without a title (or not loaded yet) in the review queue. */
export const UNTITLED_BRANCH = 'Untitled branch';
/** The same for a hypothesis. */
export const UNTITLED_HYPOTHESIS = 'Untitled hypothesis';

/** The same for a workspace. */
export const UNTITLED_WORKSPACE = 'Untitled workspace';

/** A workspace branch (kind from the open commit, else the `work/` name). */
export const isWorkspace = (b: Pick<BranchInfo, 'kind' | 'name'>): boolean => b.kind === 'work' || (!b.kind && b.name.startsWith('work/'));

/** A hypothesis branch (kind from the open commit, else the `hypo/` name). */
export const isHypothesis = (b: Pick<BranchInfo, 'kind' | 'name'>): boolean => b.kind === 'hypo' || (!b.kind && b.name.startsWith('hypo/'));

/**
 * UX §11.10: a branch as a review item: an agent's branch is
 * labelled by its principal ("Claude's branch: Smith import"), others by title.
 */
export function reviewItemTitle(b: Pick<BranchInfo, 'title' | 'kind' | 'opened_by'>): string {
  // The branch name is never the text (ui-rules §3.7): an untitled branch says so, its name sits behind IdCopy.
  // A hypothesis says so.
  if (b.kind === 'hypo') return `Hypothesis: ${b.title || UNTITLED_HYPOTHESIS}`;
  // A workspace is titled by its person ("Anna Keller’s workspace").
  if (b.kind === 'work') return b.title || UNTITLED_WORKSPACE;
  const title = b.title || UNTITLED_BRANCH;
  if (b.kind === 'ai' && b.opened_by) {
    const who = b.opened_by === 'owner' ? 'An agent’s branch' : `${b.opened_by}’s branch`;
    return `${who}: ${title}`;
  }
  return title;
}

/**
 * Where a branch's changes are, in the words the banner uses, for branch
 * markers ("New on this hypothesis"): "on this branch" (plain and `ai/`),
 * "on this hypothesis", "in your workspace" / "in this workspace".
 */
export type ChangePlace = 'on this branch' | 'on this hypothesis' | 'in your workspace' | 'in this workspace';

export function changePlaceOf(b: Pick<BranchInfo, 'kind' | 'name'>, yourWorkspace: boolean): ChangePlace {
  if (isHypothesis(b)) return 'on this hypothesis';
  if (isWorkspace(b)) return yourWorkspace ? 'in your workspace' : 'in this workspace';
  return 'on this branch';
}
