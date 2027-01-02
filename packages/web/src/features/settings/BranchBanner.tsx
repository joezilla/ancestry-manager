import { Alert, Box, Button } from '@mui/material';
import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router';
import { MAIN_BRANCH, useViewedBranch } from '../../branch/branch-store';
import { useGoToBranch } from '../../branch/use-branch-navigation';
import { comparableIdOfLocation, isSnapshotName, snapshotDate, snapshotSlugOf, useSnapshots } from '../../api/snapshots';
import { Icon, IdCopy } from '../../ui';
import { CompareDialog } from '../../ui/CompareDialog';
import { useBranches } from '../../shell/BranchSwitcher';
import { isHypothesis, isWorkspace, type ChangePlace, UNTITLED_BRANCH, UNTITLED_HYPOTHESIS, UNTITLED_WORKSPACE } from '../../branch/branch-words';
import { useMyWorkspace, workspaceUserOf } from '../../auth/use-can';
import { useSession } from '../../auth/session-store';
import { reopenWorkspace, useWorkspaceStatus } from '../../branch/workspace-default';
import { useBranchStatus, useChangeStatus } from '../../branch/branch-status';
import { useChangeMarker } from '../../ui/ChangeMark';
import { Link } from '../../ui/Link';
import type { ChangeStatus } from '../../api/diff';

/**
 * On every page while this tab views a branch other
 * than main, so experiments are never mistaken for the research. 
 * on a snapshot it says so (read only, by title and date) and, on a record
 * page, offers "Compare with main". The actions never wrap; on a phone they
 * drop under the text. A snapshot deleted elsewhere says so (with
 * Back to main); `compact` is the tree screen's thin strip above the chart.
 * A branch is named by its title (a hypothesis says so), and a
 * record page offers "Compare with main" on every branch, not only snapshots.
 * The branch name is never the text (ui-rules §3.3): an untitled
 * branch says so, the name sits behind IdCopy; a branch missing from the
 * loaded list (merged or discarded elsewhere) says so, without Compare.
 * On your workspace it says where your changes go; on main, a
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
  // Not while it is being opened (the list is refetched first).
  const myWorkspaceGone = mine !== null && opening === null && branch === mine && branches !== null && !branches.branches.some((b) => b.name === mine);
  // After a merge closed it, a fresh workspace starts from main.
  useEffect(() => {
    if (myWorkspaceGone) void reopenWorkspace();
  }, [myWorkspaceGone]);
  // The record on screen (the Sources reader's ?read= source over the path's collection).
  const pageRecord = comparableIdOfLocation(location.pathname, location.search);
  // What the viewed branch did to it: the marker (null on main, a snapshot, or with the markers off) and the fact.
  const recordMark = useChangeMarker(pageRecord);
  const recordStatus = useChangeStatus(pageRecord);
  const { place, active: statusActive, loaded: statusLoaded, failed: statusFailed } = useBranchStatus();
  if (branch === MAIN_BRANCH) {
    if (!mine) return null;
    // The workspace couldn't be opened: main stays (read only), with why and a retry.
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
  // The list is loaded and the snapshot is not in it: deleted elsewhere.
  const gone = onSnapshot && snapshots !== undefined && !snap;
  const title = snap?.title ?? snapshotSlugOf(branch);
  const date = snap ? snapshotDate(snap.created_at) : '';
  const info = !onSnapshot ? branches?.branches.find((b) => b.name === branch) : undefined;
  const hypothesis = !onSnapshot && isHypothesis(info ?? { name: branch });
  const workspace = !onSnapshot && !hypothesis && isWorkspace(info ?? { name: branch });
  const yourWorkspace = workspace && !!me && workspaceUserOf(branch) === me.toLowerCase();
  const branchGone = !onSnapshot && branches !== null && !info;
  const branchTitle = info?.title || (hypothesis ? UNTITLED_HYPOTHESIS : workspace ? UNTITLED_WORKSPACE : UNTITLED_BRANCH);
  const recordId = !gone && !branchGone ? pageRecord : null;
  const mark = recordId && !compact ? recordMark : null;
  // A changed record: comparing is the point of the visit, so the banner's main action says so.
  const seeChanges = mark?.status === 'modified';
  // The record's button waits for the status map (or its failure), so it appears once with its
  // final label instead of turning from "Compare with main" into "See what changed" under the
  // pointer; the actions sit at the right, so Back to main never moves. A record new on the
  // branch has nothing on main to compare with: no button.
  const compareReady = !statusActive || statusLoaded || statusFailed;
  const canCompare = !!recordId && compareReady && recordStatus !== 'added';
  const nameCopy = <IdCopy id={branch} />;
  // What the branch did, counted from its status map (not on a snapshot, nor a branch that is gone).
  // The tree's thin strip keeps its height: one short link among the actions, not a second line.
  const counts = !onSnapshot && !branchGone && !myWorkspaceGone ? <ChangeCounts branch={branch} compact={compact} /> : null;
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
          // Phones: icon and text on one row, the buttons under them at the right (wrapped only in the tree's strip).
          '& .MuiAlert-action': { pl: { xs: 0, sm: 2 }, ml: 'auto', mr: 0, alignItems: 'center', pt: 0, flexBasis: { xs: '100%', sm: 'auto' }, justifyContent: 'flex-end' },
        }}
        data-testid="branch-banner"
        action={
          // The tree's strip: on a narrow phone its buttons wrap rather than overflow. Every button is
          // 40 px tall there, so the row keeps its height when the count or Compare arrives.
          <Box sx={{ display: 'flex', columnGap: 0.5, flexWrap: compact ? 'wrap' : 'nowrap', justifyContent: 'flex-end' }}>
            {compact && counts}
            {canCompare &&
              (seeChanges ? (
                <Button color="inherit" variant="outlined" size="small" sx={{ whiteSpace: 'nowrap', fontWeight: 600 }} onClick={() => setComparing(recordId)} data-testid="banner-compare">
                  See what changed
                </Button>
              ) : (
                <Button color="inherit" size="small" sx={{ whiteSpace: 'nowrap', minHeight: compact ? 40 : undefined }} onClick={() => setComparing(recordId)} aria-label="Compare with main" data-testid="banner-compare">
                  {/* The tree's strip on a phone: the short word, so the count fits on the same row. */}
                  Compare
                  <Box component="span" sx={compact ? { display: { xs: 'none', sm: 'inline' } } : undefined}>
                    &nbsp;with main
                  </Box>
                </Button>
              ))}
            <Button color="inherit" size="small" sx={{ whiteSpace: 'nowrap', fontWeight: 600, minHeight: compact ? 40 : undefined }} onClick={() => goTo(MAIN_BRANCH)}>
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
        {mark?.status === 'added' && (
          <Box component="span" sx={{ display: 'block', mt: 0.25 }} data-testid="banner-only-here">
            {onlyHereLine(place)}
          </Box>
        )}
        {!compact && counts}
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

