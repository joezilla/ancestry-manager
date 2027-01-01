import { createHash } from 'node:crypto';
import { readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { stateDir } from '../config/paths.js';
import { writeFileAtomic0600 } from '../config/app-settings.js';
import { git } from './exec.js';

/**
 * Story 29.10 — back up every persistent branch and tag to the remote
 * (git-refs-spec §10, ADR-P6 decision 10). Runs after main's sync succeeded;
 * it never touches main and never throws.
 *
 * Each run first lists the remote's branches and app tags (one `ls-remote`),
 * so every decision is made against what the remote has now, not only against
 * what this copy remembers (review 29.10):
 *
 * - Branches (`refs/heads/*` but main and the reserved names) are pushed by
 *   SHA. One this copy pushed, still where this copy left it on the remote,
 *   goes with `--force-with-lease` against that SHA (discard + reopen moves it
 *   backwards). One missing on the remote is created (`--force-with-lease=<ref>:`,
 *   "must not exist"). One this copy never pushed that the remote has with
 *   other history goes without force (a fast-forward, or refused). A branch
 *   that someone else moved on the remote is left alone (`conflicted`).
 * - `snap/`, `discarded/` and `merged/` tags missing on the remote are pushed
 *   without force; one the remote has with another object is `conflicted`.
 * - A branch this copy pushed and deleted since is deleted on the remote with
 *   the lease, only when its tip is kept on the remote now: in a
 *   `discarded/`/`merged/` tag the remote has (same object as here) or in the
 *   remote's main. Tags are never deleted there.
 * - Snapshots on the remote that this copy never had are fetched into a
 *   private namespace, then created here only where no tag of that name
 *   exists (never overwriting a local tag; one deleted here is not brought back).
 *
 * What this copy pushed is kept in `<state>/pushed-refs.json`, per remote
 * name AND URL fingerprint (a repointed remote starts a fresh record), not read
 * from `refs/remotes/*`: a hand-run `git fetch` fills those with every remote
 * branch, and the app must never force or delete a ref it did not push. The
 * ledger is saved after every step that changed the remote, merged into the
 * file as it is then (a concurrent run's entries are kept).
 *
 * `failed` counts refs that could not be sent for a reason that may clear by
 * itself (network, a hook); `conflicted` counts refs the remote holds with
 * other history under the same name (or branch names the app does not
 * accept): they are never overwritten and need the owner, so they are not
 * retried with back-off. Ref names are free text (NFR21): counts only.
 */

export interface RefsSyncResult {
  /** Branches and tags the remote received (or already had, identical: tags). */
  pushed: number;
  /** Remote branches deleted because they were deleted here. */
  deleted: number;
  /** Snapshots brought in from the remote. */
  fetched: number;
  /** Branches deleted here but kept on the remote (their tip is kept nowhere else there, or someone moved them). */
  kept: number;
  /** Refs that could not be pushed, deleted or fetched for a reason that may clear (the next sync tries again). */
  failed: number;
  /**
   * Review 29.10 — refs the remote has with other history under the same name
   * (a branch moved there by someone else, a tag of the same name for another
   * object) or branches whose name the app does not accept: never overwritten,
   * reported until the owner renames or removes one side.
   */
  conflicted: number;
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
  /** The branch main's sync runs on (default `main`): never pushed, forced or deleted here. */
  mainBranch?: string;
}

export const PUSHED_REFS_FILE = 'pushed-refs.json';
const RESERVED_BRANCH = /^refs\/heads\/(snap|discarded|merged)\//;
const TAG_PREFIXES = ['refs/tags/snap/', 'refs/tags/discarded/', 'refs/tags/merged/'];
/** The snapshot slug rule (snapshots.ts `SNAPSHOT_SLUG_PATTERN`; not imported: snapshots.ts imports sync.ts). */
const SNAPSHOT_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
/** Refspecs per `git push` / `git fetch` (argv stays small however many tags there are). */
const CHUNK = 100;
/** Where fetched snapshots land before they become tags (forced there: never a clash). */
const FETCH_NS = 'refs/rootline-fetch/';

const CONFLICT_MESSAGE = 'GitHub has a branch or snapshot of the same name with other history; it was not overwritten (rename it on one side, or delete it there)';
const NAME_MESSAGE = 'a branch whose name the app does not accept (over 100 characters, a leading "-" or spaces) was not sent; rename it';

interface Ledger {
  version: 1;
  remotes: Record<string, Record<string, string>>;
}

function ledgerFile(repo: string): string {
  return path.join(stateDir(repo), PUSHED_REFS_FILE);
}

function parseLedger(text: string): Ledger {
  const parsed = JSON.parse(text) as Partial<Ledger>;
  const remotes: Ledger['remotes'] = {};
  if (parsed && typeof parsed.remotes === 'object' && parsed.remotes !== null) {
    for (const [remote, refs] of Object.entries(parsed.remotes)) {
      if (!refs || typeof refs !== 'object') continue;
      remotes[remote] = Object.fromEntries(Object.entries(refs).filter(([k, v]) => typeof k === 'string' && typeof v === 'string' && /^[0-9a-f]{40,64}$/.test(v)));
    }
  }
  return { version: 1, remotes };
}

/** What this copy pushed to each remote (ledger key → ref name → object SHA). A missing or unreadable file is an empty ledger. */
export async function readPushedRefs(repo: string): Promise<Ledger> {
  try {
    return parseLedger(await readFile(ledgerFile(repo), 'utf8'));
  } catch {
    return { version: 1, remotes: {} };
  }
}

/**
 * Review 29.10 — the ledger key of a remote: its name and a fingerprint of its
 * URL (credentials, a trailing slash and `.git` left out), so a remote pointed
 * at another repository starts a fresh record instead of trusting the old one.
 */
export async function pushedRefsKey(repo: string, remote: string): Promise<string> {
  let url = '';
  try {
    url = (await git(repo, ['remote', 'get-url', remote])).trim();
  } catch {
    return remote;
  }
  const normal = url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1').replace(/\/+$/, '').replace(/\.git$/, '');
  return `${remote}@${createHash('sha256').update(normal).digest('hex').slice(0, 16)}`;
}

/** What this copy pushed to `remote` as it is configured now (tests, diagnostics). */
export async function pushedRefsFor(repo: string, remote: string): Promise<Record<string, string>> {
  return (await readPushedRefs(repo)).remotes[await pushedRefsKey(repo, remote)] ?? {};
}

/**
 * Review 29.10 — a ref this copy has pushed to (or fetched from) any remote,
 * for the snapshot rule: a snapshot deleted here but still on GitHub keeps its
 * name there, so a new one of the same name could never be sent.
 */
export async function pushedRefKnown(repo: string, ref: string): Promise<boolean> {
  const ledger = await readPushedRefs(repo);
  return Object.values(ledger.remotes).some((refs) => refs[ref] !== undefined);
}

export type PushStatus = 'ok' | 'conflict' | 'failed';

/**
 * `git push --porcelain` lines: `<flag>\t<from>:<to>\t<summary>` → to → status.
 * A rejection because the remote has other history (non-fast-forward, stale
 * lease, a tag that already exists) is `conflict`; any other (a hook, a
 * server error) is `failed`.
 */
export function parsePushPorcelain(stdout: string): Map<string, PushStatus> {
  const out = new Map<string, PushStatus>();
  for (const line of stdout.split('\n')) {
    const m = /^([ +\-*!=])\t([^\t]*)\t(.*)$/.exec(line);
    if (!m) continue;
    const spec = m[2]!;
    const to = spec.slice(spec.lastIndexOf(':') + 1);
    if (!to) continue;
    if (m[1] !== '!') out.set(to, 'ok');
    else out.set(to, /^\[rejected\].*(non-fast-forward|stale info|already exists|fetch first)/.test(m[3]!) ? 'conflict' : 'failed');
  }
  return out;
}

interface PushItem {
  /** The remote ref. */
  ref: string;
  /** What the ref points at after the push (null: deleted). */
  sha: string | null;
  /** `<src>:<dst>` (an empty src deletes). */
  refspec: string;
  /** `--force-with-lease=<ref>:<sha>` when the ref may move backwards, is created or is deleted. */
  lease?: string;
}

interface PushOutcome {
  ok: Set<string>;
  conflict: Set<string>;
  failed: Set<string>;
  error?: string;
}

/**
 * Push in chunks; `onChunk` runs after each chunk with the refs the remote
 * took (the caller records them at once). After a network failure (git said
 * nothing per ref) the rest is not tried: every remaining ref counts as failed.
 */
async function pushAll(opts: RefsSyncOptions, items: PushItem[], onChunk: (ok: PushItem[]) => Promise<void>): Promise<PushOutcome> {
  const out: PushOutcome = { ok: new Set(), conflict: new Set(), failed: new Set() };
  for (let i = 0; i < items.length; i += CHUNK) {
    const chunk = items.slice(i, i + CHUNK);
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
      out.error ??= opts.classify(failure).error;
      for (const c of items.slice(i)) out.failed.add(c.ref); // offline: don't wait out a timeout per chunk
      break;
    }
    const took: PushItem[] = [];
    for (const c of chunk) {
      const s = status.get(c.ref) ?? 'failed';
      if (s === 'ok') {
        out.ok.add(c.ref);
        took.push(c);
      } else if (s === 'conflict') out.conflict.add(c.ref);
      else out.failed.add(c.ref);
    }
    if (chunk.some((c) => (status.get(c.ref) ?? 'failed') === 'failed')) out.error ??= 'the remote refused some branches or snapshots';
    if (took.length > 0) await onChunk(took);
  }
  return out;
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

const isTag = (ref: string): boolean => TAG_PREFIXES.some((p) => ref.startsWith(p));
/** The branch name rule (branches.ts `validBranchName`, without the git call: the ref exists, so git accepts its format). */
const acceptedBranchName = (name: string): boolean => name.length > 0 && name.length <= 100 && !name.startsWith('-') && !/\s/.test(name);

/** One refs step per data repo at a time (the scheduler, a shutdown flush and a local sync never interleave their ledger updates). */
const running = new Map<string, Promise<unknown>>();

export async function syncRefs(opts: RefsSyncOptions): Promise<RefsSyncResult> {
  const key = path.resolve(opts.dataRepoRoot);
  const prev = running.get(key) ?? Promise.resolve();
  const next = prev.then(
    () => syncRefsOnce(opts),
    () => syncRefsOnce(opts),
  );
  running.set(key, next);
  try {
    return await next;
  } finally {
    if (running.get(key) === next) running.delete(key);
  }
}

async function syncRefsOnce(opts: RefsSyncOptions): Promise<RefsSyncResult> {
  const repo = opts.dataRepoRoot;
  const mainRef = `refs/heads/${opts.mainBranch ?? 'main'}`;
  const isBranch = (ref: string): boolean => ref.startsWith('refs/heads/') && ref !== mainRef && !RESERVED_BRANCH.test(ref);
  const result: RefsSyncResult = { pushed: 0, deleted: 0, fetched: 0, kept: 0, failed: 0, conflicted: 0 };
  const fail = (n: number, error: string | undefined): void => {
    result.failed += n;
    if (error !== undefined && n > 0) result.error ??= error;
  };
  const conflict = (n: number, message: string): void => {
    result.conflicted += n;
    result.error ??= message;
  };
  const net = { timeoutMs: opts.networkTimeoutMs };

  // The ledger. An unreadable file is kept aside (never overwritten) and reported once.
  let ledger: Ledger = { version: 1, remotes: {} };
  try {
    ledger = parseLedger(await readFile(ledgerFile(repo), 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      await rename(ledgerFile(repo), `${ledgerFile(repo)}.unreadable-${Date.now()}`).catch(() => undefined);
      fail(1, 'the record of what this copy pushed could not be read; it was kept aside and a new one started');
    }
  }
  const lkey = await pushedRefsKey(repo, opts.remote);
  const pushed: Record<string, string> = { ...(ledger.remotes[lkey] ?? {}) };
  /** Before the 29.10 review the ledger kept entries under the bare remote name. */
  const legacy = lkey !== opts.remote ? ledger.remotes[opts.remote] : undefined;
  const changes = new Map<string, string | null>();
  const set = (ref: string, sha: string): void => {
    pushed[ref] = sha;
    changes.set(ref, sha);
  };
  const drop = (ref: string): void => {
    delete pushed[ref];
    changes.set(ref, null);
  };
  let dropLegacy = false;
  let saveFailed = false;
  /** Merge this run's changes into the file as it is now, and save it. */
  const save = async (): Promise<void> => {
    if (changes.size === 0 && !dropLegacy) return;
    try {
      const fresh = await readPushedRefs(repo);
      const mine = { ...(fresh.remotes[lkey] ?? {}) };
      for (const [ref, sha] of changes) {
        if (sha === null) delete mine[ref];
        else mine[ref] = sha;
      }
      fresh.remotes[lkey] = mine;
      if (dropLegacy) delete fresh.remotes[opts.remote];
      await writeFileAtomic0600(ledgerFile(repo), `${JSON.stringify(fresh, null, 2)}\n`);
      changes.clear();
      dropLegacy = false;
    } catch {
      if (!saveFailed) fail(1, 'the record of what this copy pushed could not be saved (is the state folder writable?)');
      saveFailed = true;
    }
  };

  let local = await localRefs(repo);
  const toSend = (): number => [...local].filter(([ref, sha]) => (isBranch(ref) || isTag(ref)) && pushed[ref] !== sha).length;
  const pendingDeletes = (): string[] => Object.keys(pushed).filter((ref) => isBranch(ref) && !local.has(ref));
  // Shutdown: nothing changed here since the last push → no network at all.
  if (!opts.fetchSnapshots && !legacy && toSend() === 0 && pendingDeletes().length === 0) return result;

  // What the remote has now (branches and the app's tags).
  const there = new Map<string, string>();
  try {
    const listing = await git(repo, [...opts.sshArgs, 'ls-remote', '--refs', opts.remote, 'refs/heads/*', ...TAG_PREFIXES.map((p) => `${p}*`)], net);
    for (const line of listing.split('\n')) {
      const m = /^([0-9a-f]{40,64})\t(refs\/\S+)$/.exec(line.trim());
      if (m) there.set(m[2]!, m[1]!);
    }
  } catch (err) {
    // Only what was to be sent counts (nothing to send: nothing failed).
    fail(toSend() + pendingDeletes().length, opts.classify(err).error);
    return result;
  }

  // Reconcile the ledger with the remote.
  if (legacy) {
    for (const [ref, sha] of Object.entries(legacy)) if (pushed[ref] === undefined && there.get(ref) === sha) set(ref, sha); // provably this copy's push
    dropLegacy = true;
  }
  for (const ref of Object.keys(pushed)) {
    if (!there.has(ref)) drop(ref); // deleted on the remote by hand, or a new repository: nothing there is ours any more
  }

  // 1. Snapshots made on another copy (spec §10 fetch), never one this copy had and deleted.
  if (opts.fetchSnapshots) {
    const wanted = [...there]
      .filter(([ref]) => ref.startsWith('refs/tags/snap/') && SNAPSHOT_SLUG.test(ref.slice('refs/tags/snap/'.length)) && !local.has(ref) && pushed[ref] === undefined)
      .map(([ref, sha]) => ({ ref, sha }));
    for (let i = 0; i < wanted.length; i += CHUNK) {
      const chunk = wanted.slice(i, i + CHUNK);
      try {
        await git(repo, [...opts.sshArgs, 'fetch', '--quiet', '--no-tags', opts.remote, ...chunk.map((w) => `+${w.ref}:${FETCH_NS}${w.ref.slice('refs/'.length)}`)], net);
      } catch (err) {
        fail(wanted.length - i, opts.classify(err).error);
        break;
      }
      for (const w of chunk) {
        try {
          // '' as the old value: create only; a tag made here meanwhile is never replaced.
          await git(repo, ['update-ref', w.ref, w.sha, '']);
          set(w.ref, w.sha);
          result.fetched += 1;
        } catch {
          conflict(1, CONFLICT_MESSAGE);
        }
        await git(repo, ['update-ref', '-d', `${FETCH_NS}${w.ref.slice('refs/'.length)}`]).catch(() => '');
      }
    }
    if (wanted.length > 0) local = await localRefs(repo);
  }
  await save();

  // 2. Branches and tags the remote does not have as they are here.
  const items: PushItem[] = [];
  for (const [ref, sha] of local) {
    const remoteSha = there.get(ref);
    if (isTag(ref)) {
      if (remoteSha === sha) {
        if (pushed[ref] !== sha) {
          set(ref, sha); // identical there: counts as pushed
          result.pushed += 1;
        }
      } else if (remoteSha !== undefined) conflict(1, CONFLICT_MESSAGE); // the same name for another object
      else items.push({ ref, sha, refspec: `${ref}:${ref}` }); // never forced
      continue;
    }
    if (!isBranch(ref)) continue;
    if (!acceptedBranchName(ref.slice('refs/heads/'.length))) {
      conflict(1, NAME_MESSAGE);
      continue;
    }
    const last = pushed[ref];
    if (remoteSha === sha) {
      if (last !== undefined && last !== sha) set(ref, sha); // pushed earlier, not recorded (a crash)
      continue; // in step; an identical branch this copy never pushed is not claimed
    }
    if (remoteSha === undefined) items.push({ ref, sha, refspec: `${sha}:${ref}`, lease: `--force-with-lease=${ref}:` }); // create only
    else if (last === undefined) items.push({ ref, sha, refspec: `${sha}:${ref}` }); // not ours: a fast-forward or refused
    else if (remoteSha === last) items.push({ ref, sha, refspec: `${sha}:${ref}`, lease: `--force-with-lease=${ref}:${last}` });
    else conflict(1, CONFLICT_MESSAGE); // ours, but moved there by someone else: left alone
  }
  if (items.length > 0) {
    const out = await pushAll(opts, items, async (took) => {
      for (const it of took) {
        set(it.ref, it.sha!);
        there.set(it.ref, it.sha!);
        result.pushed += 1;
        if (isBranch(it.ref)) await git(repo, ['update-ref', `refs/remotes/${opts.remote}/${it.ref.slice('refs/heads/'.length)}`, it.sha!]).catch(() => '');
      }
      await save();
    });
    if (out.conflict.size > 0) conflict(out.conflict.size, CONFLICT_MESSAGE);
    fail(out.failed.size, out.error);
  }
  await save();

  // 3. Branches this copy pushed and deleted since: delete them there, when their tip is kept there now.
  const deletes: PushItem[] = [];
  const remoteMain = there.get(mainRef);
  for (const ref of pendingDeletes()) {
    const sha = pushed[ref]!;
    if (there.get(ref) !== sha) {
      result.kept += 1; // moved there by someone else since: not this copy's to delete
      continue;
    }
    let safe = false;
    try {
      const keepers = (await git(repo, ['for-each-ref', '--format=%(refname) %(objectname)', `--contains=${sha}`, 'refs/tags/discarded/', 'refs/tags/merged/'])).split('\n').filter(Boolean);
      safe = keepers.some((line) => {
        const [k, obj] = line.split(' ');
        return k !== undefined && obj !== undefined && there.get(k) === obj; // the remote has that very tag now
      });
    } catch {
      safe = false; // the commit is gone here: nothing vouches for it
    }
    if (!safe && remoteMain) safe = await git(repo, ['merge-base', '--is-ancestor', sha, remoteMain]).then(() => true, () => false);
    if (!safe) {
      result.kept += 1;
      continue;
    }
    deletes.push({ ref, sha: null, refspec: `:${ref}`, lease: `--force-with-lease=${ref}:${sha}` });
  }
  if (deletes.length > 0) {
    const out = await pushAll(opts, deletes, async (took) => {
      for (const d of took) {
        drop(d.ref);
        result.deleted += 1;
        await git(repo, ['update-ref', '-d', `refs/remotes/${opts.remote}/${d.ref.slice('refs/heads/'.length)}`]).catch(() => '');
      }
      await save();
    });
    result.kept += out.conflict.size; // the lease failed: moved there meanwhile, so it stays
    fail(out.failed.size, out.error);
  }

  await save();
  return result;
}
