import { Alert, Box, Button, ButtonBase, IconButton, Menu, MenuItem, Skeleton, Tooltip, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  MAIN_BRANCH,
  branchesKey,
  createBranch,
  discardBranch,
  discardedKey,
  getBranches,
  getDiscardedBranches,
  getMerges,
  mergesKey,
  openHypothesis,
  undoMerge,
  type BranchInfo,
  type DiscardedBranch,
  type MergeInfo,
  type MergeResult,
  type UpdateResult,
} from '../../api/branches';
import { branchTitle, changePlaceOf, isHypothesis, isWorkspace, isYours, UNTITLED_HYPOTHESIS, UNTITLED_WORKSPACE, whoseLine, type ChangePlace } from '../../branch/branch-words';
import { ChangeMark } from '../../ui/ChangeMark';
import { PersonPicker } from '../../ui/PersonPicker';
import { dropQueryClient, queryClient as mainQueryClient, refreshQueryClient } from '../../api/query-client';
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
import { CHANGE_STATUSES, getBranchChanges, type BranchChanges, type ChangeStatus, type EntityChange } from '../../api/diff';
import { mayMergeBranch, useCanOnMain } from '../../auth/use-can';
import { useSession } from '../../auth/session-store';
import { useViewedBranch } from '../../branch/branch-store';
import { useGoToBranch } from '../../branch/use-branch-navigation';
import { invalidateBranchChanges } from '../../branch/branch-status';
import { ConfirmDeleteDialog, ConfirmDialog, Icon, IdCopy, ProblemDetailsDisplay, unknownLabel } from '../../ui';
import { useUrlParams } from '../../ui/useUrlState';
import { copyText } from '../../ui/copy-text';
import { useToastStore } from '../smart-groups';
import { LibIcon, PanelRow } from '../../ui/PanelRow';
import { PanelToggle, SidePanelLayout, useSidePanel } from '../../ui/side-panel';
import { AddFab, TitleBar, type Head } from '../../ui/TitleBar';
import { CompareDialog } from '../../ui/CompareDialog';
import { BranchGoneAlert } from '../../ui/merge-parts';
import { MergeDialog, NewBranchDialog, NewHypothesisDialog, NewSnapshotDialog, UpdateFromMainDialog } from './HistoryDialogs';

/**
 * Branches and snapshots, in the Sources and Albums layout (the
 * approved mockup): a hideable History column on the left (main, all
 * snapshots, your branches, your snapshots) and on the right all snapshots by
 * year, one snapshot (what changed on main since, View it read only), or one
 * branch (what it changed, View it, Discard). Phones get the column as a sheet
 * from the title and the main action as a button at the bottom right.
 *
 * URL: /history (all snapshots), ?snapshot=<slug>, ?branch_name=<name>,
 * ?abandoned=<tag> (an abandoned hypothesis) (push; the viewed
 * branch stays the `branch` parameter, ui-rules §2.1). Hypotheses
 * (`hypo/…`) have their own group, open and abandoned.
 * The screen reads main's refs, so it shows the same on any viewed branch.
 */

const PANEL_KEY = 'otlet.history.panelHidden';
export const HISTORY_PANEL_WIDTH = 280;

type View = { kind: 'all' } | { kind: 'snapshot'; slug: string } | { kind: 'branch'; name: string } | { kind: 'abandoned'; tag: string };

/** A discard's reasoning, as the server takes it. */
const REASON_MAX = 2000;

/** How many abandoned hypotheses the panel lists. */
const ABANDONED_SHOWN = 20;

/**
 * "by you", "by Claude": who took it, in words; null when nobody is recorded
 * (a tag made by hand). An agent is never "you": in local mode its
 * `created_by` is `owner`, so it reads "by an agent".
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

/**
 * ADR-P6 decision 7: Discard is offered with approve, or with
 * write on your own branch ("your own" as the server decided it).
 * No web role has write without approve today; tokens and later roles may.
 */
