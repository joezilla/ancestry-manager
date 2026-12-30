import { Divider, ListSubheader, Menu, MenuItem } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { MAIN_BRANCH, getBranches, switchBranch, type BranchInfo } from '../api/branches';
import { ApiError } from '../api/types';
import { branchesKey } from '../features/settings/BranchPanel';
import { useToastStore } from '../features/smart-groups';

/** The branch's line in the menu: main holds the research; others say how far they've moved from it. */
function branchMeta(b: BranchInfo): string {
  if (b.name === MAIN_BRANCH) return 'your research';
  return b.ahead ? `${b.ahead} change${b.ahead === 1 ? '' : 's'}` : 'no changes';
}

/** The data repo's branches (local mode only): null while unknown, on the Docker server (409) or when not allowed (403). */
export function useBranches() {
  const q = useQuery({
    queryKey: branchesKey,
    queryFn: ({ signal }) => getBranches({ signal }),
    retry: false,
    staleTime: 30_000,
  });
  return q.isError ? null : (q.data?.data ?? null);
}

/**
 * Rootline 2.0, Story 32.2 — the header slot after the logo (it replaces the
 * "Family research" stub): which branch of the data repo the app works on,
 * and a quick switch. Creating and discarding branches stay in Settings
 * (Story 31.2). Amber while not on main, so experiments are never mistaken
 * for the research.
 */
export function BranchSwitcher({
  variant = 'header',
  onNavigate,
}: {
  variant?: 'header' | 'drawer';
  onNavigate?: () => void;
}) {
  const s = useBranches();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  if (!s?.current) return null;
  const current = s.current;
  const onMain = current === MAIN_BRANCH;
  const info = s.branches.find((b) => b.name === current);

  const pick = async (name: string) => {
    setAnchor(null);
    if (name === current) return;
    setBusy(true);
    try {
      await switchBranch(name);
      // Every page shows the other branch's records: drop all cached data and refetch what is on screen.
      await qc.resetQueries();
    } catch (e) {
      const detail = e instanceof ApiError ? (e.problem.detail ?? e.message) : (e as Error).message;
      useToastStore
        .getState()
        .push(`Couldn’t switch to ${name}: ${detail || 'the server refused'}`);
    } finally {
      setBusy(false);
    }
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
            ? 'Working on main, your research'
            : `Working on branch ${current}: changes here don’t affect main`
        }
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        disabled={busy}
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
        slotProps={{ list: { 'aria-label': 'Data repo branch' } }}
      >
        <ListSubheader className="sh-menu-h">Data repo branch</ListSubheader>
        {s.branches.map((b) => (
          <MenuItem
            key={b.name}
            role="menuitemradio"
            aria-checked={b.name === current}
            selected={b.name === current}
            onClick={() => void pick(b.name)}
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
          New branch or discard changes…
        </MenuItem>
      </Menu>
    </>
  );
}
