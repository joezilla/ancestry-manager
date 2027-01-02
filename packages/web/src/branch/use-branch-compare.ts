import { useBranches } from '../shell/BranchSwitcher';
import { useBranchStatus } from './branch-status';
import { goneFromMainToo } from './changed-view';
import { MAIN_BRANCH, useViewedBranch } from './branch-store';
import { isHypothesis, isWorkspace, UNTITLED_BRANCH, UNTITLED_HYPOTHESIS, UNTITLED_WORKSPACE } from './branch-words';

/**
 * What the Main / Branch compare dialog needs for a record of the viewed
 * branch, in the banner's words: main on the left, the branch (by title) on
 * the right; a record main deleted too is compared from where the branch
 * left main.
 */
export interface BranchCompareProps {
  from: string;
  to: string;
  fromLabel: string;
  toLabel: string;
  columns: { before: string; after: string };
  unchangedText: string;
  /** Main deleted the record too: compare from where the branch left main. */
  missing: { from: string; text: string } | undefined;
}

export function useBranchCompareProps(): BranchCompareProps {
  const branch = useViewedBranch();
  const branches = useBranches();
  const { fromSha, place } = useBranchStatus();
  const info = branches?.branches.find((b) => b.name === branch);
  const hypothesis = isHypothesis(info ?? { name: branch });
  const workspace = !hypothesis && isWorkspace(info ?? { name: branch });
  const title = info?.title || (hypothesis ? UNTITLED_HYPOTHESIS : workspace ? UNTITLED_WORKSPACE : UNTITLED_BRANCH);
  return {
    from: MAIN_BRANCH,
    to: branch,
    fromLabel: 'main',
    toLabel: title,
    columns: { before: 'Main', after: hypothesis ? 'Hypothesis' : workspace ? 'Workspace' : 'Branch' },
    unchangedText: hypothesis ? 'The same on main and on this hypothesis.' : workspace ? 'The same on main and in this workspace.' : 'The same on main and on this branch.',
    missing: fromSha ? { from: fromSha, text: goneFromMainToo(place) } : undefined,
  };
}
