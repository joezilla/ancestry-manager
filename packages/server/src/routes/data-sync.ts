/**
 * Story 32.8 — sync this copy of the data repo with GitHub from the app, in
 * local mode too (server mode already syncs on a schedule, Story 28.5).
 *
 *   GET  /api/sync/status[?check=true]  → where this copy stands against GitHub.
 *        `check=true` fetches first (network); without it, the last fetched refs.
 *   POST /api/sync                      → a full sync: fetch, fast-forward or merge
 *        (never a rebase; a conflict is aborted, nothing lost), push, index caught up.
 *
 * Local mode runs core `syncWithRemote` directly (one run at a time); server
 * mode hands both to the scheduler, so there is one sync per copy either way.
 * Both are owner-only (capability `settings`).
 */
import type { FastifyInstance } from 'fastify';
import { aheadBehind, currentBranch, MAIN_BRANCH, syncWithRemote, upstreamName, upstreamStatus, UpstreamFetchError, safeErrorSummary, type SyncResult } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, problem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { actingIdentityOpt } from '../auth/acting.js';

export interface DataSyncStatus {
  mode: 'local' | 'server';
  /** The upstream compared with, e.g. origin/main; null without one. */
  remote: string | null;
  /** True when the copy has remotes at all. */
  has_remote: boolean;
  branch: string | null;
  on_main: boolean;
  /** Commits here that GitHub doesn't have, and the other way round (null when unknown). */
  ahead: number | null;
  behind: number | null;
  /** When GitHub was last asked (a fetch); null when never in this run. */
  checked_at: string | null;
  check_error: string | null;
  running: boolean;
  /** `refs` (Story 29.10, local mode): the branches and tags step of that sync, when it ran. */
  last_sync: { at: string; outcome: SyncResult['outcome']; pulled: number; pushed: boolean; error?: string; refs?: NonNullable<SyncResult['refs']> } | null;
}

interface LocalState {
  checkedAt: string | null;
  checkError: string | null;
  running: Promise<SyncResult> | null;
  last: DataSyncStatus['last_sync'];
}
const states = new Map<string, LocalState>();
const stateFor = (root: string): LocalState => {
  let s = states.get(root);
  if (!s) {
    s = { checkedAt: null, checkError: null, running: null, last: null };
    states.set(root, s);
  }
  return s;
};

/** How long a status check waits for GitHub. */
export const SYNC_CHECK_TIMEOUT_MS = 20_000;

async function localStatus(ctx: ServerContext, check: boolean, now: () => string): Promise<DataSyncStatus> {
  const st = stateFor(ctx.dataRepoRoot);
  const branch = await currentBranch(ctx.dataRepoRoot).catch(() => null);
  const onMain = branch === null || branch === MAIN_BRANCH;
  const base: DataSyncStatus = { mode: 'local', remote: null, has_remote: false, branch, on_main: onMain, ahead: null, behind: null, checked_at: st.checkedAt, check_error: st.checkError, running: st.running !== null, last_sync: st.last };
  const name = await upstreamName(ctx.dataRepoRoot).catch(() => null);
  if (!name || name.upstream === null) return { ...base, has_remote: name ? name.remotes : false };
  const withRemote = { ...base, remote: name.upstream, has_remote: true };
  if (check && onMain) {
    try {
      const s = await upstreamStatus(ctx.dataRepoRoot, { fetchTimeoutMs: SYNC_CHECK_TIMEOUT_MS });
      st.checkedAt = now();
      st.checkError = null;
      if (s.upstream !== null) return { ...withRemote, ahead: s.ahead, behind: s.behind, checked_at: st.checkedAt, check_error: null };
    } catch (err) {
      // Story 35.6 — a one-line, redacted summary (never git argv or raw stderr).
      st.checkError = err instanceof UpstreamFetchError ? 'GitHub could not be reached; the counts are from the last check' : safeErrorSummary(err);
    }
  }
  const counts = await aheadBehind(ctx.dataRepoRoot, name.upstream).catch(() => null);
  return { ...withRemote, ahead: counts?.ahead ?? null, behind: counts?.behind ?? null, checked_at: st.checkedAt, check_error: st.checkError };
}

function serverStatus(ctx: ServerContext): DataSyncStatus {
  const s = ctx.gitSync!.getStatus();
  return {
    mode: 'server',
    remote: null,
    has_remote: s.state !== 'no-remote',
    branch: MAIN_BRANCH,
    on_main: true,
    ahead: s.ahead,
    behind: s.behind,
    checked_at: s.last_attempt_at,
    check_error: s.last_error,
    running: s.state === 'running',
    last_sync: s.last_outcome && s.last_attempt_at ? { at: s.last_attempt_at, outcome: s.last_outcome, pulled: 0, pushed: false, ...(s.last_error ? { error: s.last_error } : {}) } : null,
  };
}

export function registerDataSyncRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const now = () => ctx.now?.() ?? new Date().toISOString();

  app.get('/api/sync/status', async (request) => {
    if (ctx.gitSync) return serverStatus(ctx);
    const check = String((request.query as Record<string, unknown>)['check'] ?? '') === 'true';
    return localStatus(ctx, check, now);
  });

  app.post('/api/sync', async (request, reply) => {
    if (ctx.gitSync) {
      if (ctx.gitSync.isRunning()) {
        sendProblem(reply, problem({ type: ERROR_TYPES.conflict, title: 'Conflict', status: 409, detail: 'a sync is already running', requestId: request.requestId }));
        return reply;
      }
      await ctx.gitSync.runNow({ manual: true });
      return serverStatus(ctx);
    }
    const st = stateFor(ctx.dataRepoRoot);
    if (st.running) {
      sendProblem(reply, problem({ type: ERROR_TYPES.conflict, title: 'Conflict', status: 409, detail: 'a sync is already running', requestId: request.requestId }));
      return reply;
    }
    st.running = syncWithRemote({ dataRepoRoot: ctx.dataRepoRoot, index: ctx.index, ...actingIdentityOpt(ctx) });
    let result: SyncResult;
    try {
      result = await st.running;
    } catch (err) {
      result = { outcome: 'blocked', ahead: 0, behind: 0, pulled: 0, pushed: false, error: safeErrorSummary(err) };
    } finally {
      st.running = null;
    }
    st.last = { at: now(), outcome: result.outcome, pulled: result.pulled, pushed: result.pushed, ...(result.error ? { error: result.error } : {}), ...(result.refs ? { refs: result.refs } : {}) };
    if (!result.error) {
      st.checkedAt = st.last.at;
      st.checkError = null;
    }
    request.log.info({ request_id: request.requestId, outcome: result.outcome, pulled: result.pulled, pushed: result.pushed, ...(result.refs ? { refs_pushed: result.refs.pushed, refs_deleted: result.refs.deleted, refs_fetched: result.refs.fetched, refs_failed: result.refs.failed } : {}) }, 'data repo synced with GitHub from the app');
    return localStatus(ctx, false, now);
  });
}
