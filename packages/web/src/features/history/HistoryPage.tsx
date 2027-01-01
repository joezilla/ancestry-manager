import { Alert, Box, Button, ButtonBase, Drawer, IconButton, Menu, MenuItem, Skeleton, TextField, Tooltip, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { MAIN_BRANCH, branchesKey, createBranch, discardBranch, getBranches, getMerges, mergesKey, undoMerge, updateBranchFromMain, type BranchInfo, type MergeInfo, type MergeResult } from '../../api/branches';
import { ApiError } from '../../api';
import { dropQueryClient, queryClient as mainQueryClient } from '../../api/query-client';
import {
  createSnapshot,
  deleteSnapshot,
  getSnapshotChanges,
  snapshotDate,
  isSnapshotName,
  snapshotsKey,
  useSnapshotsResult,
  type SnapshotChanges,
  type SnapshotInfo,
} from '../../api/snapshots';
import { getBranchChanges, type BranchChanges, type EntityChange } from '../../api/diff';
import { useCanOnMain } from '../../auth/use-can';
import { useSession } from '../../auth/session-store';
import { useViewedBranch } from '../../branch/branch-store';
import { useGoToBranch } from '../../branch/use-branch-navigation';
import { ConfirmDeleteDialog, Icon, IdCopy, ProblemDetailsDisplay, unknownLabel } from '../../ui';
import { useUrlParams } from '../../ui/useUrlState';
import { copyText } from '../../ui/copy-text';
import { useToastStore } from '../smart-groups';
import { LibIcon, PanelRow } from '../albums/AlbumsPanel';
import { SheetHandle } from '../albums/FilterPopover';
import { AddFab, TitleBar, type Head } from '../collections/CollectionsPage';
import { CompareDialog } from './CompareDialog';
import { MergeDialog, NewBranchDialog, NewSnapshotDialog, ReasonDialog } from './HistoryDialogs';

/**
 * Story 29.2 — Branches and snapshots, in the Sources and Albums layout (the
 * approved mockup): a hideable History column on the left (main, all
 * snapshots, your branches, your snapshots) and on the right all snapshots by
 * year, one snapshot (what changed on main since, View it read only), or one
 * branch (what it changed, View it, Discard). Phones get the column as a sheet
 * from the title and the main action as a button at the bottom right.
 *
 * URL: /history (all snapshots), ?snapshot=<slug>, ?branch_name=<name>
 * (push; the viewed branch stays the `branch` parameter, ui-rules §2.1).
 * The screen reads main's refs, so it shows the same on any viewed branch.
 */

const PANEL_KEY = 'rootline.history.panelHidden';
export const HISTORY_PANEL_WIDTH = 280;

type View = { kind: 'all' } | { kind: 'snapshot'; slug: string } | { kind: 'branch'; name: string };

/**
 * "by you", "by Claude": who took it, in words; null when nobody is recorded
 * (a tag made by hand). An agent is never "you": in local mode its
 * `created_by` is `owner`, so it reads "by an agent" (review 29.2).
 */
function byLine(s: SnapshotInfo, me: string | null): string | null {
  if (s.provenance_kind === 'agent') return s.created_by && s.created_by !== 'owner' ? `by ${s.created_by}` : 'by an agent';
  if (!s.created_by) return null;
  if (s.created_by === me || (me === null && s.created_by === 'owner')) return 'by you';
  return `by ${s.created_by}`;
}

/** The parts that are there, joined with a middle dot. */
const dotted = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');

const branchLine = (b: BranchInfo) =>
  b.name === MAIN_BRANCH
    ? 'Your research'
    : (b.ahead ? `${b.ahead} change${b.ahead === 1 ? '' : 's'} of its own` : 'No changes of its own') + (b.behind ? ` · main has ${b.behind} newer` : '');

/** Story 29.5 — a branch's name for people: its title, else the branch name. */
const branchTitle = (b: BranchInfo) => b.title || b.name;

/** Is `by` the person using the app ("owner" in local mode)? */
const isMe = (by: string | null | undefined, me: string | null) => !!by && (by === me || (me === null && by === 'owner'));

/** Review 29.5 — your own branch: the server's answer (`yours`), else the opener's name. */
const isYours = (b: BranchInfo, me: string | null) => b.yours ?? isMe(b.opened_by, me);

/**
 * Story 29.5 (ADR-P6 decision 7) — Discard is offered with approve, or with
 * write on your own branch (review 29.5: "your own" as the server decided it).
 * No web role has write without approve today; tokens and later roles may.
 */
export function mayDiscardBranch(b: BranchInfo, me: string | null, can: { approve: boolean; write: boolean }): boolean {
  return b.name !== MAIN_BRANCH && (can.approve || (can.write && isYours(b, me)));
}

/**
 * Story 29.5 — whose branch it is, in words (ADR-P6 decision 14): "Claude's
 * branch" for an agent's (an agent in local mode is "an agent"), "opened by
 * you" or "opened by Anna" for the others; null when nobody is recorded.
 */
function whoseLine(b: BranchInfo, me: string | null): string | null {
  if (b.name === MAIN_BRANCH || !b.opened_by) return null;
  if (b.kind === 'ai') return b.opened_by === 'owner' ? 'An agent’s branch' : `${b.opened_by}’s branch`;
  return isYours(b, me) ? 'Opened by you' : `Opened by ${b.opened_by}`;
}

/** The year it was taken, or null when it has no date (grouped as "No date"). */
const yearOf = (iso: string): number | null => {
  const y = iso ? new Date(iso).getFullYear() : Number.NaN;
  return Number.isNaN(y) ? null : y;
};
const dayOf = (iso: string) => snapshotDate(iso).replace(/\s\d{4}$/, '');

export function HistoryPage() {
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('sm'));
  const url = useUrlParams();
  const qc = useQueryClient();
  // Review 29.2 — main-only actions: the role decides, not the viewed branch (they work while a snapshot is viewed).
  const canWrite = useCanOnMain('write');
  const me = useSession((s) => s.user?.username ?? null);
  const { list: snapshots, error: snapshotsError } = useSnapshotsResult();
  const branchesQ = useQuery({ queryKey: branchesKey, queryFn: ({ signal }) => getBranches({ signal }), retry: false, staleTime: 30_000 });
  const branches = branchesQ.data?.data?.branches ?? [];
  const viewed = useViewedBranch();
  const goTo = useGoToBranch();
  // Review 29.2 — a new snapshot is of what the tab views: a branch, else main (never of a snapshot).
  const snapshotAt = viewed !== MAIN_BRANCH && !isSnapshotName(viewed) ? viewed : null;

  const snapParam = url.get('snapshot');
  const branchParam = url.get('branch_name');
  const view: View = snapParam ? { kind: 'snapshot', slug: snapParam } : branchParam ? { kind: 'branch', name: branchParam } : { kind: 'all' };

  const [panelHidden, setPanelHidden] = useState(() => {
    try {
      return window.localStorage.getItem(PANEL_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [sheetOpen, setSheetOpen] = useState(false);
  const panelOpen = wide ? !panelHidden : sheetOpen;
  const togglePanel = () => {
    if (!wide) return setSheetOpen((o) => !o);
    setPanelHidden((h) => {
      try {
        window.localStorage.setItem(PANEL_KEY, h ? '0' : '1');
      } catch {
        // private mode: just not remembered
      }
      return !h;
    });
  };
  const toggle = (
    <Tooltip title={panelOpen ? 'Hide the history panel' : 'Show the history panel'}>
      <IconButton aria-label={panelOpen ? 'Hide the history panel' : 'Show the history panel'} aria-expanded={panelOpen} aria-controls="history-panel" onClick={togglePanel} data-testid="history-panel-toggle" sx={{ color: panelOpen && wide ? 'var(--accent)' : 'var(--fg-1)' }}>
        <Icon name={panelOpen ? 'left_panel_close' : 'left_panel_open'} />
      </IconButton>
    </Tooltip>
  );
  const head: Head = { phone: !wide, toggle: wide ? toggle : null, openList: () => setSheetOpen(true), listOpen: sheetOpen };

  const [making, setMaking] = useState<'snapshot' | 'branch' | null>(null);
  const open = (patch: Record<string, string | null>) => {
    url.set({ snapshot: null, branch_name: null, ...patch }, 'push');
    if (!wide) setSheetOpen(false);
  };

  const panel = (
    <Box component="nav" aria-label="Branches and snapshots" sx={{ width: wide ? HISTORY_PANEL_WIDTH : '100%', boxSizing: 'border-box', px: 1.25, pt: 1.5, pb: 3, display: 'flex', flexDirection: 'column', gap: 0.25 }} data-testid="history-panel">
      <Typography component="h2" sx={{ px: 1.25, pt: 1, pb: 0.75, fontSize: 16, fontWeight: 600 }}>
        History
      </Typography>
      <PanelRow to="/history?branch_name=main" selected={view.kind === 'branch' && view.name === MAIN_BRANCH} thumb={<LibIcon name="account_tree" on={view.kind === 'branch' && view.name === MAIN_BRANCH} />} title="main" sub="Your research" onClick={() => !wide && setSheetOpen(false)} testId="history-main" />
      <PanelRow to="/history" selected={view.kind === 'all'} thumb={<LibIcon name="history" on={view.kind === 'all'} />} title="All snapshots" sub={snapshotCount(snapshots?.length ?? 0)} onClick={() => !wide && setSheetOpen(false)} testId="history-all" />
      <GroupHead title="Branches" addLabel={canWrite ? 'New branch' : null} onAdd={() => setMaking('branch')} testId="history-new-branch" />
      {branches
        .filter((b) => b.name !== MAIN_BRANCH)
        .map((b) => (
          <PanelRow
            key={b.name}
            to={`/history?branch_name=${encodeURIComponent(b.name)}`}
            selected={view.kind === 'branch' && view.name === b.name}
            thumb={<TileIcon name={b.kind === 'ai' ? 'smart_toy' : 'call_split'} tone="primary" />}
            title={branchTitle(b)}
            sub={dotted(b.review?.requested && 'Review requested', whoseLine(b, me), branchLine(b))}
            onClick={() => !wide && setSheetOpen(false)}
            testId={`history-branch-${b.name}`}
          />
        ))}
      {branches.length <= 1 && <Empty>No other branches.</Empty>}
      <GroupHead title="Snapshots" addLabel={canWrite ? 'New snapshot' : null} onAdd={() => setMaking('snapshot')} testId="history-new-snapshot" />
      {(snapshots ?? []).map((s) => (
        <PanelRow
          key={s.slug}
          to={`/history?snapshot=${encodeURIComponent(s.slug)}`}
          selected={view.kind === 'snapshot' && view.slug === s.slug}
          thumb={<DateTile iso={s.created_at} />}
          title={s.title}
          sub={dotted(snapshotDate(s.created_at) || 'No date', byLine(s, me))}
          onClick={() => !wide && setSheetOpen(false)}
          testId={`history-snapshot-${s.slug}`}
        />
      ))}
      {snapshots?.length === 0 && <Empty>No snapshots yet.</Empty>}
    </Box>
  );

  let content: ReactNode;
  if (!snapshots && snapshotsError != null && view.kind !== 'branch') {
    // Review 29.2 — the list failed: say so (no endless skeleton, no false "No snapshots yet").
    content = (
      <Box sx={{ p: 2.5 }} data-testid="history-snapshots-error">
        <ProblemDetailsDisplay error={snapshotsError} />
      </Box>
    );
  } else if (!snapshots && !branchesQ.isError && view.kind !== 'branch') {
    content = <Skeleton variant="rectangular" height={320} sx={{ m: 2.5, borderRadius: 'var(--radius-lg)' }} />;
  } else if (view.kind === 'snapshot') {
    const list = snapshots ?? [];
    const at = list.findIndex((s) => s.slug === view.slug);
    content =
      at < 0 ? (
        <NotFound what="Snapshot" onBack={() => open({})} />
      ) : (
        <SnapshotDetail
          key={view.slug}
          s={list[at]!}
          me={me}
          pos={`${at + 1} of ${list.length}`}
          newer={at > 0}
          older={at < list.length - 1}
          onStep={(d) => {
            const next = list[at + d];
            if (next) url.set({ snapshot: next.slug }, 'replace');
          }}
          onBack={() => open({})}
          onView={() => goTo(list[at]!.name, '/people')}
          onDeleted={async () => {
            const name = list[at]!.name;
            // One navigation: back to the list, and off the snapshot if this tab was viewing it.
            if (viewed === name) goTo(MAIN_BRANCH, '/history');
            else open({});
            await qc.invalidateQueries({ queryKey: snapshotsKey });
            setTimeout(() => dropQueryClient(name), 0);
          }}
        />
      );
  } else if (view.kind === 'branch') {
    const b = branches.find((x) => x.name === view.name);
    content = !b ? (
      branchesQ.isLoading ? <Skeleton variant="rectangular" height={240} sx={{ m: 2.5 }} /> : <NotFound what="Branch" onBack={() => open({})} />
    ) : (
      <BranchDetail
        key={b.name}
        b={b}
        me={me}
        viewing={viewed === b.name}
        onBack={() => open({})}
        onView={() => goTo(b.name, '/people')}
        onDiscarded={async () => {
          if (viewed === b.name) goTo(MAIN_BRANCH, '/history');
          else open({});
          await qc.invalidateQueries({ queryKey: branchesKey });
          setTimeout(() => dropQueryClient(b.name), 0);
        }}
        onMerged={async (res) => {
          useToastStore.getState().push(`“${branchTitle(b)}” merged into main`);
          // Review 29.6 — main's records changed: every query of main's cache is out of date.
          await Promise.all([qc.invalidateQueries({ queryKey: branchesKey }), qc.invalidateQueries({ queryKey: mergesKey }), mainQueryClient.invalidateQueries()]);
          if (res.branch_deleted) {
            if (viewed === b.name) goTo(MAIN_BRANCH, '/history?branch_name=main');
            else open({ branch_name: MAIN_BRANCH });
            setTimeout(() => dropQueryClient(b.name), 0);
          }
        }}
      />
    );
  } else {
    content = <AllSnapshots list={snapshots ?? []} me={me} head={head} canWrite={canWrite} onNew={() => setMaking('snapshot')} onOpen={(slug) => open({ snapshot: slug })} />;
  }

  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'stretch', position: 'relative' }} data-testid="history-page">
      {wide ? (
        <Box
          component="aside"
          id="history-panel"
          aria-label="History panel"
          sx={{
            flexShrink: 0,
            width: panelOpen ? HISTORY_PANEL_WIDTH : 0,
            visibility: panelOpen ? 'visible' : 'hidden',
            overflowX: 'hidden',
            overflowY: 'auto',
            backgroundColor: 'var(--surface)',
            borderRight: '1px solid var(--border-1)',
            transition: 'width 240ms cubic-bezier(0.2, 0, 0, 1), visibility 240ms',
            '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
          }}
        >
          {panel}
        </Box>
      ) : (
        <Drawer
          anchor="bottom"
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          slotProps={{ paper: { id: 'history-panel', 'aria-label': 'Choose a branch or snapshot', sx: { maxHeight: '90dvh', borderRadius: '24px 24px 0 0', backgroundColor: 'var(--surface)', pb: 'env(safe-area-inset-bottom)' } } }}
        >
          <SheetHandle />
          {panel}
        </Drawer>
      )}
      <Box component="main" sx={{ flex: 1, minWidth: 0, overflowY: 'auto' }}>
        {branchesQ.isError && (
          <Box sx={{ p: 2.5 }}>
            <ProblemDetailsDisplay error={branchesQ.error} />
          </Box>
        )}
        {view.kind !== 'all' && !wide && (
          <Box sx={{ px: 1, pt: 1 }}>
            <Button onClick={() => setSheetOpen(true)} startIcon={<Icon name="unfold_more" />} data-testid="history-open-sheet">
              Branches and snapshots
            </Button>
          </Box>
        )}
        {content}
      </Box>
      {making === 'snapshot' && (
        <NewSnapshotDialog
          onClose={() => setMaking(null)}
          at={snapshotAt}
          onSubmit={async (title, reasoning) => {
            const res = await createSnapshot(title, reasoning, snapshotAt ?? undefined);
            await qc.invalidateQueries({ queryKey: snapshotsKey });
            // Review 29.2 — a repeat keeps the first snapshot and its reason: say so.
            useToastStore
              .getState()
              .push(res.data.status === 'exists' ? `“${res.data.title}” already keeps this point; its first reason was kept` : `Snapshot “${res.data.title}” taken`);
            url.set({ snapshot: res.data.slug, branch_name: null }, 'push');
          }}
        />
      )}
      {making === 'branch' && (
        <NewBranchDialog
          onClose={() => setMaking(null)}
          onSubmit={async (name) => {
            await createBranch(name);
            await qc.invalidateQueries({ queryKey: branchesKey });
            goTo(name, '/people');
          }}
        />
      )}
    </Box>
  );
}

const snapshotCount = (n: number) => `${n} snapshot${n === 1 ? '' : 's'}`;

function GroupHead({ title, addLabel, onAdd, testId }: { title: string; addLabel: string | null; onAdd: () => void; testId: string }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', mt: 2, pl: 1.25, minHeight: 44 }}>
      <Typography component="h2" sx={{ flex: 1, fontSize: 16, fontWeight: 600 }}>
        {title}
      </Typography>
      {addLabel && (
        <Tooltip title={addLabel}>
          <IconButton aria-label={addLabel} onClick={onAdd} data-testid={testId}>
            <Icon name="add" />
          </IconButton>
        </Tooltip>
      )}
    </Box>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <Typography variant="body2" sx={{ px: 1.25, py: 1, color: 'var(--fg-3)' }}>
      {children}
    </Typography>
  );
}

