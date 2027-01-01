import { git } from '../git/exec.js';
import { upstreamName, UPSTREAM_FETCH_TIMEOUT_MS } from '../git/upstream.js';

/**
 * Review 29.10 — blob GC and branches that exist only on the remote.
 *
 * Since 29.10 every copy pushes its branches and snapshot/discarded/merged
 * tags, and the blob store is shared. A file used only on another copy's
 * branch (or on a branch deleted here but kept on GitHub) is referenced by
 * nothing in this clone's refs, so GC would delete it. Before a delete, the
 * caller lists every branch and tag on the upstream's remote; tips this clone
 * lacks are fetched into a private namespace (never as branches or tags), and
 * every tip is handed to the audit (`extraTips`), which reads it like a local
 * branch. A tip that still can't be read makes the caller refuse: better no
 * clean-up than one that misses a reference.
 */
export interface RemoteTips {
  /** Object names (commits or tag objects) of every remote branch and tag, all readable here. */
  tips: string[];
  /** Tips that could not be brought in (the caller refuses the delete). */
  unread: number;
  /** The remote that was read, or null when there is no upstream (nothing to read). */
  remote: string | null;
  /** Remove the private refs again (after the delete). Never throws. */
  release: () => Promise<void>;
}

const GC_NS = 'refs/rootline-gc/';
const CHUNK = 100;

/** Object names among `shas` that this clone does not have (as a commit or tag with a tree). */
async function missing(repo: string, shas: string[]): Promise<Set<string>> {
  if (shas.length === 0) return new Set();
  const out = await git(repo, ['cat-file', '--batch-check=%(objectname)'], { input: shas.map((s) => `${s}^{tree}`).join('\n') + '\n' });
  const lines = out.split('\n');
  const gone = new Set<string>();
  shas.forEach((s, i) => {
    if (!/^[0-9a-f]{40,64}$/.test((lines[i] ?? '').trim())) gone.add(s);
  });
  return gone;
}

/**
 * List the upstream remote's branches and tags, bring in the tips this clone
 * lacks, and answer them all. Throws when the remote can't be listed or
 * fetched (the caller refuses; nothing was deleted).
 */
export async function remoteTipsForGc(repo: string, opts: { timeoutMs?: number } = {}): Promise<RemoteTips> {
  const none = async (): Promise<void> => undefined;
  const name = await upstreamName(repo);
  if (name.upstream === null) return { tips: [], unread: 0, remote: null, release: none };
  const timeoutMs = opts.timeoutMs ?? UPSTREAM_FETCH_TIMEOUT_MS;
  const listing = await git(repo, ['ls-remote', '--refs', '--heads', '--tags', name.remote], { timeoutMs });
  const refs: Array<{ ref: string; sha: string }> = [];
  for (const line of listing.split('\n')) {
    const m = /^([0-9a-f]{40,64})\t(refs\/\S+)$/.exec(line.trim());
    if (m) refs.push({ ref: m[2]!, sha: m[1]! });
  }
  const shas = [...new Set(refs.map((r) => r.sha))];
  const lacking = await missing(repo, shas);
  const temp: string[] = [];
  const release = async (): Promise<void> => {
    for (const t of temp) await git(repo, ['update-ref', '-d', t]).catch(() => '');
  };
  const want = refs.filter((r) => lacking.has(r.sha));
  // Storage review: a namespace of its own per call, so the screen's listing and
  // a delete running at the same time never remove each other's private refs.
  const ns = `${GC_NS}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}/`;
  try {
    for (let i = 0; i < want.length; i += CHUNK) {
      const chunk = want.slice(i, i + CHUNK);
      const specs = chunk.map((r, j) => {
        const t = `${ns}${i + j}`;
        temp.push(t);
        return `+${r.ref}:${t}`;
      });
      await git(repo, ['fetch', '--quiet', '--no-tags', name.remote, ...specs], { timeoutMs });
    }
  } catch (err) {
    await release();
    throw err;
  }
  const still = await missing(repo, shas);
  return { tips: shas.filter((s) => !still.has(s)), unread: still.size, remote: name.remote, release };
}

/** The refusal when some remote tips could not be read. */
export function remoteTipsUnreadMessage(unread: number, remote: string | null): string {
  return `${unread} branch${unread === 1 ? '' : 'es'} or tag${unread === 1 ? '' : 's'} on ${remote ?? 'the remote'} could not be read here, so files used only there would look unused. Check that this copy can fetch from ${remote ?? 'the remote'}, then try again (nothing was deleted)`;
}
