import { Alert, Box, Button } from '@mui/material';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { MAIN_BRANCH, useViewedBranch } from '../../branch/branch-store';
import { useGoToBranch } from '../../branch/use-branch-navigation';
import { comparableIdOfPath, isSnapshotName, snapshotDate, snapshotSlugOf, useSnapshots } from '../../api/snapshots';
import { Icon, IdCopy } from '../../ui';
import { CompareDialog } from '../history/CompareDialog';
import { useBranches } from '../../shell/BranchSwitcher';
import { isHypothesis, isWorkspace, UNTITLED_BRANCH, UNTITLED_HYPOTHESIS, UNTITLED_WORKSPACE } from '../../branch/branch-words';
import { useMyWorkspace, workspaceUserOf } from '../../auth/use-can';
import { useSession } from '../../auth/session-store';
import { reopenWorkspace, useWorkspaceStatus } from '../../branch/workspace-default';

/**
 * Story 31.2, Story 29.4 — on every page while this tab views a branch other
 * than main, so experiments are never mistaken for the research. Story 29.2:
 * on a snapshot it says so (read only, by title and date) and, on a record
 * page, offers "Compare with main". The actions never wrap; on a phone they
 * drop under the text. Review 29.2: a snapshot deleted elsewhere says so (with
 * Back to main); `compact` is the tree screen's thin strip above the chart.
 * Story 29.8: a branch is named by its title (a hypothesis says so), and a
 * record page offers "Compare with main" on every branch, not only snapshots.
 * Review 29.8: the branch name is never the text (ui-rules §3.3): an untitled
 * branch says so, the name sits behind IdCopy; a branch missing from the
 * loaded list (merged or discarded elsewhere) says so, without Compare.
 * Story 29.9: on your workspace it says where your changes go; on main, a
 * workspace user is told main is read only for them (with the way back); a
 * workspace gone from the list (merged) is opened afresh.
 */
