import { git } from './exec.js';

/**
 * Story 26.4b — how this clone stands against its upstream, for blob GC
 * (moved from `scripts/blobs/store-cli.ts`, 26.4 review decision 2). The blob
 * store may be shared by other clones, whose records and proposals GC cannot
 * see; deleting is only allowed while this clone is level with its upstream.
 * Fetches the upstream's remote first. Never prints.
 */
export type UpstreamStatus =
  | { upstream: null }
  | { upstream: string; level: true; ahead: 0; behind: 0 }
  | { upstream: string; level: false; ahead: number; behind: number };

export class UpstreamFetchError extends Error {
  constructor(
    readonly remote: string,
    message: string,
  ) {
    super(message);
    this.name = 'UpstreamFetchError';
  }
}

export async function upstreamStatus(repo: string): Promise<UpstreamStatus> {
  let upstream: string;
  try {
    upstream = (await git(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).trim();
  } catch {
    return { upstream: null };
  }
  if (!upstream) return { upstream: null };
  const remote = upstream.split('/')[0] ?? 'origin';
  try {
    await git(repo, ['fetch', '--quiet', remote]);
  } catch (err) {
    throw new UpstreamFetchError(remote, `could not fetch ${remote} to check this clone is up to date (${(err as Error).message.split('\n')[0]})`);
  }
  const [ahead = 0, behind = 0] = (await git(repo, ['rev-list', '--left-right', '--count', `HEAD...${upstream}`])).trim().split(/\s+/).map(Number);
  return ahead === 0 && behind === 0 ? { upstream, level: true, ahead: 0, behind: 0 } : { upstream, level: false, ahead, behind };
}

/** The refusal message when the clone is not level (shared by the CLI and the HTTP route). */
export function notLevelMessage(s: { upstream: string; ahead: number; behind: number }): string {
  return `this clone is ${s.ahead} commit(s) ahead of and ${s.behind} behind ${s.upstream}; pull and push first. The clean-up only knows this clone's records, so other clones must have pushed their work (nothing was deleted)`;
}
