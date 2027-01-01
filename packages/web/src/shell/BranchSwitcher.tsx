import { Divider, ListSubheader, Menu, MenuItem } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from '../ui/useAppNavigate';
import { MAIN_BRANCH, branchesKey, getBranches, type BranchInfo } from '../api/branches';
import { useViewedBranch } from '../branch/branch-store';
import { useGoToBranch } from '../branch/use-branch-navigation';

/** The branch's line in the menu: main holds the research; others say how far they've moved from it. */
function branchMeta(b: BranchInfo): string {
  if (b.name === MAIN_BRANCH) return 'your research';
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
 * and discarding branches stay in Settings. Amber while not on main, so
 * experiments are never mistaken for the research.
 */
export function BranchSwitcher({
  variant = 'header',
  onNavigate,
}: {
  variant?: 'header' | 'drawer';
  onNavigate?: () => void;
}) {
  const s = useBranches();
  const navigate = useNavigate();
  const goTo = useGoToBranch();
  const current = useViewedBranch();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (!Array.isArray(s?.branches)) return null;
  const onMain = current === MAIN_BRANCH;
  const info = s.branches.find((b) => b.name === current);
  // A single branch and viewing it: nothing to switch to (still shown off main).
  if (s.branches.length <= 1 && onMain) return null;

  const pick = (name: string) => {
    setAnchor(null);
    onNavigate?.();
    if (name !== current) goTo(name);
  };

  const label = onMain
    ? `Branch main (your research). Switch branch`
    : `Branch ${current}${info ? `, ${branchMeta(info)}` : ''}: changes here don’t affect main. Switch branch`;
  return (
    <>
      <button
        type="button"
        className={`sh-branch sh-branch-${variant}${onMain ? '' : ' is-off-main'}`}
        aria-label={label}
        title={
          onMain
            ? 'Viewing main, your research'
            : `Viewing branch ${current}: changes here don’t affect main`
        }
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        data-testid="branch-switcher"
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        <span className="material-symbols-rounded" aria-hidden="true">
          call_split
        </span>
        <span className="sh-branch-l">
          {variant === 'drawer' ? (
            <>
              Branch <b>{current}</b>
              {info && !onMain ? ` · ${branchMeta(info)}` : ''}
            </>
          ) : (
            current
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
        slotProps={{ list: { 'aria-label': 'Branch' } }}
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
              {b.name}
            </span>
            <span className="sh-branch-meta">{branchMeta(b)}</span>
          </MenuItem>
        ))}
        <Divider />
        <MenuItem
          onClick={() => {
            setAnchor(null);
            onNavigate?.();
            navigate('/settings');
          }}
        >
          <span className="material-symbols-rounded sh-menu-i" aria-hidden="true">
            settings
          </span>
          New branch or discard…
        </MenuItem>
      </Menu>
    </>
  );
}
