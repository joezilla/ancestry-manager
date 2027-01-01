/**
 * Story 14.3 — In-process FIFO extraction queue for large/deferred PDFs.
 *
 * Concurrency: 1 (sequential worker). Process state only — no SQLite-backed
 * persistence. On server restart, `resumePendingExtractions()` (called once
 * during startup) re-scans `attachment-records/` for entities still in
 * `extraction_status: 'pending'` and re-enqueues them.
 *
 * Design choice: a Promise chain backs the worker. Each `enqueue(id)` appends
 * a `.then(processOne(id))` to the chain. `drain()` returns the current
 * chain tail so tests can `await queue.drain()` deterministically.
 */

import path from 'node:path';
import { realpath } from 'node:fs/promises';
import { BlobUnavailableError, isRepoBusyError, readAttachmentBuffer, readEntity, runOutsideWriteLock } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { extractPdfText, ExtractError } from './extract-pdf-text.js';
import { completeAttachmentExtraction } from './complete-attachment-extraction.js';
import { outsideRequest } from '../auth/acting.js';
import { actingBranchName, acquireBranch, runInBranch } from '../branch/acting-branch.js';
import { BranchError } from '@ancestry-manager/core';
import { MAIN_BRANCH, type MissingAttachmentText } from '@ancestry-manager/core';
import { restoreOneAttachmentText, type TextRestoreDeps, type TextRestoreJobResult, type TextRestoreOutcome } from './text-restore.js';

export interface ExtractionQueueStatus {
  pending: number;
  in_flight: boolean;
  succeeded: number;
  failed: number;
}

export interface ExtractionQueueOptions {
  /** Story 35.8 review — first pause before a text-only job is tried again when the store did not answer (doubles each try). */
  textRestoreBackoffMs?: number;
  /** Tries of a text-only job while the store does not answer, before the run waits for the next start. */
  textRestoreMaxTries?: number;
  /** Test seam for text-only jobs. */
  textRestoreDeps?: TextRestoreDeps;
}

export type TextRestoreReport = (outcome: TextRestoreOutcome, info?: { cache_failed?: boolean }) => void;

interface TextRestoreJob {
  item: MissingAttachmentText;
  report: TextRestoreReport;
  branch: string;
  key: string;
  tries: number;
}

export class ExtractionQueue {
  private chain: Promise<void> = Promise.resolve();
  private pendingCount = 0;
  private inFlight = false;
  private succeededCount = 0;
  private failedCount = 0;
  private readonly ctx: ServerContext;

  constructor(ctx: ServerContext, opts: ExtractionQueueOptions = {}) {
    this.ctx = ctx;
    this.restoreOpts = {
      textRestoreBackoffMs: opts.textRestoreBackoffMs ?? 5_000,
      textRestoreMaxTries: opts.textRestoreMaxTries ?? 4,
      textRestoreDeps: opts.textRestoreDeps ?? {},
    };
  }

  enqueue(attachment_id: string): void {
    // Story 25.2 review: `enqueue` is called from inside the attachment's
    // approval transaction (inside the repo write lock). Register the queue
    // step OUTSIDE that async context, so the later write takes the lock on
    // its own instead of inheriting "already held".
    // Story 27.3 review: and outside the request's acting user, so the
    // extraction commit is authored by the configured identity, the same as a
    // job resumed after a restart.
    // Story 29.4: the job runs on the branch it was queued on.
    const branch = actingBranchName();
    runOutsideWriteLock(() => outsideRequest(() => this.enqueueStep(attachment_id, branch)));
  }

  private readonly busyRetries = new Map<string, number>();

