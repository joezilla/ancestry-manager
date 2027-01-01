import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { SYNC_OPERATION, onCommitted, onRefsChanged, stateDir, syncWithRemote, writeFileAtomic0600, type IndexDatabase, type SyncResult } from '@ancestry-manager/core';

/**
 * Story 28.5 — the server's push scheduler (ADR-P5 decision 7,
 * server-deployment-spec §6). Server mode only.
 *
 * - Runs every `intervalMinutes`, and `debounceMs` after the last committed
 *   write (debounced); runs never overlap.
 * - offline / auth-failed / busy → back off 1, 2, 4 … 60 minutes.
 * - conflict / blocked → stop until `resume()`.
 * - Status is kept in memory and in `<state>/git-sync.json`.
 */

export type SyncState = 'idle' | 'running' | 'ok' | 'offline' | 'auth-failed' | 'conflict' | 'blocked' | 'no-remote';

export interface SyncStatus {
  state: SyncState;
  last_success_at: string | null;
  last_attempt_at: string | null;
  last_outcome: SyncResult['outcome'] | null;
  ahead: number;
  behind: number;
  last_error: string | null;
  conflict_since: string | null;
  next_run_at: string | null;
  /** Story 29.10 — branches and tags the last refs step could not send (0 when none, or not run yet). */
  refs_failed: number;
  /** Story 29.10 — while the refs step backs off: when it runs again (with the next sync after it). */
  refs_retry_at: string | null;
  /** Review 29.10 — refs GitHub has with other history under the same name (never overwritten; the owner resolves them). Not retried with back-off. */
  refs_conflicted: number;
  /** Review 29.10 — branches deleted here that stay on GitHub (their last state is kept nowhere else there). */
  refs_kept: number;
}

export interface SchedulerDeps {
  dataRepoRoot: string;
  index: IndexDatabase;
  intervalMinutes: number;
  /** The server's commit identity, read at each run (Settings → Server can change it). */
  identity?: { name: string; email: string } | undefined | (() => { name: string; email: string } | undefined);
  /** Resolves the current `core.sshCommand` (the key may be created later). */
  sshCommand: () => Promise<string | null>;
  logger: { info(o: Record<string, unknown>, m?: string): void; warn(o: Record<string, unknown>, m?: string): void };
  audit?: (action: string, detail: Record<string, unknown>) => void;
  now?: () => Date;
  debounceMs?: number;
  /** Test hook: replace the real sync. */
  sync?: typeof syncWithRemote;
}

const BACKOFF_MINUTES = [1, 2, 4, 8, 16, 32, 60];

export class GitSyncScheduler {
  private status: SyncStatus = { state: 'idle', last_success_at: null, last_attempt_at: null, last_outcome: null, ahead: 0, behind: 0, last_error: null, conflict_since: null, next_run_at: null, refs_failed: 0, refs_retry_at: null, refs_conflicted: 0, refs_kept: 0 };
  private timer: NodeJS.Timeout | null = null;
  private debounce: NodeJS.Timeout | null = null;
  private running: Promise<SyncStatus> | null = null;
  private failures = 0;
  /** Story 29.10 — consecutive refs-step failures (backs off on its own; main's schedule is untouched). */
  private refsFailures = 0;
  private authWarned = false;
  private stopped = true;
  private unsubscribe: (() => void) | null = null;
  private unsubscribeRefs: (() => void) | null = null;
  /** A commit landed during a run: run again when it ends (28.5 review). */
  private dirty = false;
  private readonly now: () => Date;
  private readonly debounceMs: number;

  constructor(private readonly deps: SchedulerDeps) {
    this.now = deps.now ?? (() => new Date());
    this.debounceMs = deps.debounceMs ?? 60_000;
  }

  private get file(): string {
    return path.join(stateDir(this.deps.dataRepoRoot), 'git-sync.json');
  }

  /** Settings → Server changed the interval: use it from the next run. */
  setIntervalMinutes(minutes: number): void {
    (this.deps as { intervalMinutes: number }).intervalMinutes = minutes;
    if (this.status.state === 'ok' || this.status.state === 'idle') this.schedule(minutes * 60_000);
  }

  getStatus(): SyncStatus {
    return { ...this.status };
  }

  isRunning(): boolean {
    return this.running !== null;
  }

