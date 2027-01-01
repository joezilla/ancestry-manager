import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { stateDir } from '../config/paths.js';
import { writeFileAtomic0600 } from '../config/app-settings.js';
import { git } from './exec.js';

/**
 * Story 29.10 — back up every persistent branch and tag to the remote
 * (git-refs-spec §10, ADR-P6 decision 10). Runs after main's sync succeeded;
 * it never touches main and never throws.
 *
 * - Branches (`refs/heads/*` but main and the reserved names) are pushed by
 *   SHA. One this copy pushed before goes with `--force-with-lease` against
 *   what this copy last pushed (discard + reopen moves it backwards); one it
 *   never pushed goes without force (a remote branch with other history is
 *   refused, never overwritten).
 * - `snap/`, `discarded/` and `merged/` tags are pushed once, without force.
 * - A branch this copy pushed and deleted since is deleted on the remote with
 *   the lease, only when its tip is kept on the remote by a pushed
 *   `discarded/`/`merged/` tag or by main. Tags are never deleted there.
 * - Snapshots on the remote that this copy never had are fetched (never
 *   overwriting a local tag; a snapshot deleted here is not brought back).
 *
 * What this copy pushed is kept in `<state>/pushed-refs.json`, not read from
 * `refs/remotes/*`: a hand-run `git fetch` fills those with every remote
 * branch, and the app must never force or delete a ref it did not push.
 * Ref names are free text (NFR21): results carry counts only.
 */

export interface RefsSyncResult {
  /** Branches and tags the remote received (or already had, identical). */
  pushed: number;
  /** Remote branches deleted because they were deleted here. */
  deleted: number;
  /** Snapshots brought in from the remote. */
  fetched: number;
  /** Branches deleted here but kept on the remote (their tip is kept nowhere else there). */
  kept: number;
  /** Refs that could not be pushed, deleted or fetched (the next sync tries again). */
  failed: number;
  /** A plain message for the owner (never raw stderr, never a name or URL). */
  error?: string;
}

export interface RefsSyncOptions {
  dataRepoRoot: string;
  remote: string;
  /** `-c core.sshCommand=…` arguments, or none. */
  sshArgs: string[];
  networkTimeoutMs: number;
  /** Fetch the remote's snapshots first (false at shutdown: push only). */
  fetchSnapshots: boolean;
  /** Plain message for a network failure (the caller's classifier). */
  classify: (err: unknown) => { error: string };
}

export const PUSHED_REFS_FILE = 'pushed-refs.json';
const MAIN_REF = 'refs/heads/main';
const RESERVED_BRANCH = /^refs\/heads\/(snap|discarded|merged)\//;
const TAG_PREFIXES = ['refs/tags/snap/', 'refs/tags/discarded/', 'refs/tags/merged/'];
/** The snapshot slug rule (snapshots.ts `SNAPSHOT_SLUG_PATTERN`; not imported: snapshots.ts imports sync.ts). */
const SNAPSHOT_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
/** Refspecs per `git push` (argv stays small however many tags there are). */
const PUSH_CHUNK = 100;

interface Ledger {
  version: 1;
  remotes: Record<string, Record<string, string>>;
}

function ledgerFile(repo: string): string {
  return path.join(stateDir(repo), PUSHED_REFS_FILE);
}

/** What this copy pushed to each remote (ref name → object SHA). A missing or unreadable file is an empty ledger. */
export async function readPushedRefs(repo: string): Promise<Ledger> {
  try {
    const parsed = JSON.parse(await readFile(ledgerFile(repo), 'utf8')) as Partial<Ledger>;
    const remotes: Ledger['remotes'] = {};
    if (parsed && typeof parsed.remotes === 'object' && parsed.remotes !== null) {
      for (const [remote, refs] of Object.entries(parsed.remotes)) {
        if (!refs || typeof refs !== 'object') continue;
        remotes[remote] = Object.fromEntries(Object.entries(refs).filter(([k, v]) => typeof k === 'string' && typeof v === 'string' && /^[0-9a-f]{40,64}$/.test(v)));
      }
    }
    return { version: 1, remotes };
  } catch {
    return { version: 1, remotes: {} };
  }
}