  /**
   * Story 35.8 — text-only jobs: read an attachment's PDF again and index its
   * text (no record change, no commit). A lane of its own, behind user work:
   * one job at a time, started only when no extraction is waiting or running,
   * so a mass restore never holds a new upload's text back and never sends
   * more than one request at a time to the blob store. A job already queued
   * for the same branch and attachment is not queued twice. When the store
   * does not answer, the job is tried again after a pause that doubles; after
   * the last try (or with no store configured) the rest of the run waits for
   * the next start. `report` gets the outcome; nothing here logs ids.
   */
  private readonly restoreBacklog: TextRestoreJob[] = [];
  private readonly restoreKeys = new Set<string>();
  private restoreActive = false;
  private restoreWaiting = false;
  private restoreTimer: NodeJS.Timeout | undefined;
  private readonly restoreOpts: Required<Omit<ExtractionQueueOptions, 'textRestoreDeps'>> & { textRestoreDeps: TextRestoreDeps };

  /** Queue a text-only job; false when the same job is already queued (it is not queued twice). */
  enqueueTextRestore(item: MissingAttachmentText, report: TextRestoreReport = () => undefined): boolean {
    const branch = actingBranchName();
    const key = `${branch}\u0000${item.attachment_id}`;
    if (this.restoreKeys.has(key)) return false;
    this.restoreKeys.add(key);
    this.restoreBacklog.push({ item, report, branch, key, tries: 0 });
    runOutsideWriteLock(() => outsideRequest(() => this.pumpTextRestore()));
    return true;
  }

  /** Text-only jobs waiting (not counted in `status().pending`, which is user extractions). */
  textRestoreBacklog(): number {
    return this.restoreBacklog.length + (this.restoreActive ? 1 : 0);
  }

  private finishTextRestore(job: TextRestoreJob, outcome: TextRestoreOutcome, res?: TextRestoreJobResult): void {
    this.restoreKeys.delete(job.key);
    try {
      job.report(outcome, res?.cache_failed ? { cache_failed: true } : undefined);
    } catch {
      // a reporter never stops the queue
    }
  }

  private pumpTextRestore(): void {
    if (this.restoreActive || this.restoreTimer || this.restoreWaiting || this.restoreBacklog.length === 0) return;
    if (this.pendingCount > 0 || this.inFlight) {
      // User work first: look again once the chain has settled.
      this.restoreWaiting = true;
      void this.chain.then(() =>
        setImmediate(() => {
          this.restoreWaiting = false;
          this.pumpTextRestore();
        }),
      );
      return;
    }
    const job = this.restoreBacklog.shift()!;
    this.restoreActive = true;
    this.chain = this.chain.then(async () => {
      let res: TextRestoreJobResult = { outcome: 'failed_transient' };
      try {
        let lease;
        try {
          lease = await acquireBranch(this.ctx.branches, job.branch);
        } catch {
          res = { outcome: 'skipped' };
        }
        if (res.outcome !== 'skipped') {
          try {
            res = lease
              ? await runInBranch(lease.ctx, () => restoreOneAttachmentText(this.ctx, job.item, this.restoreOpts.textRestoreDeps))
              : await restoreOneAttachmentText(this.ctx, job.item, this.restoreOpts.textRestoreDeps);
          } finally {
            lease?.release();
          }
        }
      } catch {
        res = { outcome: 'failed_transient' };
      }
      this.restoreActive = false;
      if (res.retry && job.tries + 1 < this.restoreOpts.textRestoreMaxTries) {
        job.tries += 1;
        this.restoreBacklog.unshift(job);
        const delay = this.restoreOpts.textRestoreBackoffMs * 2 ** (job.tries - 1);
        this.restoreTimer = setTimeout(() => {
          this.restoreTimer = undefined;
          this.pumpTextRestore();
        }, delay);
        this.restoreTimer.unref?.();
        return;
      }
      this.finishTextRestore(job, res.outcome, res);
      if (res.retry || res.stopRun) {
        // The store is not there: the rest waits for the next start (no storm of failing reads).
        for (const rest of this.restoreBacklog.splice(0)) this.finishTextRestore(rest, 'failed_transient');
        return;
      }
      setImmediate(() => this.pumpTextRestore());
    });
  }

