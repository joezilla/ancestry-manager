import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { stateDir } from '../config/paths.js';
import { IndexDatabase, STATE_DIR_GITIGNORE } from '../index-db/database.js';
import { registerBranchRoot, unregisterBranchRoot } from '../config/branch-roots.js';
import { forgetLedger, useLedger } from '../transaction/idempotency.js';
import { holdsRepoWriteLock, withRepoWriteLock } from '../transaction/repo-write-lock.js';
import { BranchError, MAIN_BRANCH, currentBranch } from './branches.js';
import { git } from './exec.js';
import { catchUpIndex, readIndexHead, writeIndexHead } from './sync.js';
import { untrackIndexHead } from './index-head.js';
import { revParse } from './refs-util.js';
import { assertSnapshotName, isSnapshotName } from './snapshots.js';

/**
 * ADR-P6 decision 1, git-refs-spec §3 — branches open beside main.
 *
 * The data repo checkout stays on main. Every other branch that someone works
 * on opens as a git worktree under main's state folder, with its own index
 * (seeded by copying main's, then caught up by path diff) and its own
 * `index-head`. A pool keeps at most `maxOpen` of them open and closes idle ones.
 *
 * Folder per branch: `<state>/worktrees/<key>/` with `tree/` (the worktree),
 * `index.db`, `index-head` and `ref` (the full ref name, so a folder maps back
 * to its branch without logging names). `<key>` = sha256(ref) prefix.
 *
 * Locks: ref and worktree operations (add, remove, prune), the pool's room
 * check and the index seed run under main's write lock (label `refs`); writes
 * inside a worktree use the worktree's own lock (keyed by its path), so two
 * branches write in parallel.
 *
 * Leases: a request holds a lease on its context (`acquire`) for as long as it
 * runs; batches pin theirs. A leased or pinned context is never closed, so no
 * request ever sees its index closed or its worktree removed under it.
 */

export interface BranchContext {
  /** Full ref name, e.g. `refs/heads/dev`. */
  ref: string;
  /** Short name, e.g. `dev`; `main` for main. */
  name: string;
  /** The checkout this context reads and writes: main's root, or the worktree. */
  root: string;
  /** Main's checkout (for app state: never derive a state folder from `root`). */
  mainRoot: string;
  /** Where this context's `index-head` lives. */
  stateFolder: string;
  index: IndexDatabase;
  readOnly: boolean;
  isMain: boolean;
}

export interface BranchPoolOptions {
  mainRoot: string;
  mainIndex: IndexDatabase;
  /** Main's state folder; defaults to `stateDir(mainRoot)`. */
  mainStateFolder?: string;
  /** At most this many branch contexts open at once (main not counted). Default 8. */
  maxOpen?: number;
  /** Close a context after this long without use. Default 30 minutes. */
  idleMs?: number;
  now?: () => number;
  /**
   * Runs on a freshly opened context before anyone can use it (startup
   * recovery of the worktree: orphaned staging files from a crash).
   */
  recover?: (ctx: BranchContext) => Promise<void>;
  /** Runs after a context opened (not awaited; e.g. resume pending jobs). */
  opened?: (ctx: BranchContext) => void;
  /** Called with structured fields only (never branch names). */
  log?: (msg: string, fields: Record<string, unknown>) => void;
}

interface Entry {
  ctx: BranchContext;
  lastUsed: number;
  pins: Set<string>;
  /** Requests running on this context now. */
  leases: number;
}

export interface BranchLease {
  ctx: BranchContext;
  /** Idempotent. */
  release: () => void;
}

export const DEFAULT_MAX_OPEN_BRANCHES = 8;
export const DEFAULT_BRANCH_IDLE_MS = 30 * 60_000;
const WORKTREES = 'worktrees';

/** The folder key for a ref: no names in paths or logs. */
export function branchKey(ref: string): string {
  return createHash('sha256').update(ref).digest('hex').slice(0, 12);
}

/**
 * The full ref for a context name: `snap/<slug>` is the snapshot
 * tag (branch names can't start with `snap/`), anything else a branch. A
 * `snap/` name that is not `snap/` + a slug throws `400 invalid_ref` (review
 * 29.2: `snap/x~1` must never reach git).
 */