export function mayDiscardBranch(b: BranchInfo, me: string | null, can: { approve: boolean; write: boolean; owner?: boolean }): boolean {
  if (b.name === MAIN_BRANCH) return false;
  // A workspace: its person or the owner (approve is not enough).
  if (isWorkspace(b)) return !!can.owner || (can.write && isYours(b, me));
  return can.approve || (can.write && isYours(b, me));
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
  // Main-only actions: the role decides, not the viewed branch (they work while a snapshot is viewed).
  const canWrite = useCanOnMain('write');
  const me = useSession((s) => s.user?.username ?? null);
  const { list: snapshots, error: snapshotsError } = useSnapshotsResult();
  const branchesQ = useQuery({ queryKey: branchesKey, queryFn: ({ signal }) => getBranches({ signal }), retry: false, staleTime: 30_000 });
  const branches = branchesQ.data?.data?.branches ?? [];
  // Abandoned hypotheses (discarded hypo/ tips) and why.
  const abandonedQ = useQuery({ queryKey: discardedKey('hypo'), queryFn: ({ signal }) => getDiscardedBranches({ kind: 'hypo', limit: 200 }, { signal }), retry: false, staleTime: 30_000 });
  const abandoned = abandonedQ.data?.data?.discarded ?? [];
  const hypotheses = branches.filter((b) => b.name !== MAIN_BRANCH && isHypothesis(b));
  const workspaces = branches.filter((b) => b.name !== MAIN_BRANCH && !isHypothesis(b) && isWorkspace(b));
  const viewed = useViewedBranch();
  const goTo = useGoToBranch();
  // A new snapshot is of what the tab views: a branch, else main (never of a snapshot).
  const snapshotAt = viewed !== MAIN_BRANCH && !isSnapshotName(viewed) ? viewed : null;

  const snapParam = url.get('snapshot');
  const branchParam = url.get('branch_name');
  const abandonedParam = url.get('abandoned');
  const view: View = snapParam
    ? { kind: 'snapshot', slug: snapParam }
    : branchParam
      ? { kind: 'branch', name: branchParam }
      : abandonedParam
        ? { kind: 'abandoned', tag: abandonedParam }
        : { kind: 'all' };
  // `?kind=` filters a branch's changes (not main's): an unknown value, or one anywhere else, leaves the URL (ui-rules §2.4).
  const kindParam = url.get('kind');
  const kindValid = kindParam === null || (view.kind === 'branch' && view.name !== MAIN_BRANCH && CHANGE_STATUSES.some((k) => k === kindParam));
  useEffect(() => {
    if (!kindValid) url.set({ kind: null }, 'replace');
  }, [kindValid, url]);
  // `?type=` narrows a branch's changes to one library's records (a Changed view's "see all in History"): same rule.
  const typeParam = url.get('type');
  const typeValid = typeParam === null || (view.kind === 'branch' && view.name !== MAIN_BRANCH && Object.hasOwn(TYPE_ONLY, typeParam));
  useEffect(() => {
    if (!typeValid) url.set({ type: null }, 'replace');
  }, [typeValid, url]);
  const listedAbandoned = view.kind === 'abandoned' ? abandoned.find((x) => x.tag === view.tag) : undefined;
  // A deep link to a tag older than the list: read that one tag.
  const abandonedTagQ = useQuery({
    queryKey: [...discardedKey('hypo'), 'tag', abandonedParam ?? ''],
    queryFn: ({ signal }) => getDiscardedBranches({ tag: abandonedParam ?? '' }, { signal }),
    enabled: view.kind === 'abandoned' && abandonedQ.isSuccess && !listedAbandoned,
    retry: false,
    staleTime: 30_000,
  });
  const [allAbandoned, setAllAbandoned] = useState(false);
  const [heldBranch, setHeldBranch] = useState<BranchInfo | null>(null);

  const side = useSidePanel({ storageKey: PANEL_KEY, wide });
  const { panelOpen, sheetOpen, setSheetOpen, togglePanel, closeSheetOnPhone } = side;
  const toggle = <PanelToggle open={panelOpen} wide={wide} hideLabel="Hide the history panel" showLabel="Show the history panel" controls="history-panel" onClick={togglePanel} testId="history-panel-toggle" />;
  const head: Head = { phone: !wide, toggle: wide ? toggle : null, openList: () => setSheetOpen(true), listOpen: sheetOpen };

  const [making, setMaking] = useState<'snapshot' | 'branch' | 'hypothesis' | null>(null);
  const open = (patch: Record<string, string | null>) => {
    url.set({ snapshot: null, branch_name: null, abandoned: null, kind: null, type: null, ...patch }, 'push');
    closeSheetOnPhone();
  };

  const panel = (
    <Box component="nav" aria-label="Branches and snapshots" sx={{ width: wide ? HISTORY_PANEL_WIDTH : '100%', boxSizing: 'border-box', px: 1.25, pt: 1.5, pb: 3, display: 'flex', flexDirection: 'column', gap: 0.25 }} data-testid="history-panel">
      <Typography component="h2" sx={{ px: 1.25, pt: 1, pb: 0.75, fontSize: 16, fontWeight: 600 }}>
        History
      </Typography>
      <PanelRow to="/history?branch_name=main" selected={view.kind === 'branch' && view.name === MAIN_BRANCH} thumb={<LibIcon name="account_tree" on={view.kind === 'branch' && view.name === MAIN_BRANCH} />} title="main" sub="Your research" onClick={closeSheetOnPhone} testId="history-main" />
      <PanelRow to="/history" selected={view.kind === 'all'} thumb={<LibIcon name="history" on={view.kind === 'all'} />} title="All snapshots" sub={snapshotCount(snapshots?.length ?? 0)} onClick={closeSheetOnPhone} testId="history-all" />
      <GroupHead title="Branches" addLabel={canWrite ? 'New branch' : null} onAdd={() => setMaking('branch')} testId="history-new-branch" />
      {branches
        .filter((b) => b.name !== MAIN_BRANCH && !isHypothesis(b) && !isWorkspace(b))
        .map((b) => (
          <PanelRow
            key={b.name}
            to={`/history?branch_name=${encodeURIComponent(b.name)}`}
            selected={view.kind === 'branch' && view.name === b.name}
            thumb={<TileIcon name={b.kind === 'ai' ? 'smart_toy' : 'call_split'} tone="primary" />}
            title={branchTitle(b)}
            sub={dotted(b.review?.requested && 'Review requested', whoseLine(b, me), branchLine(b))}
            onClick={closeSheetOnPhone}
            testId={`history-branch-${b.name}`}
            idCopy={branchTitle(b) !== b.name ? b.name : undefined}
          />
        ))}
      {/* Only once the list has loaded (an empty list while loading is not "no branches"). */}
      {branchesQ.isSuccess && branches.length - hypotheses.length - workspaces.length <= 1 && <Empty>No other branches.</Empty>}
      {/* people's workspaces, only when there is one (opened by the owner's setting, not from here). */}
      {workspaces.length > 0 && <GroupHead title="Workspaces" addLabel={null} onAdd={() => undefined} testId="history-workspaces" />}
      {workspaces.map((b) => (
        <PanelRow
          key={b.name}
          to={`/history?branch_name=${encodeURIComponent(b.name)}`}
          selected={view.kind === 'branch' && view.name === b.name}
          thumb={<TileIcon name="person" tone="primary" />}
          title={b.title || UNTITLED_WORKSPACE}
          sub={dotted(b.review?.requested && 'Review requested', whoseLine(b, me), branchLine(b))}
          onClick={closeSheetOnPhone}
          testId={`history-branch-${b.name}`}
          idCopy={b.name}
        />
      ))}
      <GroupHead title="Hypotheses" addLabel={canWrite ? 'New hypothesis' : null} onAdd={() => setMaking('hypothesis')} testId="history-new-hypothesis" />
      {hypotheses.map((b) => (
        <PanelRow
          key={b.name}
          to={`/history?branch_name=${encodeURIComponent(b.name)}`}
          selected={view.kind === 'branch' && view.name === b.name}
          thumb={<TileIcon name="lightbulb" tone="primary" />}
          title={b.title || UNTITLED_HYPOTHESIS}
          sub={dotted(b.review?.requested && 'Review requested', whoseLine(b, me), branchLine(b))}
          onClick={closeSheetOnPhone}
          testId={`history-branch-${b.name}`}
          idCopy={b.name}
        />
      ))}
      {(allAbandoned ? abandoned : abandoned.slice(0, ABANDONED_SHOWN)).map((d) => (
        <PanelRow
          key={d.tag}
          to={`/history?abandoned=${encodeURIComponent(d.tag)}`}
          selected={view.kind === 'abandoned' && view.tag === d.tag}
          thumb={<TileIcon name="lightbulb" tone="muted" />}
          title={d.title || UNTITLED_HYPOTHESIS}
          sub={dotted('Abandoned', d.discarded_at ? snapshotDate(d.discarded_at) : null)}
          onClick={closeSheetOnPhone}
          testId={`history-abandoned-${d.tag}`}
          idCopy={d.tag}
        />
      ))}
      {!allAbandoned && abandoned.length > ABANDONED_SHOWN && (
        <Button onClick={() => setAllAbandoned(true)} sx={{ alignSelf: 'flex-start', minHeight: 40, ml: 0.5 }} data-testid="history-abandoned-all">
          Show all {abandoned.length} abandoned
        </Button>
      )}
      {/* No false "No hypotheses yet" while the abandoned list loads or after it failed. */}
      {abandonedQ.isLoading && <Skeleton variant="rectangular" height={44} sx={{ mx: 1.25, borderRadius: 'var(--radius-md)' }} data-testid="history-abandoned-loading" />}
      {abandonedQ.isError && (
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.5, px: 1.25 }} data-testid="history-abandoned-error">
          <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
            Abandoned hypotheses could not be loaded.
          </Typography>
          <Button onClick={() => void abandonedQ.refetch()} sx={{ minHeight: 40 }}>
            Try again
          </Button>
        </Box>
      )}
      {hypotheses.length === 0 && abandonedQ.isSuccess && abandoned.length === 0 && !branchesQ.isLoading && <Empty>No hypotheses yet.</Empty>}
      <GroupHead title="Snapshots" addLabel={canWrite ? 'New snapshot' : null} onAdd={() => setMaking('snapshot')} testId="history-new-snapshot" />
      {(snapshots ?? []).map((s) => (
        <PanelRow
          key={s.slug}
          to={`/history?snapshot=${encodeURIComponent(s.slug)}`}
          selected={view.kind === 'snapshot' && view.slug === s.slug}
          thumb={<DateTile iso={s.created_at} />}
          title={s.title}
          sub={dotted(snapshotDate(s.created_at) || 'No date', byLine(s, me))}
          onClick={closeSheetOnPhone}
          testId={`history-snapshot-${s.slug}`}
          idCopy={s.name}
        />
      ))}
      {snapshots?.length === 0 && <Empty>No snapshots yet.</Empty>}
    </Box>
  );

  let content: ReactNode;
  if (!snapshots && snapshotsError != null && view.kind !== 'branch' && view.kind !== 'abandoned') {
    // The list failed: say so (no endless skeleton, no false "No snapshots yet").
    content = (
      <Box sx={{ p: 2.5 }} data-testid="history-snapshots-error">
        <ProblemDetailsDisplay error={snapshotsError} />
      </Box>
    );
  } else if (!snapshots && view.kind !== 'branch' && view.kind !== 'abandoned') {
    // Still loading, whatever the branch list did (no false "No snapshots yet").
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
    const listed = branches.find((x) => x.name === view.name);
    // A branch that left the list (discarded or merged elsewhere) while its merge or
    // update dialog is open keeps its page, so the dialog stays and says so; closing it shows "not found".
    const b = listed ?? (heldBranch?.name === view.name ? heldBranch : undefined);
    content = !b ? (
      branchesQ.isLoading ? <Skeleton variant="rectangular" height={240} sx={{ m: 2.5 }} /> : <NotFound what="Branch" onBack={() => open({})} />
    ) : (
      <BranchDetail
        key={b.name}
        b={b}
        me={me}
        viewing={viewed === b.name}
        gone={!listed}
        onHoldChange={(hold) => setHeldBranch(hold ? b : null)}
        onBack={() => open({})}
        onView={() => goTo(b.name, '/people')}
        onDiscarded={async (tag) => {
          // An abandoned hypothesis opens its page (why it was ruled out).
          const hypo = isHypothesis(b);
          if (hypo) useToastStore.getState().push(`Hypothesis “${b.title || UNTITLED_HYPOTHESIS}” abandoned`);
          const target = hypo ? `/history?abandoned=${encodeURIComponent(tag)}` : '/history';
          // The History screen reads main's refs: refresh main's cache too (this tab may be leaving the branch's).
          await Promise.all([qc.invalidateQueries({ queryKey: branchesKey }), mainQueryClient.invalidateQueries({ queryKey: branchesKey }), invalidateBranchChanges(b.name)]);
          if (viewed === b.name) goTo(MAIN_BRANCH, target);
          else open(hypo ? { abandoned: tag } : {});
          setTimeout(() => dropQueryClient(b.name), 0);
        }}
        onMerged={async (res) => {
          useToastStore.getState().push(isHypothesis(b) ? `“${b.title || UNTITLED_HYPOTHESIS}” promoted into main` : `“${branchTitle(b)}” merged into main`);
          // main's records changed: every query of main's cache is out of date.
          // A branch kept after the merge has nothing of its own left: its count and markers go.
          await Promise.all([qc.invalidateQueries({ queryKey: branchesKey }), qc.invalidateQueries({ queryKey: mergesKey }), mainQueryClient.invalidateQueries(), invalidateBranchChanges(b.name)]);
          if (res.branch_deleted) {
            if (viewed === b.name) goTo(MAIN_BRANCH, '/history?branch_name=main');
            else open({ branch_name: MAIN_BRANCH });
            setTimeout(() => dropQueryClient(b.name), 0);
          }
        }}
      />
    );
  } else if (view.kind === 'abandoned') {
    const d = listedAbandoned ?? abandonedTagQ.data?.data?.discarded.find((x) => x.tag === view.tag && x.kind === 'hypo');
    const failed = abandonedQ.isError ? abandonedQ.error : abandonedTagQ.isError ? abandonedTagQ.error : null;
    content = !d ? (
      abandonedQ.isLoading || abandonedQ.isFetching || abandonedTagQ.isFetching ? (
        <Skeleton variant="rectangular" height={240} sx={{ m: 2.5 }} />
      ) : failed ? (
        <Box sx={{ p: 2.5 }}>
          <ProblemDetailsDisplay error={failed} />
        </Box>
      ) : (
        <NotFound what="Hypothesis" onBack={() => open({})} />
      )
    ) : (
      <AbandonedDetail key={d.tag} d={d} me={me} onBack={() => open({})} />
    );
  } else {
    content = <AllSnapshots list={snapshots ?? []} me={me} head={head} canWrite={canWrite} onNew={() => setMaking('snapshot')} onOpen={(slug) => open({ snapshot: slug })} />;
  }

  return (
    <SidePanelLayout
      wide={wide}
      state={side}
      width={HISTORY_PANEL_WIDTH}
      id="history-panel"
      label="History panel"
      sheetLabel="Choose a branch or snapshot"
      panel={panel}
      testId="history-page"
    >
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
      {making === 'snapshot' && (
        <NewSnapshotDialog
          onClose={() => setMaking(null)}
          at={snapshotAt}
          onSubmit={async (title, reasoning) => {
            const res = await createSnapshot(title, reasoning, snapshotAt ?? undefined);
            await qc.invalidateQueries({ queryKey: snapshotsKey });
            // A repeat keeps the first snapshot and its reason: say so.
            useToastStore
              .getState()
              .push(res.data.status === 'exists' ? `“${res.data.title}” already keeps this point; its first reason was kept` : `Snapshot “${res.data.title}” taken`);
            url.set({ snapshot: res.data.slug, branch_name: null }, 'push');
          }}
        />
      )}
      {making === 'hypothesis' && (
        <NewHypothesisDialog
          onClose={() => setMaking(null)}
          onSubmit={async (title, purpose) => {
            const res = await openHypothesis(title, purpose || undefined);
            // main's cache too: the History screen and the switcher read main's refs.
            await Promise.all([qc.invalidateQueries({ queryKey: branchesKey }), mainQueryClient.invalidateQueries({ queryKey: branchesKey })]);
            // The same hypothesis again: say so (its first purpose was kept).
            if (res.data.status === 'exists') useToastStore.getState().push(`“${res.data.title}” is already open; its first purpose was kept`);
            // View the hypothesis on its page: edits go there, Compare a person is at hand.
            goTo(res.data.name, `/history?branch_name=${encodeURIComponent(res.data.name)}`);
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
    </SidePanelLayout>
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

function TileIcon({ name, tone }: { name: string; tone: 'primary' | 'muted' }) {
  return (
    <Box sx={{ width: '100%', height: '100%', backgroundColor: tone === 'primary' ? 'var(--accent-bg)' : 'var(--surface-variant)', display: 'grid', placeItems: 'center' }}>
      <Icon name={name} style={{ color: tone === 'primary' ? 'var(--accent)' : 'var(--fg-3)' }} />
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
                  sx={{ width: '100%', display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-start', textAlign: 'left', gap: { xs: 1.25, sm: 1.75 }, p: 1.5, borderRadius: 'var(--radius-md)', color: 'var(--fg-1)', '&:hover': { backgroundColor: 'var(--neutral-96)' }, '&.Mui-focusVisible': { outline: '2px solid transparent', outlineOffset: -2, boxShadow: 'inset var(--ring)' } }}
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

const KIND_FILTERS: readonly { value: ChangeStatus | null; label: string }[] = [
  { value: null, label: 'All' },
  { value: 'added', label: 'New' },
  { value: 'modified', label: 'Changed' },
  { value: 'deleted', label: 'Deleted' },
];
/** The record types `?type=` may narrow a branch's changes to, with the chip's words. */
const TYPE_ONLY: Readonly<Record<string, string>> = { source: 'Sources only', photo: 'Photos only' };

const KIND_EMPTY: Record<ChangeStatus, string> = { added: 'No new records.', modified: 'No changed records.', deleted: 'No deleted records.' };

/** Which changes of a branch to list (URL `kind`, replace: a refinement of the same page). */
function KindFilter({ value, onChange }: { value: ChangeStatus | null; onChange: (k: ChangeStatus | null) => void }) {
  return (
    <Box role="group" aria-label="Show changes" sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }} data-testid="history-kind-filter">
      {KIND_FILTERS.map((f) => {
        const on = f.value === value;
        return (
          <Button
            key={f.label}
            size="small"
            variant={on ? 'contained' : 'outlined'}
            disableElevation
            aria-pressed={on}
            onClick={() => onChange(f.value)}
            data-testid={`history-kind-${f.value ?? 'all'}`}
            sx={{ minHeight: 40, minWidth: 0, px: 1.75, borderRadius: 'var(--radius-full)' }}
          >
            {f.label}
          </Button>
        );
      })}
    </Box>
  );
}

/**
 * A diff page's records, each opening the compare dialog; "Show more" loads
 * the next page. A branch's list (`marks`: where its changes are, in words)
 * carries each record's branch marker, whatever the viewed branch and the
 * markers preference are: the list is what the branch did.
 */
function ChangeList({
  heading,
  queryKey,
  load,
  empty,
  onCompare,
  marks,
}: {
  heading: string;
  queryKey: unknown[];
  load: (cursor: string | undefined, signal: AbortSignal) => Promise<SnapshotChanges | BranchChanges>;
  empty: string;
  onCompare: (c: EntityChange, name: string) => void;
  marks?: ChangePlace;
}) {
  const first = useQuery({ queryKey, queryFn: ({ signal }) => load(undefined, signal), retry: false });
  // A "Show more" request is aborted when the list unmounts or its first page changes.
  const moreAbort = useRef<AbortController | null>(null);
  // "Show more" pages belong to one first page: a refetch or another key starts over.
  const stamp = `${JSON.stringify(queryKey)}@${first.dataUpdatedAt}`;
  // The cleanup runs on unmount and whenever the first page changes.
  useEffect(() => () => moreAbort.current?.abort(), [stamp]);
  const [extra, setExtra] = useState<{ stamp: string; pages: (SnapshotChanges | BranchChanges)[] }>({ stamp: '', pages: [] });
  const [moreState, setMore] = useState<{ stamp: string; busy: boolean; error: unknown }>({ stamp: '', busy: false, error: null });
  const pages = extra.stamp === stamp ? extra.pages : [];
  const more = moreState.stamp === stamp ? moreState : { busy: false, error: null };
  const all = first.data ? [first.data, ...pages] : [];
  const changes = all.flatMap((p) => p.changes);
  const names = Object.assign({}, ...all.map((p) => p.names)) as Record<string, string>;
  const next = all.length ? all[all.length - 1]!.next_cursor : null;
  const total = first.data?.summary?.total;
  // Phones: the chip's icon alone (named by its phrase), so the name keeps its room.
  const narrow = useMediaQuery(useTheme().breakpoints.down('sm'));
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
            // ui-rules §3.1, §3.2: the name or a type label, never the bare ID; the ID behind IdCopy.
            const name = names[c.id] ?? c.name ?? unknownLabel(c.id);
            return (
              <Box key={c.id + i} sx={{ display: 'flex', alignItems: 'center', borderTop: i ? '1px solid var(--border-2)' : 0, '&:hover': { backgroundColor: 'var(--neutral-96)' } }}>
                <ButtonBase
                  onClick={() => onCompare(c, name)}
                  data-testid={`history-change-${c.id}`}
                  sx={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-start', textAlign: 'left', gap: 1.5, minHeight: 56, py: 0.75, pl: 2, pr: 1, color: 'var(--fg-1)', '&.Mui-focusVisible': { outline: '2px solid transparent', outlineOffset: -2, boxShadow: 'inset var(--ring)' } }}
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
                  {marks && c.change !== 'moved' && c.change !== 'unchanged' && <ChangeMark id={c.id} kind={c.change} force place={marks} iconOnly={narrow} testId={`history-mark-${c.id}`} />}
                  <Box component="span" sx={{ color: 'var(--accent)', fontSize: 14, fontWeight: 500, px: 1 }}>
                    Compare
                  </Box>
                </ButtonBase>
                <Box sx={{ pr: 1, flexShrink: 0 }}>
                  <IdCopy id={c.id} />
                </Box>
              </Box>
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
              moreAbort.current?.abort();
              const ctrl = new AbortController();
              moreAbort.current = ctrl;
              setMore({ stamp: at, busy: true, error: null });
              try {
                const page = await load(next, ctrl.signal);
                if (ctrl.signal.aborted) return;
                setExtra((e) => (e.stamp === at ? { stamp: at, pages: [...e.pages, page] } : { stamp: at, pages: [page] }));
                setMore({ stamp: at, busy: false, error: null });
              } catch (e) {
                if (ctrl.signal.aborted) return;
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
      // Works over plain http too (copyText), says when the browser refused, and names the snapshot by title.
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
  gone = false,
  onHoldChange,
  onBack,
  onView,
  onDiscarded,
  onMerged,
}: {
  b: BranchInfo;
  me: string | null;
  viewing: boolean;
  /** The branch left the list while a dialog was open (the page is held for it). */
  gone?: boolean;
  /** A merge, update or discard dialog opened or closed: hold the page while one is open. */
  onHoldChange?: (hold: boolean) => void;
  onBack: () => void;
  onView: () => void;
  onDiscarded: (tag: string) => Promise<void>;
  onMerged: (res: MergeResult) => Promise<void>;
}) {
  const canApprove = useCanOnMain('approve');
  // A hypothesis: promote and abandon in its words, compare a person.
  const hypo = isHypothesis(b);
  // A workspace: its person's; only the owner merges it.
  const work = !hypo && isWorkspace(b);
  const isOwner = useCanOnMain('users');
  const mayMerge = work ? canApprove && isOwner : mayMergeBranch(b.name, { approve: canApprove, owner: isOwner });
  const [person, setPerson] = useState<string | null>(null);
  const canWrite = useCanOnMain('write');
  const qc = useQueryClient();
  const [discarding, setDiscarding] = useState(false);
  const [merging, setMerging] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [comparing, setComparing] = useState<{ id: string } | null>(null);
  const holdRef = useRef(onHoldChange);
  holdRef.current = onHoldChange;
  // The discard/abandon dialog too, so a typed reason isn't lost when the branch goes meanwhile.
  const holding = merging || updating || discarding;
  useEffect(() => {
    holdRef.current?.(holding);
    return () => {
      if (holding) holdRef.current?.(false);
    };
  }, [holding]);
  const isMain = b.name === MAIN_BRANCH;
  // `?kind=`: only what the branch added, changed or deleted (the banner's counts link here).
  const url = useUrlParams();
  const kindParam = url.get('kind');
  const kind = CHANGE_STATUSES.find((k) => k === kindParam) ?? null;
  const typeParam = url.get('type');
  const type = typeParam !== null && Object.hasOwn(TYPE_ONLY, typeParam) ? typeParam : null;
  // Your own branch with write, anyone's with approve (ADR-P6 decision 7).
  const mayDiscard = mayDiscardBranch(b, me, { approve: canApprove, write: canWrite, owner: isOwner });
  const title = hypo ? b.title || UNTITLED_HYPOTHESIS : work ? b.title || UNTITLED_WORKSPACE : branchTitle(b);
  // Bring main's newer changes in: like a write on the branch (your own, else approve).
  // Through a dialog: the dry run first, conflicts settled field by field.
  const onUpdated = async (res: UpdateResult) => {
    useToastStore.getState().push(res.status === 'up_to_date' ? 'The branch already has everything on main' : `Brought main’s changes into “${title}”`);
    // What the branch changed is now measured from main's newer state. The viewed
    // branch's cache is refreshed in place as a whole (this page's lists included); any other is dropped.
    const lists = [mainQueryClient.invalidateQueries({ queryKey: branchesKey })];
    if (!viewing) lists.push(qc.invalidateQueries({ queryKey: branchesKey }), qc.invalidateQueries({ queryKey: ['branch-changes', b.name] }));
    refreshQueryClient(b.name);
    await Promise.all(lists);
  };
  const items = [
    ...(!isMain && b.behind > 0 && mayDiscard ? [{ label: 'Update from main', icon: 'sync', testId: 'branch-update', run: () => setUpdating(true) }] : []),
    ...(mayDiscard && !hypo ? [{ label: 'Discard branch', icon: 'delete', testId: 'branch-discard', run: () => setDiscarding(true) }] : []),
  ];
  const columns = { before: 'Main', after: hypo ? 'Hypothesis' : work ? 'Workspace' : 'Branch' };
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
            {dotted(hypo && 'Hypothesis', whoseLine(b, me), branchLine(b), viewing && 'viewing now')}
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
            : hypo
              ? 'Changes on this hypothesis stay here; main is not touched. Promote it into main when it holds, or abandon it with your reasons.'
              : work
                ? 'Changes in this workspace stay here until they are reviewed and merged into main. Only its person and the owner change it.'
                : 'Changes on this branch stay here; main is not touched. Discarding it keeps its last state as a tag, so git can bring it back.'}
        </Typography>
      )}
      {pending > 0 && (
        <Alert severity="warning" data-testid="branch-pending">
          {pending} proposal{pending === 1 ? '' : 's'} on this branch still wait{pending === 1 ? 's' : ''} for a decision. Approve or reject {pending === 1 ? 'it' : 'them'} in the Review queue while viewing this branch; a branch is merged into main only when none wait.
        </Alert>
      )}
      {(!viewing || (!isMain && mayMerge && pending === 0) || (hypo && mayDiscard)) && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {!viewing && (
            <Button variant="contained" startIcon={<Icon name="visibility" />} onClick={onView} data-testid="branch-view">
              {isMain ? 'View main' : hypo ? 'View this hypothesis' : work ? 'View this workspace' : 'View this branch'}
            </Button>
          )}
          {!isMain && mayMerge && pending === 0 && (
            <Button variant={viewing ? 'contained' : 'outlined'} startIcon={<Icon name="merge" />} onClick={() => setMerging(true)} data-testid="branch-merge">
              {hypo ? 'Promote into main…' : 'Merge into main…'}
            </Button>
          )}
          {hypo && mayDiscard && (
            <Button variant="outlined" startIcon={<Icon name="block" />} onClick={() => setDiscarding(true)} data-testid="hypothesis-abandon">
              Abandon hypothesis…
            </Button>
          )}
        </Box>
      )}
      {hypo && (
        <ComparePerson
          testId="hypothesis-compare"
          intro={
            viewing
              ? 'See one person on main and on this hypothesis, side by side. People it added or removed are under What this hypothesis changed.'
              : 'See one person on main and on this hypothesis, side by side. The search finds people in what you are viewing; people the hypothesis added are under What this hypothesis changed.'
          }
          person={person}
          onPick={setPerson}
          dialog={
            person && (
              <CompareDialog id={person} from={MAIN_BRANCH} to={b.name} fromLabel="main" toLabel={title} columns={columns} unchangedText="The same on main and on this hypothesis." onClose={() => setPerson(null)} />
            )
          }
        />
      )}
      {isMain && <MergesSection />}
      {!isMain && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.75 }}>
          <KindFilter value={kind} onChange={(k) => url.set({ kind: k }, 'replace')} />
          {type && (
            <Button
              size="small"
              variant="outlined"
              endIcon={<Icon name="close" />}
              onClick={() => url.set({ type: null }, 'replace')}
              aria-label={`${TYPE_ONLY[type]}: show every type`}
              data-testid="history-type-filter"
              sx={{ minHeight: 40, minWidth: 0, px: 1.75, borderRadius: 'var(--radius-full)' }}
            >
              {TYPE_ONLY[type]}
            </Button>
          )}
        </Box>
      )}
      {!isMain && (
        <ChangeList
          heading={hypo ? 'What this hypothesis changed' : 'What this branch changed'}
          queryKey={['branch-changes', b.name, b.ahead, kind ?? 'all', type ?? 'every']}
          load={async (cursor, signal) => (await getBranchChanges(b.name, { ...(cursor ? { cursor } : {}), ...(kind ? { kinds: [kind] } : {}), ...(type ? { types: [type] } : {}), limit: 50 }, { signal })).data}
          empty={kind ? KIND_EMPTY[kind] : 'No changes of its own yet.'}
          onCompare={(c) => setComparing({ id: c.id })}
          marks={changePlaceOf(b, work && isYours(b, me))}
        />
      )}
      {comparing && <CompareDialog id={comparing.id} from={MAIN_BRANCH} to={b.name} fromLabel="main" toLabel={title} columns={columns} onClose={() => setComparing(null)} />}
      {discarding && (
        <ConfirmDialog
          title={hypo ? `Abandon the hypothesis “${title}”?` : `Discard the branch “${title}”?`}
          confirmLabel={hypo ? 'Abandon hypothesis' : 'Discard branch'}
          confirmColor="error"
          confirmTestId="confirm-delete"
          titleId="confirm-delete-title"
          maxWidth="xs"
          childrenAs="text"
          // The server's limit, with a counter.
          reason={{ required: true, label: hypo ? 'Why abandon it?' : 'Why?', maxLength: REASON_MAX, counter: true, minRows: 2, size: 'small', autoFocus: false, testId: 'branch-discard-reason' }}
          confirmDisabled={gone}
          after={gone && <BranchGoneAlert hypothesis={hypo} />}
          onClose={() => setDiscarding(false)}
          onConfirm={async (reasoning) => {
            const res = await discardBranch(b.name, reasoning);
            setDiscarding(false);
            await onDiscarded(res.data.discarded_tag);
          }}
        >
          {hypo
            ? 'Its changes disappear from the app; main is not touched. Its last state and your reasons are kept, listed under Hypotheses as abandoned.'
            : 'Its changes disappear from the app; main is not touched. Its last state is kept as a tag, so it can be brought back with git.'}
        </ConfirmDialog>
      )}
      {merging && <MergeDialog name={b.name} title={title} hypothesis={hypo} gone={gone} onClose={() => setMerging(false)} onMerged={onMerged} />}
      {updating && <UpdateFromMainDialog name={b.name} title={title} pending={pending} gone={gone} hypothesis={hypo} onClose={() => setUpdating(false)} onUpdated={onUpdated} />}
      {b.behind > 0 && !isMain && (
        <Alert
          severity="info"
          action={
            !isMain && mayDiscard ? (
              <Button color="inherit" onClick={() => setUpdating(true)} sx={{ minHeight: 40 }} data-testid="branch-update-inline">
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
 * Compare one person side by side: pick a person
 * (searched in the viewed branch's index); the compare dialog opens at once
 * and the picker clears when it closes.
 */
function ComparePerson({ person, onPick, dialog, testId, intro }: { person: string | null; onPick: (id: string | null) => void; dialog: ReactNode; testId: string; intro: string }) {
  return (
    <Box component="section" sx={{ display: 'flex', flexDirection: 'column', gap: 1, maxWidth: 520 }} data-testid={testId}>
      <Typography component="h2" sx={{ fontSize: 'var(--text-body-sm)', fontWeight: 600, color: 'var(--fg-2)' }}>
        Compare a person
      </Typography>
      <Typography variant="body2" sx={{ color: 'var(--fg-3)' }} data-testid={`${testId}-intro`}>
        {intro}
      </Typography>
      {/* A new picker after each comparison: it starts empty again. */}
      {!person && <PersonPicker value={null} onChange={(id) => id && onPick(id)} label="Person" placeholder="Search by name or year…" />}
      {dialog}
    </Box>
  );
}

/**
 * An abandoned hypothesis: what was tried, why it was
 * ruled out, who and when; a person compared between main and its last state
 * (the `discarded/…` tag). Read only.
 */
function AbandonedDetail({ d, me, onBack }: { d: DiscardedBranch; me: string | null; onBack: () => void }) {
  const [person, setPerson] = useState<string | null>(null);
  const [comparing, setComparing] = useState<string | null>(null);
  const title = d.title || UNTITLED_HYPOTHESIS;
  const by = d.discarded_by ? (d.discarded_by === me || (me === null && d.discarded_by === 'owner') ? 'by you' : `by ${d.discarded_by}`) : null;
  // Main keeps moving after the abandon: its side is "main now".
  const columns = { before: 'Main now', after: 'Hypothesis' };
  const compare = (id: string, onClose: () => void) => (
    <CompareDialog id={id} from={MAIN_BRANCH} to={d.tag} fromLabel="main now" toLabel={title} columns={columns} unchangedText="The same on main now and in this hypothesis." onClose={onClose} />
  );
  return (
    <Box component="article" sx={{ px: { xs: 2, sm: 3 }, pt: 1.5, pb: 6, display: 'flex', flexDirection: 'column', gap: 3, maxWidth: 860 }} data-testid="abandoned-detail">
      <ReaderBar backLabel="All snapshots" onBack={onBack} />
      <Box>
        <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 'var(--text-headline)', lineHeight: 1.15, letterSpacing: '-0.01em', overflowWrap: 'anywhere' }}>
          {title}
        </Typography>
        <Box sx={{ mt: 0.75, display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 0.5 }}>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', overflowWrap: 'anywhere' }} data-testid="abandoned-meta">
            {dotted('Abandoned', d.discarded_at ? snapshotDate(d.discarded_at) : null, by)}
          </Typography>
          <IdCopy id={d.tag} />
        </Box>
      </Box>
      <Typography sx={{ maxWidth: 600, fontSize: 17, lineHeight: 1.65, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }} data-testid="abandoned-reasoning">
        {d.reasoning ?? 'No reason was recorded.'}
      </Typography>
      <Typography variant="body2" sx={{ color: 'var(--fg-3)', maxWidth: 600 }} data-testid="abandoned-note">
        {d.promoted_before
          ? 'Part of it was promoted into main before it was abandoned; what came after never reached main. Its last state is kept, so a person can still be compared with main.'
          : 'Its changes never reached main. Its last state is kept, so a person can still be compared with main.'}
      </Typography>
      <ComparePerson
        testId="abandoned-compare"
        intro="See one person on main now and in this hypothesis, side by side. People only the hypothesis had are under What this hypothesis changed."
        person={person}
        onPick={setPerson}
        dialog={person && compare(person, () => setPerson(null))}
      />
      {/* What it changed, from where it left main to its last state: the records only it had can be compared too. */}
      <ChangeList
        heading="What this hypothesis changed"
        queryKey={['discarded-changes', d.tag]}
        load={async (cursor, signal) => (await getBranchChanges(d.tag, { ...(cursor ? { cursor } : {}), limit: 50 }, { signal })).data}
        empty="It changed no records."
        onCompare={(c) => setComparing(c.id)}
        marks="on this hypothesis"
      />
      {comparing && compare(comparing, () => setComparing(null))}
    </Box>
  );
}

/**
 * main's page: the recent merges, each with who decided,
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
        // Only records the merge actually changed can be undone.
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
        <ConfirmDialog
          title={undo.id ? `Undo the merge of “${nameOf(undo.m, undo.id)}”?` : `Revert the merge of “${undo.m.title}”?`}
          reason={{ required: true, label: 'Why?', maxLength: 4000, minRows: 2, testId: 'reason-text' }}
          testId="reason-dialog"
          confirmTestId="reason-save"
          confirmLabel={undo.id ? 'Undo this entity’s merge' : 'Revert this merge'}
          onClose={() => setUndo(null)}
          onConfirm={async (reason) => {
            await undoMerge(undo.m.commit, reason, undo.id);
            useToastStore.getState().push(undo.id ? 'The record is back as it was before the merge' : 'The merge was reverted');
            // main's records changed: refresh main's cache, and the branches' behind counts.
            await Promise.all([qc.invalidateQueries({ queryKey: mergesKey }), qc.invalidateQueries({ queryKey: branchesKey }), mainQueryClient.invalidateQueries()]);
          }}
        >
          <Typography>
          {undo.id
            ? 'The record goes back to how it was just before the merge, as a new change on main. If it was changed on main since, or putting it back would break a link to another record, nothing is changed.'
            : 'Every record the merge changed (and not undone yet) goes back to how it was just before it, as a new change on main. If any was changed on main since, nothing is changed.'}
          </Typography>
        </ConfirmDialog>
      )}
    </Box>
  );
}
