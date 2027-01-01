import { Divider, ListSubheader, Menu, MenuItem } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from '../ui/useAppNavigate';
import { MAIN_BRANCH, branchesKey, getBranches, type BranchInfo } from '../api/branches';
import { useViewedBranch } from '../branch/branch-store';
import { useMyWorkspace } from '../auth/use-can';
import { UNTITLED_WORKSPACE } from '../branch/branch-words';
import { useGoToBranch } from '../branch/use-branch-navigation';
import { isSnapshotName, snapshotDate, snapshotSlugOf, useSnapshots } from '../api/snapshots';
import { Icon } from '../ui';

/** The branch's line in the menu: main holds the research; others say how far they've moved from it. */
function branchMeta(b: BranchInfo, workspace: string | null = null): string {
  if (b.name === MAIN_BRANCH) return workspace ? 'read only for you' : 'your research';
  // Story 29.9 — the signed-in user's workspace.
  if (workspace !== null && b.name === workspace) return 'where your changes go';
  return b.ahead ? `${b.ahead} change${b.ahead === 1 ? '' : 's'}` : 'no changes';
}

/** The archive's branches: null while unknown or when not allowed (403). */
export function useBranches() {
  const q = useQuery({
    queryKey: branchesKey,
    queryFn: ({ signal }) => getBranches({ signal }),
    retry: false,
    staleTime: 30_000,
  });
  return q.isError || !Array.isArray(q.data?.data?.branches) ? null : q.data!.data;
}

/**
 * Rootline 2.0, Story 32.2; Story 29.4 — the header slot after the logo: the
 * branch this tab is viewing, and a quick switch. Picking a branch opens the
 * same page on it (?branch=, push); nothing changes on the server. Creating
 * and discarding branches, and snapshots, live on the History screen
 * (/history, Story 29.2). Amber while not on main, so
 * experiments are never mistaken for the research.
 */
/**
 * Story 29.2 — whether the switcher shows: more than one branch, any snapshot,
 * or a branch other than main viewed. While it is hidden, the user menu offers
 * "Branches and snapshots" instead (one way in at a time, ui-rules §1.2).
 */
export function useSwitcherShown(): boolean {
  const s = useBranches();
  const snapshots = useSnapshots();
  const current = useViewedBranch();
  if (!Array.isArray(s?.branches)) return false;
  return s.branches.length > 1 || !!snapshots?.length || current !== MAIN_BRANCH;
}