  private enqueueStep(attachment_id: string, branch: string = MAIN_BRANCH): void {
    this.pendingCount += 1;
    this.chain = this.chain.then(async () => {
      this.pendingCount -= 1;
      this.inFlight = true;
      const start = performance.now();
      try {
        // Story 29.4 — open the job's branch (main when none) and hold it while
        // the job runs. A branch that is gone drops the job; a full pool retries
        // later (bounded), like an unreachable blob store.
        let lease;
        try {
          lease = await acquireBranch(this.ctx.branches, branch);
        } catch (err) {
          if (err instanceof BranchError && err.status === 503) {
            const tries = (this.busyRetries.get(attachment_id) ?? 0) + 1;
            if (tries <= 5) {
              this.busyRetries.set(attachment_id, tries);
              this.ctx.logger.warn({ attachment_id, tries }, 'extraction_queue: too many branches open — will retry');
              setTimeout(() => this.enqueueStep(attachment_id, branch), 30_000 * tries).unref();
              return;
            }
            this.busyRetries.delete(attachment_id);
          }
          this.ctx.logger.warn({ attachment_id, err: (err as Error).message }, 'extraction_queue: the branch of this job is not available — left pending for when it opens again');
          return;
        }
        let outcome;
        try {
          outcome = lease ? await runInBranch(lease.ctx, () => this.processOne(attachment_id)) : await this.processOne(attachment_id);
        } finally {
          lease?.release();
        }
        if (outcome === 'succeeded') this.succeededCount += 1;
        else if (outcome === 'failed') this.failedCount += 1;
        // 'skipped' (entity gone, etc.) doesn't bump either counter
      } catch (err) {
        // Defensive: any unexpected throw from processOne lands here. We
        // already log inside processOne; here, just bump the counter so a
        // single bad item doesn't kill the queue.
        this.failedCount += 1;
        this.ctx.logger.error(
          { err, attachment_id, duration_ms: Math.round(performance.now() - start) },
          'extraction_queue: processOne threw outside its own error handling',
        );
      } finally {
        this.inFlight = false;
      }
    });
  }

  /**
   * Resolves once the current chain settles. Test-only — production code
   * does not block on the queue. New `enqueue` calls during/after `drain()`
   * are NOT awaited by this call.
   */
  async drain(): Promise<void> {
    await this.chain;
  }

  status(): ExtractionQueueStatus {
    return {
      pending: this.pendingCount,
      in_flight: this.inFlight,
      succeeded: this.succeededCount,
      failed: this.failedCount,
    };
  }

