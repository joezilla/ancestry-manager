import { git } from './exec.js';

/**
 * Story 26.4b — how this clone stands against its upstream, for blob GC
 * (moved from `scripts/blobs/store-cli.ts`, 26.4 review decision 2). The blob
 * store may be shared by other clones, whose records and proposals GC cannot
 * see; deleting is only allowed while this clone is level with its upstream.
 * Never prints.
 *
 * Review fixes (26.4b): a clone that HAS remotes but no usable upstream
 * (detached HEAD, a branch that tracks nothing, or tracks a local branch) is
 * refused rather than treated as "the only clone"; the remote comes from git's
 * own `%(upstream:remotename)` (names may contain '/'); the fetch is bounded;
 * any failure of the check is an `UpstreamFetchError` (a clear refusal).
 */
export type UpstreamStatus =
  /** No remotes at all: this is the only clone. */
  | { upstream: null; remotes: false }
  /** Remotes exist but there is no usable upstream to compare with: refuse. */
  | { upstream: null; remotes: true; reason: string }
  | { upstream: string; level: true; ahead: 0; behind: 0 }
  | { upstream: string; level: false; ahead: number; behind: number };

/** The upstream check could not be completed (fetch failed or timed out, refs unreadable). Refuse. */
export class UpstreamFetchError extends Error {
  constructor(
    readonly remote: string | null,
    message: string,
  ) {
    super(message);
    this.name = 'UpstreamFetchError';
  }
}

/** Default bound for the fetch (an unreachable host or a hung ssh prompt must not hang a delete). */
export const UPSTREAM_FETCH_TIMEOUT_MS = 30_000;

const firstLine = (err: unknown): string => ((err as Error).message ?? String(err)).split('\n')[0] ?? '';

/** The upstream as configured, without contacting the remote. */
export async function upstreamName(repo: string): Promise<{ upstream: string; remote: string } | { upstream: null; remotes: boolean; reason?: string }> {
  let remotes: boolean;
  try {
    remotes = (await git(repo, ['remote'])).trim().length > 0;
  } catch (err) {
    throw new UpstreamFetchError(null, `could not read this clone's remotes (${firstLine(err)})`);
  }
  let branch: string;
  try {
    branch = (await git(repo, ['symbolic-ref', '-q', '--short', 'HEAD'])).trim();
  } catch {
    return remotes ? { upstream: null, remotes, reason: 'HEAD is detached (no branch to compare with its upstream)' } : { upstream: null, remotes };
  }
  let line = '';
  try {
    line = (await git(repo, ['for-each-ref', '--format=%(upstream:short)%00%(upstream:remotename)', `refs/heads/${branch}`])).trim();
  } catch (err) {
    throw new UpstreamFetchError(null, `could not read the upstream of ${branch} (${firstLine(err)})`);
  }
  const [upstream = '', remote = ''] = line.split('\0');
  if (!upstream || !remote || remote === '.') {
    return remotes ? { upstream: null, remotes, reason: `branch ${branch} does not track a remote branch` } : { upstream: null, remotes };
  }
  return { upstream, remote };
}

/** Ahead/behind counts against an already fetched upstream (local only: cheap, safe to repeat inside a lock). */
export async function aheadBehind(repo: string, upstream: string): Promise<{ ahead: number; behind: number }> {
  let out: string;
  try {
    out = (await git(repo, ['rev-list', '--left-right', '--count', `HEAD...${upstream}`])).trim();
  } catch (err) {
    throw new UpstreamFetchError(null, `could not compare this clone with ${upstream} (${firstLine(err)})`);
  }
  const [ahead = Number.NaN, behind = Number.NaN] = out.split(/\s+/).map(Number);
  if (!Number.isSafeInteger(ahead) || !Number.isSafeInteger(behind)) throw new UpstreamFetchError(null, `could not compare this clone with ${upstream}`);
  return { ahead, behind };
}

/** Fetch the upstream's remote (bounded) and compare. */
export async function upstreamStatus(repo: string, opts: { fetchTimeoutMs?: number } = {}): Promise<UpstreamStatus> {
  const name = await upstreamName(repo);
  if (name.upstream === null) return name.remotes ? { upstream: null, remotes: true, reason: name.reason ?? 'no upstream' } : { upstream: null, remotes: false };
  try {
    await git(repo, ['fetch', '--quiet', name.remote], { timeoutMs: opts.fetchTimeoutMs ?? UPSTREAM_FETCH_TIMEOUT_MS });
  } catch (err) {
    throw new UpstreamFetchError(name.remote, `could not fetch ${name.remote} to check this clone is up to date (${firstLine(err)})`);
  }
  const { ahead, behind } = await aheadBehind(repo, name.upstream);
  return ahead === 0 && behind === 0 ? { upstream: name.upstream, level: true, ahead: 0, behind: 0 } : { upstream: name.upstream, level: false, ahead, behind };
}

/** The refusal message when the clone is not level (shared by the CLI and the HTTP route). */
export function notLevelMessage(s: { upstream: string; ahead: number; behind: number }): string {
  const parts: string[] = [];
  if (s.behind > 0) parts.push(`pull the ${s.behind} commit(s) ${s.upstream} has that this clone lacks`);
  if (s.ahead > 0) parts.push(`push this clone's ${s.ahead} local commit(s) (edits, approvals and earlier clean-up reports count)`);
  return `this clone is ${s.behind} commit(s) behind and ${s.ahead} ahead of ${s.upstream}: ${parts.join(' and ')}. The clean-up only knows this clone's records, so every clone must have pushed its work first (nothing was deleted)`;
}

/** The refusal message when remotes exist but there is no usable upstream. */
export function noUpstreamMessage(reason: string): string {
  return `this clone has remotes but ${reason}; set an upstream (git branch --set-upstream-to) so the clean-up can check other clones' work is here (nothing was deleted)`;
}