export function BranchSwitcher({
  variant = 'header',
  onNavigate,
}: {
  variant?: 'header' | 'drawer';
  onNavigate?: () => void;
}) {
  const s = useBranches();
  const snapshots = useSnapshots();
  const shown = useSwitcherShown();
  const navigate = useNavigate();
  const goTo = useGoToBranch();
  const current = useViewedBranch();
  // Story 29.9 — a user with a workspace views it by default; main is read only for them
  // (review 29.9: from the session, also while the workspace is being opened or couldn't be).
  const workspace = useMyWorkspace();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (!shown || !Array.isArray(s?.branches)) return null;
  const onMain = current === MAIN_BRANCH;
  const onSnapshot = isSnapshotName(current);
  const info = s.branches.find((b) => b.name === current);
  const snap = onSnapshot ? snapshots?.find((x) => x.name === current) : undefined;

  const pick = (name: string) => {
    setAnchor(null);
    onNavigate?.();
    if (name !== current) goTo(name);
  };
  // The five newest, and the one viewed if it is older.
  const listed = (snapshots ?? []).filter((x, i) => i < 5 || x.name === current);
  const onWorkspace = workspace !== null && current === workspace;
  // Review 29.9 — someone else's workspace by its title (names first; the name stays in History).
  const otherWorkspace = !onWorkspace && info?.kind === 'work';
  const shownName = onSnapshot ? (snap?.title ?? snapshotSlugOf(current)) : onWorkspace ? 'Your workspace' : otherWorkspace ? info?.title || UNTITLED_WORKSPACE : current;

  const label = onMain
    ? `Branch main (${workspace ? 'read only for you' : 'your research'}). Switch branch or snapshot`
    : onWorkspace
      ? `Your workspace, ${info ? branchMeta(info) : 'where your changes go'}: reviewed before it reaches main. Switch branch or snapshot`
    : onSnapshot
      ? `Snapshot ${shownName}${snap && snapshotDate(snap.created_at) ? ` of ${snapshotDate(snap.created_at)}` : ''}: read only. Switch branch or snapshot`
      : otherWorkspace
        ? `Workspace ${shownName}${info ? `, ${branchMeta(info)}` : ''}: changes here don’t affect main. Switch branch or snapshot`
      : `Branch ${current}${info ? `, ${branchMeta(info)}` : ''}: changes here don’t affect main. Switch branch or snapshot`;
  const rowLabel = (b: BranchInfo) => (workspace !== null && b.name === workspace ? 'Your workspace' : b.kind === 'work' ? b.title || UNTITLED_WORKSPACE : b.name);
  return (
    <>
      <button
        type="button"
        className={`sh-branch sh-branch-${variant}${onMain ? '' : ' is-off-main'}`}
        aria-label={label}
        title={
          onMain
            ? 'Viewing main, your research'
            : onWorkspace
              ? 'Viewing your workspace: the owner reviews it before it reaches main'
              : onSnapshot
              ? `Viewing snapshot ${shownName}: read only`
              : otherWorkspace
                ? `Viewing the workspace ${shownName}: changes here don’t affect main`
              : `Viewing branch ${current}: changes here don’t affect main`
        }
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        data-testid="branch-switcher"
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        <Icon name={onSnapshot ? 'history' : info?.kind === 'hypo' ? 'lightbulb' : info?.kind === 'work' || onWorkspace ? 'person' : 'call_split'} />
        <span className="sh-branch-l">
          {variant === 'drawer' ? (
            <>
              {onSnapshot ? 'Snapshot ' : onWorkspace ? '' : otherWorkspace ? 'Workspace ' : 'Branch '}
              <b>{shownName}</b>
              {onSnapshot && snap && snapshotDate(snap.created_at) ? ` · ${snapshotDate(snap.created_at)}` : info && !onMain ? ` · ${branchMeta(info)}` : ''}
            </>
          ) : (
            shownName
          )}
        </span>
        <span className="material-symbols-rounded" aria-hidden="true">
          expand_more
        </span>
      </button>
      <Menu
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
        slotProps={{ list: { 'aria-label': 'Branch or snapshot' } }}
      >
        <ListSubheader className="sh-menu-h">Branch</ListSubheader>
        {s.branches.map((b) => (
          <MenuItem
            key={b.name}
            role="menuitemradio"
            aria-checked={b.name === current}
            selected={b.name === current}
            onClick={() => pick(b.name)}
          >
            <span className="material-symbols-rounded sh-menu-i" aria-hidden="true">
              {b.name === current ? 'radio_button_checked' : 'radio_button_unchecked'}
            </span>
            <span style={{ flex: 1, fontWeight: b.name === current ? 600 : undefined }}>
              {rowLabel(b)}
            </span>
            <span className="sh-branch-meta">{branchMeta(b, workspace)}</span>
          </MenuItem>
        ))}
        {listed.length > 0 && <ListSubheader className="sh-menu-h">Snapshot</ListSubheader>}
        {listed.map((x) => (
          <MenuItem
            key={x.name}
            role="menuitemradio"
            aria-checked={x.name === current}
            selected={x.name === current}
            onClick={() => pick(x.name)}
            data-testid={`switcher-snapshot-${x.slug}`}
          >
            <Icon name={x.name === current ? 'radio_button_checked' : 'radio_button_unchecked'} className="sh-menu-i" />
            <span className="sh-menu-snap" style={{ flex: 1, fontWeight: x.name === current ? 600 : undefined }}>
              {x.title}
            </span>
            <span className="sh-branch-meta">{snapshotDate(x.created_at) || 'no date'}</span>
          </MenuItem>
        ))}
        <Divider />
        <MenuItem
          onClick={() => {
            setAnchor(null);
            onNavigate?.();
            navigate('/history');
          }}
        >
          <Icon name="history" className="sh-menu-i" />
          Branches and snapshots…
        </MenuItem>
      </Menu>
    </>
  );
}