  private async processOne(
    attachment_id: string,
  ): Promise<'succeeded' | 'failed' | 'skipped'> {
    const start = performance.now();
    // Read entity to get local_path. If the entity is gone (deleted between
    // enqueue and processing), log warn and skip — not fatal.
    let absPath: string | Buffer | undefined;
    let pageCountHint: number | undefined;
    // Story 26.4 review: a blob that can't be read for good (too large, missing,
    // damaged, no store) is an extraction failure, not a silent skip.
    let readFailure: unknown;
    try {
      const entity = await readEntity(this.ctx.dataRepoRoot, 'attachment', attachment_id);
      const fm = entity.frontmatter as Record<string, unknown>;
      // Story 26.4 — a blob record: extract from its bytes via the content accessor.
      if (fm.storage === 'blob') {
        pageCountHint = typeof fm.page_count === 'number' ? fm.page_count : undefined;
        try {
          absPath = await readAttachmentBuffer({ dataRepoRoot: this.ctx.dataRepoRoot, blobStore: this.ctx.blobStore }, fm, { maxBytes: 100 * 1024 * 1024 });
        } catch (err) {
          // The store is unreachable right now: retry later (bounded), stay pending.
          if (err instanceof BlobUnavailableError) {
            const tries = (this.busyRetries.get(attachment_id) ?? 0) + 1;
            if (tries <= 5) {
              this.busyRetries.set(attachment_id, tries);
              this.ctx.logger.warn({ attachment_id, tries }, 'extraction_queue: blob store unavailable — will retry');
              setTimeout(() => this.enqueue(attachment_id), 30_000 * tries).unref();
            } else {
              this.busyRetries.delete(attachment_id);
              this.ctx.logger.warn({ attachment_id }, 'extraction_queue: blob store unavailable 5 times — left pending for the next startup');
            }
            return 'skipped';
          }
          readFailure = err;
        }
      } else {
      const localPath = typeof fm.local_path === 'string' ? fm.local_path : undefined;
      if (localPath === undefined) {
        this.ctx.logger.warn(
          { attachment_id },
          'extraction_queue: entity missing local_path — skipping',
        );
        return 'skipped';
      }
      // Story 14.3 review P13 — containment defense. `local_path` is read
      // from the entity file on disk; a tampered entity could plant
      // `../../etc/passwd`. Resolve via path.resolve then realpath, then
      // assert the result lives under the data repo's realpath. Mirrors
      // executeAttachment's prefix+realpath defense (Story 3.1).
      const dataRootReal = await realpath(this.ctx.dataRepoRoot).catch(() =>
        path.resolve(this.ctx.dataRepoRoot),
      );
      const resolved = path.resolve(dataRootReal, localPath);
      const resolvedReal = await realpath(resolved).catch(() => resolved);
      if (
        resolvedReal !== dataRootReal &&
        !resolvedReal.startsWith(dataRootReal + path.sep)
      ) {
        this.ctx.logger.warn(
          { attachment_id, local_path: localPath },
          'extraction_queue: local_path escapes data_repo_root — skipping (entity tampered?)',
        );
        return 'skipped';
      }
      absPath = resolvedReal;
      pageCountHint = typeof fm.page_count === 'number' ? fm.page_count : undefined;
      }
    } catch (err) {
      this.ctx.logger.warn(
        { err, attachment_id },
        'extraction_queue: readEntity failed — skipping',
      );
      return 'skipped';
    }

    // Run extraction. On ExtractError, update entity with status=failed.
    try {
      if (readFailure !== undefined) throw readFailure;
      if (absPath === undefined) return 'skipped';
      const result = await extractPdfText(absPath, { timeoutMs: 30_000 });
      const finalStatus = await completeAttachmentExtraction(this.ctx, {
        attachment_id,
        result,
        error: null,
      });
      this.ctx.logger.info(
        {
          msg: 'extraction_done',
          attachment_id,
          status: finalStatus,
          duration_ms: Math.round(performance.now() - start),
          page_count: result.pageCount,
          ...(pageCountHint !== undefined ? { page_count_hint: pageCountHint } : {}),
        },
        'extraction_done',
      );
      return 'succeeded';
    } catch (err) {
      // Story 25.2 review: the write queue was busy — that is not an
      // extraction failure. Retry later (bounded) and leave the attachment
      // `pending` rather than writing `failed`.
      if (isRepoBusyError(err)) {
        const tries = (this.busyRetries.get(attachment_id) ?? 0) + 1;
        if (tries <= 5) {
          this.busyRetries.set(attachment_id, tries);
          this.ctx.logger.warn({ attachment_id, tries }, 'extraction_queue: write queue busy — will retry');
          setTimeout(() => this.enqueue(attachment_id), 2000 * tries).unref();
        } else {
          this.busyRetries.delete(attachment_id);
          this.ctx.logger.warn({ attachment_id }, 'extraction_queue: write queue busy 5 times — left pending for the next startup');
        }
        return 'skipped';
      }
      this.busyRetries.delete(attachment_id);
      const extractErr =
        err instanceof ExtractError
          ? err
          : new ExtractError(
              'UNKNOWN',
              err instanceof Error ? err.message : String(err),
            );
      try {
        await completeAttachmentExtraction(this.ctx, {
          attachment_id,
          result: null,
          error: extractErr,
        });
      } catch (commitErr) {
        // completeAttachmentExtraction throws if the withTransaction fails;
        // log + swallow so the queue keeps running on subsequent items.
        this.ctx.logger.error(
          { err: commitErr, attachment_id },
          'extraction_queue: completeAttachmentExtraction failed on failure path',
        );
      }
      this.ctx.logger.warn(
        {
          msg: 'extraction_failed',
          attachment_id,
          error_code: extractErr.code,
          error_message: extractErr.message,
          duration_ms: Math.round(performance.now() - start),
        },
        'extraction_failed',
      );
      return 'failed';
    }
  }
}