  /** Load the saved status (a stopped conflict survives a restart), subscribe to commits, schedule the first run. */
  async start(): Promise<void> {
    try {
      const { refs_failures, ...saved } = JSON.parse(await readFile(this.file, 'utf8')) as Partial<SyncStatus> & { refs_failures?: unknown };
      this.status = { ...this.status, ...saved, state: saved.state === 'running' ? 'idle' : (saved.state ?? 'idle'), next_run_at: null };
      // Review 29.10 — the refs back-off carries on after a restart (1 … 60 minutes), not from 1 again.
      if (typeof refs_failures === 'number' && Number.isSafeInteger(refs_failures) && refs_failures >= 0) this.refsFailures = refs_failures;
    } catch {
      // no saved status yet
    }
    this.stopped = false;
    this.unsubscribe = onCommitted(this.deps.dataRepoRoot, (info) => {
      // Story 29.10 — commits on any branch schedule a run: branches are pushed too.
      if (info.operation !== SYNC_OPERATION) this.onCommit(); // a pull's own notification never schedules a sync
    });
    // Review 29.10 — a branch opened, discarded or asked for review, or a snapshot taken (no transaction commit): backed up soon too.
    this.unsubscribeRefs = onRefsChanged(this.deps.dataRepoRoot, () => this.onCommit());
    if (this.status.state === 'conflict' || this.status.state === 'blocked') return; // waits for resume()
    this.schedule(5_000); // soon after start: catch up with GitHub
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.debounce) clearTimeout(this.debounce);
    this.timer = null;
    this.debounce = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unsubscribeRefs?.();
    this.unsubscribeRefs = null;
  }

  private stoppedForOwner(): boolean {
    return this.status.state === 'conflict' || this.status.state === 'blocked';
  }

  private clearTimers(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.debounce) clearTimeout(this.debounce);
    this.timer = null;
    this.debounce = null;
  }

  private onCommit(): void {
    if (this.stopped || this.stoppedForOwner()) return;
    if (this.running) {
      this.dirty = true;
      return;
    }
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      if (!this.stoppedForOwner()) void this.runNow().catch(() => undefined);
    }, this.debounceMs);
    this.debounce.unref();
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.status.next_run_at = new Date(this.now().getTime() + ms).toISOString();
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.stoppedForOwner()) void this.runNow().catch(() => undefined);
    }, ms);
    this.timer.unref();
  }

  /**
   * Run once now (or join the run in progress). `manual` (the owner's "Sync
   * now"): the branches and snapshots step runs even while it backs off
   * (review 29.10 — after fixing the cause, the owner need not wait an hour).
   */
  runNow(opts: { manual?: boolean } = {}): Promise<SyncStatus> {
    if (this.running) return this.running;
    if (this.shuttingDown) return Promise.resolve(this.getStatus()); // no new runs once the final push started
    this.running = this.runOnce(opts.manual ? { refsNow: true } : {}).finally(() => {
      this.running = null;
      if (this.dirty && !this.stopped && !this.stoppedForOwner()) {
        this.dirty = false;
        this.onCommit();
      }
    });
    return this.running;
  }

  private shuttingDown = false;

  /** After the owner resolved a conflict (or a blocked tree): clear it and run. */
  async resume(): Promise<SyncStatus> {
    if (this.status.state === 'conflict' || this.status.state === 'blocked') {
      this.status.state = 'idle';
      this.status.conflict_since = null;
      this.status.last_error = null;
      await this.persist();
    }
    this.failures = 0;
    return this.runNow();
  }

  /**
   * The final push at shutdown (a 28.3 shutdown hook): one bounded attempt,
   * skipped when the queue didn't drain, when offline, or in conflict.
   */
  async finalPush(ctx: { signal: AbortSignal; queueIdle: boolean }): Promise<void> {
    this.shuttingDown = true;
    this.stop();
    if (!ctx.queueIdle || ctx.signal.aborted) return;
    if (['offline', 'auth-failed', 'conflict', 'blocked', 'no-remote'].includes(this.status.state)) return;
    // Push only (no fetch, no merge), bounded; give up when the shutdown budget runs out (28.5 review).
    const aborted = new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve(), { once: true }));
    const work = (async () => {
      if (this.running) await this.running;
      this.running = this.runOnce({ networkTimeoutMs: 8_000, lockTimeoutMs: 1_000, pushOnly: true }).finally(() => {
        this.running = null;
      });
      await this.running;
    })();
    await Promise.race([work, aborted]);
  }

  private async runOnce(opts: { networkTimeoutMs?: number; lockTimeoutMs?: number; pushOnly?: boolean; refsNow?: boolean } = {}): Promise<SyncStatus> {
    const { refsNow, ...overrides } = opts;
    const prevState = this.status.state;
    this.status.state = 'running';
    this.status.last_attempt_at = this.now().toISOString();
    let result: SyncResult;
    const refsDue = refsNow === true || this.status.refs_retry_at === null || Date.parse(this.status.refs_retry_at) <= this.now().getTime();
    try {
      result = await (this.deps.sync ?? syncWithRemote)({
        dataRepoRoot: this.deps.dataRepoRoot,
        index: this.deps.index,
        identity: typeof this.deps.identity === 'function' ? this.deps.identity() : this.deps.identity,
        sshCommand: await this.deps.sshCommand(),
        ...(refsDue ? {} : { refs: false }),
        ...overrides,
      });
    } catch (err) {
      result = { outcome: 'offline', ahead: 0, behind: 0, pulled: 0, pushed: false, error: 'the sync failed unexpectedly; see the server log' };
      // Never git's raw stderr or argv: the server's loggers redact errors (Story 35.6: subcommand, exit, redacted stderr).
      this.deps.logger.warn({ err }, 'git sync: unexpected error');
    }
    this.status.last_outcome = result.outcome;
    this.status.ahead = result.ahead;
    this.status.behind = result.behind;
    this.status.last_error = result.error ?? null;
    if (result.refs) this.recordRefs(result.refs);
    switch (result.outcome) {
      case 'up-to-date':
      case 'pushed':
      case 'pulled':
      case 'merged':
        this.status.state = 'ok';
        this.status.last_success_at = this.now().toISOString();
        this.failures = 0;
        this.authWarned = false;
        this.schedule(this.deps.intervalMinutes * 60_000);
        if (result.pulled > 0 || result.pushed) this.deps.logger.info({ outcome: result.outcome, pulled: result.pulled, pushed: result.pushed }, 'git sync');
        break;
      case 'conflict':
      case 'blocked':
        this.status.state = result.outcome;
        if (prevState !== result.outcome) {
          this.status.conflict_since = this.now().toISOString();
          this.deps.audit?.(`git.sync.${result.outcome}`, { ahead: result.ahead, behind: result.behind });
          this.deps.logger.warn({ outcome: result.outcome }, 'git sync stopped: waiting for the owner (Settings → Server → Resume)');
        }
        this.clearTimers();
        this.status.next_run_at = null;
        break;
      case 'no-remote':
        // Check again at the next interval: a remote may be added (Settings → Server or by hand).
        this.status.state = 'no-remote';
        this.schedule(this.deps.intervalMinutes * 60_000);
        break;
      default: {
        // offline, auth-failed, busy
        this.status.state = result.outcome === 'auth-failed' ? 'auth-failed' : result.outcome === 'busy' ? (prevState === 'running' ? 'idle' : prevState) : 'offline';
        if (result.outcome === 'auth-failed' && !this.authWarned) {
          this.authWarned = true;
          this.deps.audit?.('git.sync.auth-failed', {});
        }
        const minutes = BACKOFF_MINUTES[Math.min(this.failures, BACKOFF_MINUTES.length - 1)] ?? 60;
        if (result.outcome !== 'busy') this.failures += 1; // a busy archive isn't a failure
        this.schedule(result.outcome === 'busy' ? 60_000 : minutes * 60_000);
        this.deps.logger.warn({ outcome: result.outcome, retry_in_minutes: result.outcome === 'busy' ? 1 : minutes }, 'git sync failed; will retry');
      }
    }
    await this.persist();
    return this.getStatus();
  }

  /** Story 29.10 — a refs failure backs off 1, 2, 4 … 60 minutes, separately from main; a clean step resets it. */
  private recordRefs(refs: NonNullable<SyncResult['refs']>): void {
    this.status.refs_failed = refs.failed;
    this.status.refs_kept = refs.kept;
    // Review 29.10 — a conflict needs the owner, so it is not retried with back-off; logged when the count changes (counts only).
    const conflicted = refs.conflicted ?? 0;
    if (conflicted !== this.status.refs_conflicted && conflicted > 0) this.deps.logger.warn({ refs_conflicted: conflicted }, 'git sync: some branches or snapshots have other history on GitHub under the same name; not overwritten');
    this.status.refs_conflicted = conflicted;
    if (refs.failed === 0) {
      this.refsFailures = 0;
      this.status.refs_retry_at = null;
      if (refs.pushed > 0 || refs.deleted > 0 || refs.fetched > 0) this.deps.logger.info({ refs_pushed: refs.pushed, refs_deleted: refs.deleted, refs_fetched: refs.fetched }, 'git sync: branches and tags');
      return;
    }
    const minutes = BACKOFF_MINUTES[Math.min(this.refsFailures, BACKOFF_MINUTES.length - 1)] ?? 60;
    this.refsFailures += 1;
    this.status.refs_retry_at = new Date(this.now().getTime() + minutes * 60_000).toISOString();
    // Counts only: ref names are free text (NFR21).
    this.deps.logger.warn({ refs_failed: refs.failed, retry_in_minutes: minutes }, 'git sync: some branches or tags could not be sent; will retry');
  }

  private async persist(): Promise<void> {
    try {
      await writeFileAtomic0600(this.file, `${JSON.stringify({ ...this.status, refs_failures: this.refsFailures }, null, 2)}\n`);
    } catch (err) {
      this.deps.logger.warn({ err: (err as Error).message }, 'git sync: could not save its status');
    }
  }
}