export function refOf(name: string): string {
  if (isSnapshotName(name)) {
    assertSnapshotName(name);
    return `refs/tags/${name}`;
  }
  return `refs/heads/${name}`;
}

export class BranchPool {
  readonly main: BranchContext;
  private readonly open_ = new Map<string, Entry>();
  private readonly opening = new Map<string, Promise<BranchContext>>();
  /** Opens past the room check that are not in `open_` yet. */
  private reserved = 0;
  private readonly maxOpen: number;
  private readonly idleMs: number;
  private readonly now: () => number;
  private readonly log: (msg: string, fields: Record<string, unknown>) => void;

  constructor(private readonly opts: BranchPoolOptions) {
    const stateFolder = opts.mainStateFolder ?? stateDir(opts.mainRoot);
    this.main = { ref: `refs/heads/${MAIN_BRANCH}`, name: MAIN_BRANCH, root: opts.mainRoot, mainRoot: opts.mainRoot, stateFolder, index: opts.mainIndex, readOnly: false, isMain: true };
    this.maxOpen = Math.min(32, Math.max(1, opts.maxOpen ?? DEFAULT_MAX_OPEN_BRANCHES));
    this.idleMs = opts.idleMs ?? DEFAULT_BRANCH_IDLE_MS;
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => undefined);
  }

  /** `<state>/worktrees/<key>` for a ref. */
  folderOf(ref: string): string {
    return path.join(this.main.stateFolder, WORKTREES, branchKey(ref));
  }

  /** The open context for a branch, or undefined (marks it used). */
  get(name: string): BranchContext | undefined {
    if (name === MAIN_BRANCH) return this.main;
    const e = this.open_.get(name);
    if (e) e.lastUsed = this.now();
    return e?.ctx;
  }

  /** Names of the branch contexts open now (main not included). */
  openNames(): string[] {
    return [...this.open_.keys()];
  }

  isOpen(name: string): boolean {
    return name === MAIN_BRANCH || this.open_.has(name);
  }

  /** Keep a context open (e.g. while it has an open batch). */
  pin(name: string, reason: string): void {
    this.open_.get(name)?.pins.add(reason);
  }

  /** Whether something keeps the branch open (an open batch). */
  isPinned(name: string): boolean {
    return (this.open_.get(name)?.pins.size ?? 0) > 0;
  }

  unpin(name: string, reason: string): void {
    this.open_.get(name)?.pins.delete(reason);
  }

  /** Open (or return) the context for a branch. Concurrent calls share one open. */
  async open(name: string): Promise<BranchContext> {
    if (name === MAIN_BRANCH) return this.main;
    refOf(name); // refuses a bad snapshot name before anything else
    const have = this.get(name);
    if (have) return have;
    const pending = this.opening.get(name);
    if (pending) return pending;
    const p = this.doOpen(name).finally(() => this.opening.delete(name));
    this.opening.set(name, p);
    return p;
  }

  /**
   * Open a context and hold it for the caller: it is not closed (idle, room,
   * discard) until `release()`. Main needs no lease.
   */
  async acquire(name: string): Promise<BranchLease> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const ctx = await this.open(name);
      if (ctx.isMain) return { ctx, release: () => undefined };
      // Synchronous from here: close() checks leases synchronously before it closes.
      const e = this.open_.get(name);
      if (!e || e.ctx !== ctx) continue; // closed between open and now: open again
      e.leases++;
      e.lastUsed = this.now();
      let done = false;
      return {
        ctx,
        release: () => {
          if (done) return;
          done = true;
          e.leases--;
          e.lastUsed = this.now();
        },
      };
    }
    throw new BranchError('the branch was closed while opening; try again', 503, 'branch_pool_full');
  }

  private async doOpen(name: string): Promise<BranchContext> {
    const ref = refOf(name);
    // A snapshot opens read-only, as a detached worktree at its tag's commit.
    const readOnly = ref.startsWith('refs/tags/');
    const mainRoot = this.opts.mainRoot;
    const folder = this.folderOf(ref);
    const tree = path.join(folder, 'tree');
    const dbPath = path.join(folder, 'index.db');
    // The ref check, the room check and the worktree happen under one lock: a
    // discard (same lock) can't delete the branch in between, and two opens
    // can't both take the last slot.
    await withRepoWriteLock(mainRoot, 'refs', async () => {
      const commit = readOnly ? await revParse(mainRoot, `${ref}^{commit}`) : null;
      if (readOnly ? commit === null : (await revParse(mainRoot, ref)) === null) {
        throw readOnly
          ? new BranchError(`there is no snapshot named "${name.slice('snap/'.length)}"`, 404, 'snapshot_not_found')
          : new BranchError(`there is no branch named "${name}"`, 404, 'branch_not_found');
      }
      await this.makeRoom();
      this.reserved++;
      try {
        await mkdir(folder, { recursive: true });
        // The state folder ignores itself, so main's `git status` never sees the worktrees.
        await writeFile(path.join(this.main.stateFolder, '.gitignore'), STATE_DIR_GITIGNORE, { flag: 'wx' }).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== 'EEXIST') throw err;
        });
        await writeFile(path.join(folder, 'ref'), `${ref}\n`);
        if (!existsSync(tree)) {
          await git(mainRoot, ['worktree', 'prune']);
          if (readOnly) await git(mainRoot, ['worktree', 'add', '--quiet', '--detach', tree, commit!]);
          // The local branch exists (checked above, under this lock), so git never guesses one from a remote.
          else await git(mainRoot, ['worktree', 'add', '--quiet', tree, name]);
        } else if (readOnly && (await revParse(tree, 'HEAD').catch(() => null)) !== commit) {
          // A read-only folder holds nothing that can be lost:
          // a stale one (another commit) is removed and checked out again.
          await git(mainRoot, ['worktree', 'remove', '--force', tree]).catch(() => undefined);
          await rm(tree, { recursive: true, force: true });
          await git(mainRoot, ['worktree', 'prune']);
          await git(mainRoot, ['worktree', 'add', '--quiet', '--detach', tree, commit!]);
          this.log('branch: replaced a stale snapshot folder', { key: branchKey(ref) });
        } else if (!readOnly && (await currentBranch(tree)) !== name) {
          throw new BranchError(`the folder for branch "${name}" holds another checkout; remove it and try again`, 409, 'branch_folder_conflict');
        }
        if (!existsSync(dbPath)) await this.seedIndex(dbPath, folder);
      } catch (err) {
        this.reserved--;
        throw err;
      }
    });
    let index: IndexDatabase;
    try {
      index = await IndexDatabase.open(dbPath);
    } catch (err) {
      this.reserved--;
      throw err;
    }
    const ctx: BranchContext = { ref, name, root: tree, mainRoot, stateFolder: folder, index, readOnly, isMain: false };
    // One retry ledger (main's) for every branch, recovery included.
    useLedger(index, this.opts.mainIndex, name);
    try {
      await withRepoWriteLock(tree, 'catch-up', async () => {
        await catchUpIndex(index, tree, { stateFolder: folder });
        // A snapshot is never written: no recovery (it may write) and no resumed jobs.
        if (this.opts.recover && !readOnly) await this.opts.recover(ctx);
      });
    } catch (err) {
      this.reserved--;
      untrackIndexHead(tree);
      forgetLedger(index);
      index.close();
      throw err;
    }
    registerBranchRoot(tree, mainRoot, name);
    this.open_.set(name, { ctx, lastUsed: this.now(), pins: new Set(), leases: 0 });
    this.reserved--;
    this.log('branch: opened', { key: branchKey(ref), open: this.open_.size });
    if (this.opts.opened && !readOnly) {
      try {
        this.opts.opened(ctx);
      } catch (err) {
        this.log('branch: after-open step failed', { key: branchKey(ref), err: (err as Error).message });
      }
    }
    return ctx;
  }

  /**
   * A copy of main's index, recorded at main's HEAD, without main's batches, replays or
   * open-batch proposals. Built in a temp file and renamed into place last, so
   * a crash or a failed check never leaves a half-seeded index to reuse.
   *
   * Recorded at main's HEAD, so main's index must match HEAD first: the app's
   * own commits keep `index-head` = HEAD, but a commit that does not move it
   * (a merge, one made by hand) leaves main's index without its changes until
   * the next catch-up. So when main's `index-head` is behind HEAD, main is
   * caught up first (we hold main's lock). Recording the older `index-head`
   * instead would keep main's newer rows for paths the branch never touched.
   * With no record at all, HEAD is recorded as before.
   */
  private async seedIndex(dbPath: string, folder: string): Promise<void> {
    const mainHead = await revParse(this.opts.mainRoot, 'HEAD');
    const mainRecorded = await readIndexHead(this.opts.mainRoot);
    if (mainHead && mainRecorded !== null && mainRecorded !== mainHead) await catchUpIndex(this.opts.mainIndex, this.opts.mainRoot);
    const tmp = `${dbPath}.seed`;
    await rm(tmp, { force: true });
    await rm(`${tmp}-wal`, { force: true });
    await rm(`${tmp}-shm`, { force: true });
    try {
      this.opts.mainIndex.db.prepare('VACUUM INTO ?').run(tmp);
      const copy = await IndexDatabase.open(tmp);
      try {
        const ok = copy.db.pragma('integrity_check', { simple: true });
        if (ok !== 'ok') throw new Error('the seeded branch index failed its integrity check');
        copy.transaction(() => {
          copy.db.prepare('DELETE FROM staged_writes WHERE batch_id IN (SELECT batch_id FROM batches WHERE finished_at IS NULL)').run();
          copy.db.prepare('DELETE FROM batches').run();
          copy.db.prepare('DELETE FROM processed_requests').run();
        });
        copy.db.pragma('wal_checkpoint(TRUNCATE)');
      } finally {
        copy.close();
      }
      // index-head first: if we stop before the rename, the next open seeds again.
      if (mainHead) await writeIndexHead(this.opts.mainRoot, mainHead, { stateFolder: folder });
      await rename(tmp, dbPath);
    } finally {
      await rm(tmp, { force: true });
      await rm(`${tmp}-wal`, { force: true });
      await rm(`${tmp}-shm`, { force: true });
    }
  }

  /**
   * At the limit, close the least recently used context that no request holds
   * and no batch pins (reopening it later is a catch-up), or refuse.
   * Caller holds main's `refs` lock.
   */
  private async makeRoom(): Promise<void> {
    if (this.open_.size + this.reserved < this.maxOpen) return;
    // Snapshot contexts go first (spec §3), then by least recent use.
    const free = [...this.open_.entries()]
      .filter(([, e]) => e.pins.size === 0 && e.leases === 0)
      .sort((a, b) => Number(b[1].ctx.readOnly) - Number(a[1].ctx.readOnly) || a[1].lastUsed - b[1].lastUsed);
    for (const [name] of free) {
      if ((await this.close(name)) === 'closed' && this.open_.size + this.reserved < this.maxOpen) return;
    }
    throw new BranchError('too many branches are open at once; try again shortly', 503, 'branch_pool_full');
  }

  /**
   * Close a context: its index handle, and its worktree if clean (a dirty
   * worktree is kept and logged). The index files stay, so reopening is a
   * catch-up. A context in use (leased or pinned) is left open: 'busy'.
   */
  async close(name: string): Promise<'closed' | 'dirty' | 'busy' | 'not-open'> {
    if (!this.open_.has(name)) return 'not-open';
    return withRepoWriteLock(this.opts.mainRoot, 'refs', () => {
      const e = this.open_.get(name);
      if (!e) return 'not-open' as const;
      const tree = e.ctx.root;
      return withRepoWriteLock(tree, 'close', async () => {
        if (e.leases > 0 || e.pins.size > 0) return 'busy' as const;
        const status = existsSync(tree) ? (await git(tree, ['status', '--porcelain', '--untracked-files=all'])).trim() : '';
        if (status) {
          this.log('branch: kept a worktree with uncommitted changes', { key: branchKey(e.ctx.ref) });
          return 'dirty' as const;
        }
        // Checked again with no await before the close: a request may have leased it meanwhile.
        if (e.leases > 0 || e.pins.size > 0) return 'busy' as const;
        unregisterBranchRoot(tree);
        untrackIndexHead(tree);
        forgetLedger(e.ctx.index);
        e.ctx.index.close();
        this.open_.delete(name);
        if (existsSync(tree)) await git(this.opts.mainRoot, ['worktree', 'remove', tree]);
        this.log('branch: closed', { key: branchKey(e.ctx.ref), open: this.open_.size });
        return 'closed' as const;
      });
    });
  }

  /** Close contexts unused for `idleMs`, not pinned and not in use. Returns how many closed. */
  async closeIdle(): Promise<number> {
    const cutoff = this.now() - this.idleMs;
    let n = 0;
    for (const [name, e] of [...this.open_.entries()]) {
      if (e.pins.size === 0 && e.leases === 0 && e.lastUsed <= cutoff && (await this.close(name)) === 'closed') n++;
    }
    return n;
  }

  /**
   * Drop a branch's folder after the branch is gone (discard): close the
   * context, remove the worktree and its index files. Refuses (409, nothing
   * changed) while the worktree has uncommitted changes, a batch is open on
   * the branch, or a request is running on it. Runs under main's `refs` lock,
   * so call it from inside the discard's lock (re-entrant) to keep the two as one step.
   */
  async forget(name: string): Promise<void> {
    const ref = refOf(name);
    // An open in progress waits for main's `refs` lock: a caller
    // already holding it (a delete) would wait for it forever. Refuse instead.
    if (this.opening.has(name) && holdsRepoWriteLock(this.opts.mainRoot)) {
      throw new BranchError(`branch "${name}" is being opened right now; try again shortly (nothing was changed)`, 409, 'branch_busy');
    }
    await this.opening.get(name)?.catch(() => undefined);
    await withRepoWriteLock(this.opts.mainRoot, 'refs', async () => {
      const e = this.open_.get(name);
      if (e && e.pins.size > 0) throw new BranchError(`branch "${name}" has an open batch; end it first (nothing was changed)`, 409, 'branch_busy');
      if (e && e.leases > 0) throw new BranchError(`branch "${name}" is in use right now; try again shortly (nothing was changed)`, 409, 'branch_busy');
      const closed = await this.close(name);
      if (closed === 'dirty') throw new BranchError(`branch "${name}" has uncommitted changes in its folder; nothing was changed`, 409, 'branch_dirty');
      if (closed === 'busy') throw new BranchError(`branch "${name}" is in use right now; try again shortly (nothing was changed)`, 409, 'branch_busy');
      const folder = this.folderOf(ref);
      const tree = path.join(folder, 'tree');
      if (existsSync(tree)) {
        const status = (await git(tree, ['status', '--porcelain', '--untracked-files=all'])).trim();
        if (status) throw new BranchError(`branch "${name}" has uncommitted changes in its folder; nothing was changed`, 409, 'branch_dirty');
        await git(this.opts.mainRoot, ['worktree', 'remove', tree]);
      }
      await rm(folder, { recursive: true, force: true });
      await git(this.opts.mainRoot, ['worktree', 'prune']);
    });
  }

  /** Resolves once an open of `name` in progress has finished (either way). */
  async settled(name: string): Promise<void> {
    await this.opening.get(name)?.catch(() => undefined);
  }

  /** Shutdown: close every index handle; worktrees stay for the next start. */
  closeAll(): void {
    for (const e of this.open_.values()) {
      unregisterBranchRoot(e.ctx.root);
      untrackIndexHead(e.ctx.root);
      forgetLedger(e.ctx.index);
      e.ctx.index.close();
    }
    this.open_.clear();
  }

  /** The ref recorded in a branch folder, or null. */
  static async refOfFolder(folder: string): Promise<string | null> {
    try {
      return (await readFile(path.join(folder, 'ref'), 'utf8')).trim() || null;
    } catch {
      return null;
    }
  }
}