/**
 * A new record's line, in the words of the branch kind: "Only on this branch.
 * It reaches main when the branch is merged."
 */
function onlyHereLine(place: ChangePlace): string {
  if (place === 'on this hypothesis') return 'Only on this hypothesis. It reaches main when the hypothesis is promoted.';
  if (place === 'in your workspace') return 'Only in your workspace. It reaches main when the workspace is merged.';
  if (place === 'in this workspace') return 'Only in this workspace. It reaches main when the workspace is merged.';
  return 'Only on this branch. It reaches main when the branch is merged.';
}

const COUNT_ORDER: readonly { kind: ChangeStatus; word: string }[] = [
  { kind: 'added', word: 'new' },
  { kind: 'modified', word: 'changed' },
  { kind: 'deleted', word: 'deleted' },
];

/**
 * The banner's second line: "12 records changed here: 3 new, 8 changed,
 * 1 deleted." from the status map (moved records left out). Each count opens
 * History's page for the branch, filtered to that kind (push). Shown while the
 * markers preference is off too. Nothing until the map is in. `compact` (the
 * tree's strip): one "12 changed" link to the branch's History page, among the
 * banner's actions (filtered to deletions when the branch deleted records, so
 * a deleted record is two taps away), and nothing while the branch has no
 * changes. A map that
 * could not be read says so (markers may be missing), with Try again; it is
 * also retried quietly.
 */
function ChangeCounts({ branch, compact = false }: { branch: string; compact?: boolean }) {
  const { active, loaded, failed, reload, status } = useBranchStatus();
  const n = useMemo(() => {
    const out: Record<ChangeStatus, number> = { added: 0, modified: 0, deleted: 0 };
    for (const k of Object.values(status)) out[k]++;
    return out;
  }, [status]);
  if (active && failed) {
    const why = 'This branch’s changes couldn’t be loaded, so new and changed records may not be marked.';
    if (compact) {
      return (
        <Button color="inherit" size="small" sx={{ whiteSpace: 'nowrap', minHeight: 40 }} onClick={reload} aria-label={`${why} Try again`} data-testid="branch-changes-failed">
          Try again
        </Button>
      );
    }
    return (
      <Box component="span" sx={{ display: 'block', mt: 0.25 }} data-testid="branch-changes-failed">
        {why}{' '}
        <Button color="inherit" size="small" sx={{ minHeight: 40, p: 0, minWidth: 0, fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 2, verticalAlign: 'baseline' }} onClick={reload}>
          Try again
        </Button>
      </Box>
    );
  }
  if (!active || !loaded) return null;
  const total = n.added + n.modified + n.deleted;
  const parts = COUNT_ORDER.filter((c) => n[c.kind] > 0);
  const words = parts.map((c) => `${n[c.kind]} ${c.word}`).join(', ');
  if (compact) {
    // Deleted records have no place in the tree: with some, the one link opens History filtered to them
    // (the row is then the second tap; History's "All" shows the rest).
    const to = `/history?branch_name=${encodeURIComponent(branch)}${n.deleted > 0 ? '&kind=deleted' : ''}`;
    return total === 0 ? null : (
      <Button
        component={Link}
        to={to}
        color="inherit"
        size="small"
        sx={{ whiteSpace: 'nowrap', minHeight: 40, textDecoration: 'underline', textUnderlineOffset: 2 }}
        aria-label={`${total} ${total === 1 ? 'record' : 'records'} changed here: ${words}. ${n.deleted > 0 ? 'Open the deleted ones in History' : 'Open in History'}`}
        data-testid="branch-change-counts"
      >
        {total} changed
      </Button>
    );
  }
  return (
    <Box component="span" sx={{ display: 'block', mt: 0.25 }} data-testid="branch-change-counts">
      {total === 0 ? (
        'No records changed yet.'
      ) : (
        <>
          {total} {total === 1 ? 'record' : 'records'} changed here:{' '}
          {parts.map((c, i) => (
            <span key={c.kind}>
              <Link
                to={`/history?branch_name=${encodeURIComponent(branch)}&kind=${c.kind}`}
                data-testid={`branch-count-${c.kind}`}
                style={{ color: 'inherit', fontWeight: 600, display: 'inline-flex', alignItems: 'center', minHeight: 40, textDecoration: 'underline', textUnderlineOffset: 2 }}
              >
                {n[c.kind]} {c.word}
              </Link>
              {i < parts.length - 1 ? ', ' : '.'}
            </span>
          ))}
        </>
      )}
    </Box>
  );
}