async function writePushedRefs(repo: string, ledger: Ledger): Promise<void> {
  await writeFileAtomic0600(ledgerFile(repo), `${JSON.stringify(ledger, null, 2)}\n`);
}

/** `git push --porcelain` lines: `<flag>\t<from>:<to>\t<summary>` → to → ok. */
export function parsePushPorcelain(stdout: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const line of stdout.split('\n')) {
    const m = /^([ +\-*!=])\t([^\t]*)\t/.exec(line);
    if (!m) continue;
    const spec = m[2]!;
    const to = spec.slice(spec.lastIndexOf(':') + 1);
    if (to) out.set(to, m[1] !== '!');
  }
  return out;
}

interface PushItem {
  /** The remote ref. */
  ref: string;
  /** `<src>:<dst>` (an empty src deletes). */
  refspec: string;
  /** `--force-with-lease=<ref>:<sha>` when the ref may move backwards or is deleted. */
  lease?: string;
}

/** Push in chunks; answer which refs the remote took, or the network error when git said nothing per ref. */
async function pushAll(opts: RefsSyncOptions, items: PushItem[]): Promise<{ ok: Set<string>; error?: string }> {
  const ok = new Set<string>();
  let error: string | undefined;
  for (let i = 0; i < items.length; i += PUSH_CHUNK) {
    const chunk = items.slice(i, i + PUSH_CHUNK);
    const args = [...opts.sshArgs, 'push', '--porcelain', ...chunk.flatMap((c) => (c.lease ? [c.lease] : [])), opts.remote, ...chunk.map((c) => c.refspec)];
    let stdout: string;
    let failure: unknown;
    try {
      stdout = await git(opts.dataRepoRoot, args, { timeoutMs: opts.networkTimeoutMs });
    } catch (err) {
      failure = err;
      stdout = (err as { stdout?: string }).stdout ?? '';
    }
    const status = parsePushPorcelain(stdout);
    if (failure !== undefined && status.size === 0) {
      error = opts.classify(failure).error;
      continue; // nothing in this chunk reached the remote
    }
    for (const c of chunk) if (status.get(c.ref) === true) ok.add(c.ref);
    if (chunk.some((c) => status.get(c.ref) !== true)) error ??= 'the remote refused some branches or snapshots (changed there meanwhile, or the same name with other history)';
  }
  return error === undefined ? { ok } : { ok, error };
}

