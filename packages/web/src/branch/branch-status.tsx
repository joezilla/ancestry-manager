import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getBranchChanges, type ChangeStatus } from '../api/diff';
import { isSnapshotName } from '../api/snapshots';
import { useLiveUpdates } from '../live/LiveUpdatesProvider';
import { useSession } from '../auth/session-store';
import { workspaceUserOf } from '../auth/use-can';
import { existingQueryClient, queryClient as mainQueryClient } from '../api/query-client';
import { useBranches } from '../shell/BranchSwitcher';
import { MAIN_BRANCH, useViewedBranch } from './branch-store';
import { changePlaceOf, type ChangePlace } from './branch-words';

/**
 * What the viewed branch added, changed and deleted, by record id: one status
 * map per branch (the first page of `GET /api/branches/changes`, `limit=1`, no
 * filter, so the summary covers every type). It drives the banner's count
 * line and every branch marker (`ChangeMark`). Fetched only off main and off
 * snapshots; refreshed on the live `changed` events of the viewed branch
 * (with every other query under `['branch-changes', branch]`: the Changed
 * views' deleted lists, a missing record's page), and with the branch's whole
 * cache after Update from main (History). The key sits under
 * `['branch-changes', branch]`, so History's refreshes of that branch's
 * changes reach it too.
 */
export interface BranchStatus {
  /** The viewed branch has its own changes to show (not main, not a snapshot). */
  active: boolean;
  /** The map is in. */
  loaded: boolean;
  /** The map could not be read (after quiet retries): markers may be missing, so say so. */
  failed: boolean;
  /** Read the map again (after a failure). */
  reload: () => void;
  status: Readonly<Record<string, ChangeStatus>>;
  /** Where the changes are, in words ("on this hypothesis"). */
  place: ChangePlace;
  /** Where the branch left main (the merge base the map is counted from), once the map is in. */
  fromSha: string | null;
}

const noop = () => undefined;
const EMPTY: BranchStatus = Object.freeze({ active: false, loaded: false, failed: false, reload: noop, status: Object.freeze({}), place: 'on this branch', fromSha: null });

const BranchStatusContext = createContext<BranchStatus>(EMPTY);

export const branchStatusKey = (branch: string) => ['branch-changes', branch, 'status'] as const;

/** Live events come in bursts (a bulk approval): refresh at most this often. */
const REFRESH_MS = 500;
/** A failed read is retried twice at once, then quietly every minute. */
const FAILED_RETRY_MS = 60_000;

export function BranchStatusProvider({ children }: { children: ReactNode }) {
  const branch = useViewedBranch();
  const active = branch !== MAIN_BRANCH && !isSnapshotName(branch);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: branchStatusKey(branch),
    queryFn: async ({ signal }) => {
      const d = (await getBranchChanges(branch, { limit: 1 }, { signal })).data;
      return { status: d.summary?.status ?? {}, fromSha: d.from_sha ?? null };
    },
    enabled: active,
    retry: 2,
    retryDelay: 1_000,
    staleTime: 30_000,
    refetchInterval: (query) => (query.state.status === 'error' ? FAILED_RETRY_MS : false),
  });
  const live = useLiveUpdates();
  useEffect(() => {
    if (!active || !live) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const key = branchStatusKey(branch);
    // A read still running is never cancelled (on a big branch a storm of
    // events would cancel every one): wait for it, then read once more.
    const refresh = () => {
      timer = null;
      if (qc.getQueryState(key)?.fetchStatus === 'fetching') timer = setTimeout(refresh, REFRESH_MS);
      // The whole family: the map and every list read from it (deleted records, a missing record's page).
      else void qc.invalidateQueries({ queryKey: ['branch-changes', branch] }, { cancelRefetch: false });
    };
    // Only the viewed branch's events reach subscribers (LiveUpdatesProvider).
    const stop = live.subscribe((event) => {
      if (event.type !== 'changed' || timer !== null) return;
      timer = setTimeout(refresh, REFRESH_MS);
    });
    return () => {
      stop();
      if (timer !== null) clearTimeout(timer);
    };
  }, [active, live, qc, branch]);
  const branches = useBranches();
  const me = useSession((s) => s.user?.username ?? null);
  const info = active ? branches?.branches.find((b) => b.name === branch) : undefined;
  const place = changePlaceOf(info ?? { name: branch }, !!me && workspaceUserOf(branch) === me.toLowerCase());
  const data = q.data;
  // Only when there is nothing to show: an older map stays in use while a refresh fails.
  const failed = active && q.isError && data === undefined;
  const { refetch } = q;
  const reload = useMemo(() => () => void refetch(), [refetch]);
  const value = useMemo<BranchStatus>(
    () => (active ? { active, loaded: data !== undefined, failed, reload, status: data?.status ?? EMPTY.status, place, fromSha: data?.fromSha ?? null } : EMPTY),
    [active, data, failed, reload, place],
  );
  return <BranchStatusContext.Provider value={value}>{children}</BranchStatusContext.Provider>;
}

/**
 * A branch's changes against main moved without an event on the branch (a
 * merge into main that keeps it, a discard): refresh its status map and
 * change lists in its own cache and in main's (History lists them there).
 */
export async function invalidateBranchChanges(branch: string): Promise<void> {
  const clients = new Set([existingQueryClient(branch), mainQueryClient]);
  await Promise.all([...clients].map((c) => c?.invalidateQueries({ queryKey: ['branch-changes', branch] }).catch(() => undefined)));
}

/** The viewed branch's status map (empty on main, on a snapshot, and without a provider). */
export const useBranchStatus = (): BranchStatus => useContext(BranchStatusContext);

/** One record's kind of change on the viewed branch, or null. */
export function useChangeStatus(id: string | null | undefined): ChangeStatus | null {
  const { status } = useBranchStatus();
  return (id && Object.hasOwn(status, id) ? status[id] : null) ?? null;
}

/** A fixed status map (tests, and screens that show another branch's changes). */
export function BranchStatusValue({ value, children }: { value: Partial<BranchStatus>; children: ReactNode }) {
  const v = useMemo<BranchStatus>(() => ({ ...EMPTY, ...value }), [value]);
  return <BranchStatusContext.Provider value={v}>{children}</BranchStatusContext.Provider>;
}