function TileIcon({ name, tone }: { name: string; tone: 'primary' }) {
  return (
    <Box sx={{ width: '100%', height: '100%', backgroundColor: tone === 'primary' ? 'var(--accent-bg)' : 'var(--surface-variant)', display: 'grid', placeItems: 'center' }}>
      <Icon name={name} style={{ color: 'var(--accent)' }} />
    </Box>
  );
}

/** The snapshot's day as its tile ("31\nDec"), amber like the switcher off main (semantic tokens, patterns.md); no date: the history icon. */
function DateTile({ iso }: { iso: string }) {
  const [day, month] = dayOf(iso).split(' ');
  if (!day) {
    return (
      <Box aria-hidden="true" sx={{ width: '100%', height: '100%', backgroundColor: 'var(--warning-container)', color: 'var(--fg-2)', display: 'grid', placeItems: 'center' }}>
        <Icon name="history" />
      </Box>
    );
  }
  return (
    <Box aria-hidden="true" sx={{ width: '100%', height: '100%', backgroundColor: 'var(--warning-container)', color: 'var(--fg-1)', fontFamily: 'var(--font-mono)', fontSize: 11, lineHeight: 1.15, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
      <span>{day}</span>
      <span>{month}</span>
    </Box>
  );
}

function NotFound({ what, onBack }: { what: string; onBack: () => void }) {
  return (
    <Box sx={{ p: 3 }}>
      <Typography component="h1" variant="h5" gutterBottom>
        {what} not found
      </Typography>
      <Button onClick={onBack}>All snapshots</Button>
    </Box>
  );
}

function AllSnapshots({ list, me, head, canWrite, onNew, onOpen }: { list: SnapshotInfo[]; me: string | null; head: Head; canWrite: boolean; onNew: () => void; onOpen: (slug: string) => void }) {
  const years: { year: number | null; items: SnapshotInfo[] }[] = [];
  for (const s of list) {
    const y = yearOf(s.created_at);
    const have = years.find((g) => g.year === y);
    if (have) have.items.push(s);
    else years.push({ year: y, items: [s] });
  }
  const newestDate = list[0] ? snapshotDate(list[0].created_at) : '';
  return (
    <>
      <TitleBar
        head={head}
        title="All snapshots"
        titleTestId="history-title-button"
        meta={list.length ? dotted(`${snapshotCount(list.length)} of main`, newestDate && `newest ${newestDate}`) : 'No snapshots of main yet'}
        filterButton={null}
        actions={
          canWrite && !head.phone ? (
            <Button variant="contained" startIcon={<Icon name="add" />} onClick={onNew} data-testid="history-new-snapshot-button">
              New snapshot
            </Button>
          ) : null
        }
      />
      {list.length === 0 ? (
        <Box sx={{ px: 3, py: 6, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, textAlign: 'center' }}>
          <Icon name="history" style={{ fontSize: 36, color: 'var(--fg-3)' }} />
          <Typography sx={{ fontWeight: 600 }}>No snapshots yet</Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', maxWidth: 420 }}>
            A snapshot keeps main exactly as it is now, before a large import or a risky change. You can open it later, read only, and compare any record with today.
          </Typography>
        </Box>
      ) : (
        <Box sx={{ px: { xs: 0.5, sm: 1 }, pb: head.phone ? 12 : 5 }} data-testid="snapshot-list">
          {years.map((g) => (
            <Box component="section" key={g.year ?? 'none'} aria-label={g.year === null ? 'No date' : String(g.year)}>
              <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.25, px: 1.5, pt: 1.75, pb: 0.75, borderBottom: '1px solid var(--border-2)' }}>
                <Typography component="h2" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 28, lineHeight: 1.15 }}>
                  {g.year ?? 'No date'}
                </Typography>
                <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
                  {snapshotCount(g.items.length)}
                </Typography>
              </Box>
              {g.items.map((s) => (
                <ButtonBase
                  key={s.slug}
                  onClick={() => onOpen(s.slug)}
                  data-testid={`snapshot-row-${s.slug}`}
                  sx={{ width: '100%', display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-start', textAlign: 'left', gap: { xs: 1.25, sm: 1.75 }, p: 1.5, borderRadius: 'var(--radius-md)', color: 'var(--fg-1)', '&:hover': { backgroundColor: 'var(--neutral-96)' }, '&.Mui-focusVisible': { outline: '2px solid var(--ring)', outlineOffset: -2 } }}
                >
                  <Box component="span" sx={{ flex: '0 0 56px', fontFamily: 'var(--font-mono)', fontSize: 13, lineHeight: 1.7, color: 'var(--fg-3)' }}>
                    {dayOf(s.created_at)}
                  </Box>
                  <Box component="span" sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                    <Box component="span" sx={{ fontSize: 15, fontWeight: 600, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                      {s.title}
                    </Box>
                    <Box component="span" sx={{ fontSize: 14, lineHeight: 1.5, color: 'var(--fg-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {dotted(byLine(s, me), s.reasoning?.split('\n')[0])}
                    </Box>
                  </Box>
                  {s.provenance_kind === 'agent' && (
                    <Box component="span" role="img" aria-label="Taken by an agent" title="Taken by an agent" sx={{ flexShrink: 0, display: 'flex', color: 'var(--fg-3)', minHeight: 24, alignItems: 'center' }}>
                      <Icon name="smart_toy" style={{ fontSize: 18 }} />
                    </Box>
                  )}
                </ButtonBase>
              ))}
            </Box>
          ))}
        </Box>
      )}
      {canWrite && head.phone && <AddFab label="New snapshot" onClick={onNew} testId="history-fab" />}
    </>
  );
}

/** The reader's top line: back, n of m, earlier and later, more. */
function ReaderBar({ backLabel, onBack, pos, onStep, newer = true, older = true, more }: { backLabel: string; onBack: () => void; pos?: string; onStep?: (d: number) => void; newer?: boolean; older?: boolean; more?: ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
      <Button onClick={onBack} startIcon={<Icon name="chevron_left" />} sx={{ minWidth: 0, pl: 0.5 }} data-testid="history-back">
        {backLabel}
      </Button>
      <Box sx={{ flex: 1 }} />
      {pos && (
        <Typography variant="body2" sx={{ color: 'var(--fg-3)', whiteSpace: 'nowrap' }}>
          {pos}
        </Typography>
      )}
      {onStep && (
        <>
          {/* The span keeps the tooltip working on a disabled button. */}
          <Tooltip title="Newer snapshot">
            <span>
              <IconButton aria-label="Newer snapshot" onClick={() => onStep(-1)} disabled={!newer} data-testid="history-newer">
                <Icon name="chevron_left" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Older snapshot">
            <span>
              <IconButton aria-label="Older snapshot" onClick={() => onStep(1)} disabled={!older} data-testid="history-older">
                <Icon name="chevron_right" />
              </IconButton>
            </span>
          </Tooltip>
        </>
      )}
      {more}
    </Box>
  );
}

function MoreMenu({ label, items }: { label: string; items: { label: string; icon: string; run: () => void; testId: string }[] }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (!items.length) return null;
  return (
    <>
      <Tooltip title={label}>
        <IconButton aria-label={label} aria-haspopup="menu" aria-expanded={anchor !== null} onClick={(e) => setAnchor(e.currentTarget)} data-testid="history-more">
          <Icon name="more_horiz" />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
        {items.map((it) => (
          <MenuItem
            key={it.label}
            onClick={() => {
              setAnchor(null);
              it.run();
            }}
            data-testid={it.testId}
          >
            <Icon name={it.icon} className="sh-menu-i" />
            {it.label}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

const TYPE_ICON: Record<string, string> = { person: 'person', source: 'description', place: 'location_on', artifact: 'inventory_2', album: 'photo_album', photo: 'image', collection: 'collections_bookmark', event: 'event', attachment: 'attach_file' };
const KIND_WORD: Record<string, string> = { added: 'Added', deleted: 'Deleted', modified: 'Changed', moved: 'Moved' };

function changeLine(c: EntityChange): string {
  const word = KIND_WORD[c.change] ?? 'Changed';
  if (c.change !== 'modified' || !c.fields.length) return word;
  return `${word}: ${c.fields.length} field${c.fields.length === 1 ? '' : 's'}${c.body ? ' and the text' : ''}`;
}

/** A diff page's records, each opening the compare dialog; "Show more" loads the next page. */
function ChangeList({
  heading,
  queryKey,
  load,
  empty,
  onCompare,
}: {
  heading: string;
  queryKey: unknown[];
  load: (cursor: string | undefined, signal: AbortSignal) => Promise<SnapshotChanges | BranchChanges>;
  empty: string;
  onCompare: (c: EntityChange, name: string) => void;
}) {
  const first = useQuery({ queryKey, queryFn: ({ signal }) => load(undefined, signal), retry: false });
  // Review 29.2 — "Show more" pages belong to one first page: a refetch or another key starts over.
  const stamp = `${JSON.stringify(queryKey)}@${first.dataUpdatedAt}`;
  const [extra, setExtra] = useState<{ stamp: string; pages: (SnapshotChanges | BranchChanges)[] }>({ stamp: '', pages: [] });
  const [moreState, setMore] = useState<{ stamp: string; busy: boolean; error: unknown }>({ stamp: '', busy: false, error: null });
  const pages = extra.stamp === stamp ? extra.pages : [];
  const more = moreState.stamp === stamp ? moreState : { busy: false, error: null };
  const all = first.data ? [first.data, ...pages] : [];
  const changes = all.flatMap((p) => p.changes);
  const names = Object.assign({}, ...all.map((p) => p.names)) as Record<string, string>;
  const next = all.length ? all[all.length - 1]!.next_cursor : null;
  const total = first.data?.summary?.total;
  return (
    <Box component="section" sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Typography component="h2" sx={{ fontSize: 13, fontWeight: 600, color: 'var(--fg-2)' }}>
        {heading}
        {typeof total === 'number' && total > 0 ? ` · ${total}` : ''}
      </Typography>
      {first.isLoading && <Skeleton variant="rectangular" height={120} sx={{ borderRadius: 'var(--radius-md)' }} />}
      {first.isError && <ProblemDetailsDisplay error={first.error} />}
      {first.data && changes.length === 0 && (
        <Typography variant="body2" sx={{ color: 'var(--fg-3)' }} data-testid="history-no-changes">
          {empty}
        </Typography>
      )}
      {changes.length > 0 && (
        <Box sx={{ border: '1px solid var(--border-2)', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface)', overflow: 'hidden' }} data-testid="history-changes">
          {changes.map((c, i) => {
            const name = names[c.id] ?? c.name ?? c.id;
            return (
              <ButtonBase
                key={c.id + i}
                onClick={() => onCompare(c, name)}
                data-testid={`history-change-${c.id}`}
                sx={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'flex-start', textAlign: 'left', gap: 1.5, minHeight: 56, py: 0.75, pl: 2, pr: 1, borderTop: i ? '1px solid var(--border-2)' : 0, color: 'var(--fg-1)', '&:hover': { backgroundColor: 'var(--neutral-96)' }, '&.Mui-focusVisible': { outline: '2px solid var(--ring)', outlineOffset: -2 } }}
              >
                <Icon name={TYPE_ICON[c.type] ?? 'article'} style={{ color: 'var(--fg-3)' }} />
                <Box component="span" sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                  <Box component="span" sx={{ fontSize: 14, fontWeight: 500, overflowWrap: 'anywhere' }}>
                    {name}
                  </Box>
                  <Box component="span" sx={{ fontSize: 12, color: 'var(--fg-3)' }}>
                    {changeLine(c)}
                  </Box>
                </Box>
                <Box component="span" sx={{ color: 'var(--accent)', fontSize: 14, fontWeight: 500, px: 1 }}>
                  Compare
                </Box>
              </ButtonBase>
            );
          })}
        </Box>
      )}
      {more.error != null && <ProblemDetailsDisplay error={more.error} />}
      {next && (
        <Box>
          <Button
            variant="outlined"
            disabled={more.busy}
            onClick={async () => {
              const at = stamp;
              setMore({ stamp: at, busy: true, error: null });
              try {
                const page = await load(next, new AbortController().signal);
                setExtra((e) => (e.stamp === at ? { stamp: at, pages: [...e.pages, page] } : { stamp: at, pages: [page] }));
                setMore({ stamp: at, busy: false, error: null });
              } catch (e) {
                setMore({ stamp: at, busy: false, error: e });
              }
            }}
          >
            Show more
          </Button>
        </Box>
      )}
    </Box>
  );
}

function SnapshotDetail({
  s,
  me,
  pos,
  newer,
  older,
  onStep,
  onBack,
  onView,
  onDeleted,
}: {
  s: SnapshotInfo;
  me: string | null;
  pos: string;
  newer: boolean;
  older: boolean;
  onStep: (d: number) => void;
  onBack: () => void;
  onView: () => void;
  onDeleted: () => Promise<void>;
}) {
  const canSettings = useCanOnMain('settings');
  const [deleting, setDeleting] = useState(false);
  const [comparing, setComparing] = useState<{ id: string } | null>(null);
  const items = [
    {
      label: 'Copy name',
      icon: 'content_copy',
      testId: 'snapshot-copy-name',
      // Review 29.2 — works over plain http too (copyText), says when the browser refused, and names the snapshot by title.
      run: () =>
        void copyText(s.name).then((ok) =>
          useToastStore.getState().push(ok ? `Copied the name of “${s.title}”` : `Could not copy; the name is ${s.name}`),
        ),
    },
    ...(canSettings ? [{ label: 'Delete snapshot', icon: 'delete', testId: 'snapshot-delete', run: () => setDeleting(true) }] : []),
  ];
  return (
    <Box component="article" sx={{ px: { xs: 2, sm: 3 }, pt: 1.5, pb: 6, display: 'flex', flexDirection: 'column', gap: 3, maxWidth: 860 }} data-testid="snapshot-detail">
      <ReaderBar backLabel="All snapshots" onBack={onBack} pos={pos} onStep={onStep} newer={newer} older={older} more={<MoreMenu label="More snapshot actions" items={items} />} />
      <Box>
        <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 'var(--text-headline)', lineHeight: 1.15, letterSpacing: '-0.01em', overflowWrap: 'anywhere' }}>
          {s.title}
        </Typography>
        <Typography variant="body2" sx={{ mt: 0.75, color: 'var(--fg-3)', overflowWrap: 'anywhere' }}>
          {dotted(snapshotDate(s.created_at) || 'No date', byLine(s, me), s.name)}
        </Typography>
      </Box>
      {s.reasoning && <Typography sx={{ maxWidth: 600, fontSize: 17, lineHeight: 1.65, whiteSpace: 'pre-line' }}>{s.reasoning}</Typography>}
      <Box>
        <Button variant="contained" startIcon={<Icon name="visibility" />} onClick={onView} data-testid="snapshot-view">
          View this snapshot
        </Button>
      </Box>
      <ChangeList
        heading="Changed on main since then"
        queryKey={['snapshot-changes', s.slug, s.commit]}
        load={async (cursor, signal) => (await getSnapshotChanges(s.slug, { ...(cursor ? { cursor } : {}), limit: 50 }, { signal })).data}
        empty="Nothing has changed on main since this snapshot."
        onCompare={(c) => setComparing({ id: c.id })}
      />
      {comparing && <CompareDialog id={comparing.id} from={s.name} to={MAIN_BRANCH} fromLabel={s.title} toLabel="main now" columns={{ before: 'Snapshot', after: 'Main now' }} onClose={() => setComparing(null)} />}
      {deleting && (
        <ConfirmDeleteDialog
          title={`Delete the snapshot “${s.title}”?`}
          confirmLabel="Delete snapshot"
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await deleteSnapshot(s.slug);
            setDeleting(false);
            useToastStore.getState().push(`Snapshot “${s.title}” deleted`);
            await onDeleted();
          }}
        >
          The snapshot and its reason are removed; this can’t be undone here. Main and every record in it stay exactly as they are.
        </ConfirmDeleteDialog>
      )}
    </Box>
  );
}

function BranchDetail({
  b,
  me,
  viewing,
  onBack,
  onView,
  onDiscarded,
  onMerged,
}: {
  b: BranchInfo;
  me: string | null;
  viewing: boolean;
  onBack: () => void;
  onView: () => void;
  onDiscarded: () => Promise<void>;
  onMerged: (res: MergeResult) => Promise<void>;
}) {
  const canApprove = useCanOnMain('approve');
  const canWrite = useCanOnMain('write');
  const qc = useQueryClient();
  const [discarding, setDiscarding] = useState(false);
  const [merging, setMerging] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [reasoning, setReasoning] = useState('');
  const [comparing, setComparing] = useState<{ id: string } | null>(null);
  const isMain = b.name === MAIN_BRANCH;
  // Story 29.5 — your own branch with write, anyone's with approve (ADR-P6 decision 7).
  const mayDiscard = mayDiscardBranch(b, me, { approve: canApprove, write: canWrite });
  // Story 29.6 — bring main's newer changes in: like a write on the branch (your own, else approve).
  const update = async () => {
    if (updating) return;
    setUpdating(true);
    try {
      const res = await updateBranchFromMain(b.name);
      useToastStore.getState().push(res.data.status === 'up_to_date' ? 'The branch already has everything on main' : `Brought main’s changes into “${branchTitle(b)}”`);
      await qc.invalidateQueries({ queryKey: branchesKey });
      setTimeout(() => dropQueryClient(b.name), 0);
    } catch (err) {
      const code = err instanceof ApiError ? (err.problem as { code?: string }).code : undefined;
      useToastStore
        .getState()
        .push(code === 'merge_conflicts' ? 'Main and this branch changed the same fields; those records need a decision in the branch review queue first' : err instanceof ApiError ? (err.problem.detail ?? err.message) : 'The branch could not be updated');
    } finally {
      setUpdating(false);
    }
  };
  const items = [
    ...(!isMain && b.behind > 0 && mayDiscard ? [{ label: 'Update from main', icon: 'sync', testId: 'branch-update', run: () => void update() }] : []),
    ...(mayDiscard ? [{ label: 'Discard branch', icon: 'delete', testId: 'branch-discard', run: () => setDiscarding(true) }] : []),
  ];
  const title = branchTitle(b);
  const pending = b.pending_proposals ?? 0;
  return (
    <Box component="article" sx={{ px: { xs: 2, sm: 3 }, pt: 1.5, pb: 6, display: 'flex', flexDirection: 'column', gap: 3, maxWidth: 860 }} data-testid="branch-detail">
      <ReaderBar backLabel="All snapshots" onBack={onBack} more={<MoreMenu label="More branch actions" items={items} />} />
      <Box>
        <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 'var(--text-headline)', lineHeight: 1.15, letterSpacing: '-0.01em', overflowWrap: 'anywhere' }}>
          {title}
        </Typography>
        <Box sx={{ mt: 0.75, display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 0.5 }}>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', overflowWrap: 'anywhere' }} data-testid="branch-meta">
            {dotted(whoseLine(b, me), branchLine(b), viewing && 'viewing now')}
          </Typography>
          {title !== b.name && <IdCopy id={b.name} />}
        </Box>
      </Box>
      {b.review?.requested && (
        <Alert severity="info" icon={<Icon name="rate_review" />} data-testid="branch-review">
          <Box component="span" sx={{ fontWeight: 600 }}>
            Review requested{b.review.by ? ` by ${b.review.by === 'owner' && b.kind === 'ai' ? 'an agent' : b.review.by}` : ''}
          </Box>
          {b.review.summary && (
            <Box component="span" sx={{ display: 'block', whiteSpace: 'pre-line', mt: 0.5 }}>
              {b.review.summary}
            </Box>
          )}
        </Alert>
      )}
      {b.purpose ? (
        <Typography sx={{ maxWidth: 600, fontSize: 17, lineHeight: 1.65, whiteSpace: 'pre-line' }} data-testid="branch-purpose">
          {b.purpose}
        </Typography>
      ) : (
        <Typography sx={{ maxWidth: 600, fontSize: 17, lineHeight: 1.65 }}>
          {isMain
            ? 'main holds your research. Use a branch to try things out or to keep an import apart, and a snapshot to keep a point you may want to return to.'
            : 'Changes on this branch stay here; main is not touched. Discarding it keeps its last state as a tag, so git can bring it back.'}
        </Typography>
      )}
      {pending > 0 && (
        <Alert severity="warning" data-testid="branch-pending">
          {pending} proposal{pending === 1 ? '' : 's'} on this branch still wait{pending === 1 ? 's' : ''} for a decision. Approve or reject {pending === 1 ? 'it' : 'them'} in the Review queue while viewing this branch; a branch is merged into main only when none wait.
        </Alert>
      )}
      {(!viewing || (!isMain && canApprove && pending === 0)) && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {!viewing && (
            <Button variant="contained" startIcon={<Icon name="visibility" />} onClick={onView} data-testid="branch-view">
              {isMain ? 'View main' : 'View this branch'}
            </Button>
          )}
          {!isMain && canApprove && pending === 0 && (
            <Button variant={viewing ? 'contained' : 'outlined'} startIcon={<Icon name="merge" />} onClick={() => setMerging(true)} data-testid="branch-merge">
              Merge into main…
            </Button>
          )}
        </Box>
      )}
      {isMain && <MergesSection />}
      {!isMain && (
        <ChangeList
          heading="What this branch changed"
          queryKey={['branch-changes', b.name, b.ahead]}
          load={async (cursor, signal) => (await getBranchChanges(b.name, { ...(cursor ? { cursor } : {}), limit: 50 }, { signal })).data}
          empty="No changes of its own yet."
          onCompare={(c) => setComparing({ id: c.id })}
        />
      )}
      {comparing && <CompareDialog id={comparing.id} from={MAIN_BRANCH} to={b.name} fromLabel="main" toLabel={title} columns={{ before: 'Main', after: 'Branch' }} onClose={() => setComparing(null)} />}
      {discarding && (
        <ConfirmDeleteDialog
          title={`Discard the branch “${title}”?`}
          confirmLabel="Discard branch"
          onClose={() => (setDiscarding(false), setReasoning(''))}
          onConfirm={async () => {
            if (!reasoning.trim()) throw new Error('Say why the branch is discarded.');
            await discardBranch(b.name, reasoning.trim());
            setDiscarding(false);
            setReasoning('');
            await onDiscarded();
          }}
        >
          <Box>
            Its changes disappear from the app; main is not touched. Its last state is kept as a tag, so it can be brought back with git.
            <TextField
              fullWidth
              multiline
              minRows={2}
              size="small"
              label="Why?"
              value={reasoning}
              onChange={(e) => setReasoning(e.target.value)}
              sx={{ mt: 2 }}
              slotProps={{ htmlInput: { 'data-testid': 'branch-discard-reason' } }}
            />
          </Box>
        </ConfirmDeleteDialog>
      )}
      {merging && <MergeDialog name={b.name} title={title} onClose={() => setMerging(false)} onMerged={onMerged} />}
      {b.behind > 0 && !isMain && (
        <Alert
          severity="info"
          action={
            !isMain && mayDiscard ? (
              <Button color="inherit" onClick={() => void update()} disabled={updating} sx={{ minHeight: 40 }} data-testid="branch-update-inline">
                Update from main
              </Button>
            ) : undefined
          }
        >
          main has {b.behind} newer change{b.behind === 1 ? '' : 's'} this branch doesn’t have.
        </Alert>
      )}
    </Box>
  );
}

/**
 * Story 29.6 (AC12) — main's page: the recent merges, each with who decided,
 * why, and its records; *Undo this entity's merge* per approved record and,
 * in the merge's ⋯ menu, *Revert this merge* (both with a reason).
 */
function MergesSection() {
  const canApprove = useCanOnMain('approve');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: mergesKey, queryFn: async ({ signal }) => (await getMerges({ signal })).data, retry: false, staleTime: 30_000 });
  const [undo, setUndo] = useState<{ m: MergeInfo; id?: string } | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const merges = q.data?.merges ?? [];
  const nameOf = (m: MergeInfo, id: string) => m.names[id] ?? unknownLabel(id);
  return (
    <Box component="section" sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }} data-testid="merges-section">
      <Typography component="h2" sx={{ fontSize: 'var(--text-body-sm)', fontWeight: 600, color: 'var(--fg-2)' }}>
        Merges
      </Typography>
      {q.isLoading && <Skeleton variant="rectangular" height={96} sx={{ borderRadius: 'var(--radius-md)' }} />}
      {q.isError && <ProblemDetailsDisplay error={q.error} />}
      {q.data && merges.length === 0 && (
        <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
          No branch has been merged into main yet.
        </Typography>
      )}
      {merges.map((m) => {
        // Review 29.6 — only records the merge actually changed can be undone.
        const approved = m.decisions.filter((d) => d.decision === 'approve' && !d.unchanged);
        const allUndone = approved.length > 0 && approved.every((d) => m.undone_ids.includes(d.id));
        const all = expanded.has(m.commit);
        const shown = all ? m.decisions : m.decisions.slice(0, 50);
        const items = canApprove && approved.length > 0 && !allUndone ? [{ label: 'Revert this merge', icon: 'undo', testId: `merge-revert-${m.commit.slice(0, 12)}`, run: () => setUndo({ m }) }] : [];
        return (
          <Box key={m.commit} sx={{ border: '1px solid var(--border-2)', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface)', p: 2, display: 'flex', flexDirection: 'column', gap: 1 }} data-testid={`merge-${m.commit.slice(0, 12)}`}>
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
              <Icon name="merge" style={{ color: 'var(--fg-3)', marginTop: 2 }} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{m.title}</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 0.5 }}>
                  <Typography variant="body2" sx={{ color: 'var(--fg-3)', overflowWrap: 'anywhere' }}>
                    {dotted(snapshotDate(m.merged_at) || null, m.decided_by && `decided by ${m.decided_by}`, `${m.decisions.length} record${m.decisions.length === 1 ? '' : 's'}`)}
                  </Typography>
                  <IdCopy id={m.commit} />
                </Box>
              </Box>
              <MoreMenu label="More merge actions" items={items} />
            </Box>
            {m.reasoning && <Typography sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{m.reasoning}</Typography>}
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column' }}>
              {shown.map((d) => {
                const undone = m.undone_ids.includes(d.id);
                return (
                  <Box component="li" key={d.id} sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, minHeight: 40, borderTop: '1px solid var(--border-2)' }}>
                    <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 0.5 }}>
                      <Box component="span" sx={{ fontSize: 'var(--text-body)' }}>
                        {nameOf(m, d.id)}
                      </Box>
                      <Box component="span" sx={{ fontSize: 'var(--text-label)', color: 'var(--fg-3)' }}>
                        {' · '}
                        {undone ? 'Undone' : d.decision === 'approve' ? (d.unchanged ? 'Approved (main had it already)' : 'Approved') : 'Rejected'}
                      </Box>
                      <IdCopy id={d.id} />
                    </Box>
                    {canApprove && d.decision === 'approve' && !d.unchanged && !undone && (
                      <Button onClick={() => setUndo({ m, id: d.id })} sx={{ minHeight: 40 }} data-testid={`merge-undo-${d.id}`}>
                        Undo this entity’s merge
                      </Button>
                    )}
                  </Box>
                );
              })}
            </Box>
            {shown.length < m.decisions.length && (
              <Box>
                <Button onClick={() => setExpanded((s) => new Set(s).add(m.commit))} sx={{ minHeight: 40 }} data-testid={`merge-all-${m.commit.slice(0, 12)}`}>
                  Show all {m.decisions.length} records
                </Button>
              </Box>
            )}
          </Box>
        );
      })}
      {undo && (
        <ReasonDialog
          title={undo.id ? `Undo the merge of “${nameOf(undo.m, undo.id)}”?` : `Revert the merge of “${undo.m.title}”?`}
          label="Why?"
          confirmLabel={undo.id ? 'Undo this entity’s merge' : 'Revert this merge'}
          onClose={() => setUndo(null)}
          onConfirm={async (reason) => {
            await undoMerge(undo.m.commit, reason, undo.id);
            useToastStore.getState().push(undo.id ? 'The record is back as it was before the merge' : 'The merge was reverted');
            // Review 29.6 — main's records changed: refresh main's cache, and the branches' behind counts.
            await Promise.all([qc.invalidateQueries({ queryKey: mergesKey }), qc.invalidateQueries({ queryKey: branchesKey }), mainQueryClient.invalidateQueries()]);
          }}
        >
          {undo.id
            ? 'The record goes back to how it was just before the merge, as a new change on main. If it was changed on main since, or putting it back would break a link to another record, nothing is changed.'
            : 'Every record the merge changed (and not undone yet) goes back to how it was just before it, as a new change on main. If any was changed on main since, nothing is changed.'}
        </ReasonDialog>
      )}
    </Box>
  );
}