async function localRefs(repo: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const text = await git(repo, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads/', ...TAG_PREFIXES]);
  for (const line of text.split('\n')) {
    const i = line.indexOf(' ');
    if (i > 0) out.set(line.slice(i + 1), line.slice(0, i));
  }
  return out;
}

const isBranch = (ref: string): boolean => ref.startsWith('refs/heads/') && ref !== MAIN_REF && !RESERVED_BRANCH.test(ref);
const isTag = (ref: string): boolean => TAG_PREFIXES.some((p) => ref.startsWith(p));

export async function syncRefs(opts: RefsSyncOptions): Promise<RefsSyncResult> {
  const repo = opts.dataRepoRoot;
  const result: RefsSyncResult = { pushed: 0, deleted: 0, fetched: 0, kept: 0, failed: 0 };
  const fail = (n: number, error: string | undefined): void => {
    result.failed += n;
    if (error !== undefined) result.error ??= error;
  };
  const ledger = await readPushedRefs(repo);
  const pushed: Record<string, string> = { ...(ledger.remotes[opts.remote] ?? {}) };
  const before = JSON.stringify(pushed);
  const net = { timeoutMs: opts.networkTimeoutMs };

  // 1. Snapshots made on another copy (spec §10 fetch), never one this copy had and deleted.
  let local = await localRefs(repo);
  if (opts.fetchSnapshots) {
    let listing: string | null = null;
    try {
      listing = await git(repo, [...opts.sshArgs, 'ls-remote', '--refs', opts.remote, 'refs/tags/snap/*'], net);
    } catch (err) {
      fail(1, opts.classify(err).error);
    }
    const wanted: Array<{ ref: string; sha: string }> = [];
    for (const line of (listing ?? '').split('\n')) {
      const m = /^([0-9a-f]{40,64})\t(refs\/tags\/snap\/(.+))$/.exec(line.trim());
      if (!m || !SNAPSHOT_SLUG.test(m[3]!)) continue;
      const [, sha, ref] = m as unknown as [string, string, string];
      if (local.has(ref)) {
        if (local.get(ref) === sha && pushed[ref] === undefined) pushed[ref] = sha; // the remote has it already
        continue;
      }
      if (pushed[ref] !== undefined) continue; // deleted here by the owner: not brought back
      wanted.push({ ref, sha });
    }
    if (wanted.length > 0) {
      try {
        await git(repo, [...opts.sshArgs, 'fetch', '--quiet', '--no-tags', opts.remote, ...wanted.map((w) => `${w.ref}:${w.ref}`)], net);
        for (const w of wanted) pushed[w.ref] = w.sha;
        result.fetched += wanted.length;
      } catch (err) {
        fail(wanted.length, opts.classify(err).error);
      }
      local = await localRefs(repo);
    }
  }

  // 2. Branches and tags this copy has not pushed as they are now.
  const items: Array<PushItem & { sha: string }> = [];
  for (const [ref, sha] of local) {
    if (pushed[ref] === sha) continue;
    if (isBranch(ref)) {
      const last = pushed[ref];
      items.push({ ref, sha, refspec: `${sha}:${ref}`, ...(last ? { lease: `--force-with-lease=${ref}:${last}` } : {}) });
    } else if (isTag(ref)) {
      items.push({ ref, sha, refspec: `${ref}:${ref}` }); // never forced: a tag the remote has with another object is refused
    }
  }
  if (items.length > 0) {
    const { ok, error } = await pushAll(opts, items);
    for (const it of items) {
      if (!ok.has(it.ref)) continue;
      pushed[it.ref] = it.sha;
      result.pushed += 1;
      if (isBranch(it.ref)) await git(repo, ['update-ref', `refs/remotes/${opts.remote}/${it.ref.slice('refs/heads/'.length)}`, it.sha]).catch(() => '');
    }
    fail(items.length - ok.size, error);
  }

  // 3. Branches this copy pushed and deleted since: delete them there, when their tip is kept there.
  const deletes: Array<PushItem & { sha: string }> = [];
  for (const [ref, sha] of Object.entries(pushed)) {
    if (!ref.startsWith('refs/heads/') || ref === MAIN_REF || local.has(ref)) continue;
    let keepers: string[] = [];
    try {
      keepers = (await git(repo, ['for-each-ref', '--format=%(refname)', `--contains=${sha}`, 'refs/tags/discarded/', 'refs/tags/merged/', `refs/remotes/${opts.remote}/main`])).split('\n').filter(Boolean);
    } catch {
      keepers = []; // the commit is gone here: nothing vouches for it
    }
    const safe = keepers.some((k) => k === `refs/remotes/${opts.remote}/main` || pushed[k] !== undefined);
    if (!safe) {
      result.kept += 1;
      continue;
    }
    deletes.push({ ref, sha, refspec: `:${ref}`, lease: `--force-with-lease=${ref}:${sha}` });
  }
  if (deletes.length > 0) {
    const { ok, error } = await pushAll(opts, deletes);
    let refused = 0;
    let refusal: string | undefined;
    for (const d of deletes) {
      if (ok.has(d.ref)) {
        delete pushed[d.ref];
        result.deleted += 1;
        await git(repo, ['update-ref', '-d', `refs/remotes/${opts.remote}/${d.ref.slice('refs/heads/'.length)}`]).catch(() => '');
        continue;
      }
      // Already gone on the remote (deleted by hand)? Then there is nothing left to do.
      try {
        const there = (await git(repo, [...opts.sshArgs, 'ls-remote', '--refs', opts.remote, d.ref], net)).trim();
        if (there === '') {
          delete pushed[d.ref];
          continue;
        }
      } catch {
        // offline now: counted below
      }
      refused += 1;
      refusal = error;
    }
    fail(refused, refusal);
  }

  if (JSON.stringify(pushed) !== before) {
    ledger.remotes[opts.remote] = pushed;
    await writePushedRefs(repo, ledger);
  }
  return result;
}