export function BranchBanner({ compact = false }: { compact?: boolean }) {
  const branch = useViewedBranch();
  const goTo = useGoToBranch();
  const location = useLocation();
  const snapshots = useSnapshots();
  const branches = useBranches();
  const [comparing, setComparing] = useState<string | null>(null);
  const mine = useMyWorkspace();
  const me = useSession((s) => s.user?.username ?? null);
  const opening = useWorkspaceStatus((s) => s.opening);
  const openError = useWorkspaceStatus((s) => s.error);
  // Review 29.9 — not while it is being opened (the list is refetched first).
  const myWorkspaceGone = mine !== null && opening === null && branch === mine && branches !== null && !branches.branches.some((b) => b.name === mine);
  // Story 29.9 — after a merge closed it, a fresh workspace starts from main.
  useEffect(() => {
    if (myWorkspaceGone) void reopenWorkspace();
  }, [myWorkspaceGone]);
  if (branch === MAIN_BRANCH) {
    if (!mine) return null;
    // Review 29.9 — the workspace couldn't be opened: main stays (read only), with why and a retry.
    if (openError) {
      return (
        <Alert
          severity="warning"
          sx={{ mb: compact ? 0 : 2, ...(compact ? { borderRadius: 0, py: 0 } : {}), flexWrap: { xs: 'wrap', sm: 'nowrap' }, '& .MuiAlert-message': { flex: '1 1 0', minWidth: 0 }, '& .MuiAlert-action': { pl: { xs: 0, sm: 2 }, ml: 'auto', mr: 0, alignItems: 'center', pt: 0, flexBasis: { xs: '100%', sm: 'auto' }, justifyContent: 'flex-end' } }}
          data-testid="branch-banner"
          action={
            <Button color="inherit" size="small" sx={{ whiteSpace: 'nowrap', fontWeight: 600, minHeight: 40 }} onClick={() => void reopenWorkspace()} data-testid="workspace-retry">
              Try again
            </Button>
          }
        >
          Your workspace couldn’t be opened, so main is shown, read only for you. {openError}
        </Alert>
      );
    }
    return (
      <Alert
        severity="info"
        sx={{ mb: compact ? 0 : 2, ...(compact ? { borderRadius: 0, py: 0 } : {}), flexWrap: { xs: 'wrap', sm: 'nowrap' }, '& .MuiAlert-message': { flex: '1 1 0', minWidth: 0 }, '& .MuiAlert-action': { pl: { xs: 0, sm: 2 }, ml: 'auto', mr: 0, alignItems: 'center', pt: 0, flexBasis: { xs: '100%', sm: 'auto' }, justifyContent: 'flex-end' } }}
        data-testid="branch-banner"
        action={
          <Button color="inherit" size="small" sx={{ whiteSpace: 'nowrap', fontWeight: 600, minHeight: 40 }} onClick={() => goTo(mine)}>
            Go to your workspace
          </Button>
        }
      >
        Main is read only for you; your changes go to your workspace.
      </Alert>
    );
  }
  const onSnapshot = isSnapshotName(branch);
  const snap = onSnapshot ? snapshots?.find((x) => x.name === branch) : undefined;
  // Review 29.2 — the list is loaded and the snapshot is not in it: deleted elsewhere.
  const gone = onSnapshot && snapshots !== undefined && !snap;
  const title = snap?.title ?? snapshotSlugOf(branch);
  const date = snap ? snapshotDate(snap.created_at) : '';
  const info = !onSnapshot ? branches?.branches.find((b) => b.name === branch) : undefined;
  const hypothesis = !onSnapshot && isHypothesis(info ?? { name: branch });
  const workspace = !onSnapshot && !hypothesis && isWorkspace(info ?? { name: branch });
  const yourWorkspace = workspace && workspaceUserOf(branch) === me;
  const branchGone = !onSnapshot && branches !== null && !info;
  const branchTitle = info?.title || (hypothesis ? UNTITLED_HYPOTHESIS : workspace ? UNTITLED_WORKSPACE : UNTITLED_BRANCH);
  const recordId = !gone && !branchGone ? comparableIdOfPath(location.pathname) : null;
  const nameCopy = <IdCopy id={branch} />;
  return (
    <>
      <Alert
        severity="warning"
        icon={onSnapshot ? <Icon name="lock" /> : undefined}
        sx={{
          mb: compact ? 0 : 2,
          ...(compact ? { borderRadius: 0, py: 0 } : {}),
          flexWrap: { xs: 'wrap', sm: 'nowrap' },
          '& .MuiAlert-message': { flex: '1 1 0', minWidth: 0 },
          // Phones: icon and text on one row, the buttons under them at the right (never wrapped).
          '& .MuiAlert-action': { pl: { xs: 0, sm: 2 }, ml: 'auto', mr: 0, alignItems: 'center', pt: 0, flexBasis: { xs: '100%', sm: 'auto' }, justifyContent: 'flex-end' },
        }}
        data-testid="branch-banner"
        action={
          <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'nowrap' }}>
            {recordId && (
              <Button color="inherit" size="small" sx={{ whiteSpace: 'nowrap' }} onClick={() => setComparing(recordId)} data-testid="banner-compare">
                Compare with main
              </Button>
            )}
            <Button color="inherit" size="small" sx={{ whiteSpace: 'nowrap', fontWeight: 600 }} onClick={() => goTo(MAIN_BRANCH)}>
              Back to main
            </Button>
          </Box>
        }
      >
        {gone ? (
          <>
            The snapshot <b>{title}</b> no longer exists. It was deleted.
          </>
        ) : onSnapshot ? (
          <>
            Read only: snapshot <b>{title}</b>
            {date ? ` of ${date}` : ''}. Nothing here can be changed.
          </>
        ) : myWorkspaceGone ? (
          <>
            Your workspace was merged or discarded. A fresh one is being opened from main. {nameCopy}
          </>
        ) : branchGone ? (
          <>
            This {hypothesis ? 'hypothesis' : 'branch'} no longer exists. {hypothesis ? 'It was promoted or abandoned.' : 'It was merged or discarded.'} {nameCopy}
          </>
        ) : !info ? (
          // The list is still loading (or failed): no title yet.
          <>
            Viewing {hypothesis ? 'a hypothesis' : 'a branch'}. Changes here stay on it. {nameCopy}
          </>
        ) : yourWorkspace ? (
          <>
            Viewing <b>your workspace</b>. Your changes stay here until they are reviewed and merged into main. {nameCopy}
          </>
        ) : workspace ? (
          <>
            Viewing <b>{branchTitle}</b>, a workspace. Changes here stay on it until it is merged into main. {nameCopy}
          </>
        ) : hypothesis ? (
          <>
            Viewing the hypothesis <b>{branchTitle}</b>. Changes here stay on it. {nameCopy}
          </>
        ) : (
          <>
            Viewing branch <b>{branchTitle}</b>. Changes here stay on this branch. {nameCopy}
          </>
        )}
      </Alert>
      {comparing &&
        (onSnapshot ? (
          <CompareDialog id={comparing} from={branch} to={MAIN_BRANCH} fromLabel={title} toLabel="main now" columns={{ before: 'Snapshot', after: 'Main now' }} onClose={() => setComparing(null)} />
        ) : (
          <CompareDialog id={comparing} from={MAIN_BRANCH} to={branch} fromLabel="main" toLabel={branchTitle} columns={{ before: 'Main', after: hypothesis ? 'Hypothesis' : workspace ? 'Workspace' : 'Branch' }} unchangedText={hypothesis ? 'The same on main and on this hypothesis.' : workspace ? 'The same on main and in this workspace.' : 'The same on main and on this branch.'} onClose={() => setComparing(null)} />
        ))}
    </>
  );
}
