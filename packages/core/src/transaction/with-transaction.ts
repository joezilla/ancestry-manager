import {
  notifyCommitted,
  type CommittedEntityChange,
  type CommittedStagedWrite,
} from './commit-listeners.js';
import {
  recordPendingDelete,
  recordPendingWrite,
  runWithPendingOverlay,
} from './pending-overlay.js';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { countEvent, perfEnabled, recordSpan } from '../perf/index.js';
import { withRepoWriteLock } from './repo-write-lock.js';
import { mapLimit } from '../util/map-limit.js';
import path from 'node:path';
import { parseFrontmatter, serializeFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { entityFilePath, entityPathCandidates, InvalidEntityIdError } from '../canonical-store/paths.js';
import { refreshRepoLayout } from '../canonical-store/layout.js';
import {
  gitAdd,
  committablePaths,
  restoreSnapshot,
  snapshotPaths,
  type CommitMeta,
} from '../git/index.js';
import { type IndexDatabase } from '../index-db/database.js';
import { deleteEntity as deleteIndexEntity, upsertEntity } from '../index-db/upsert.js';
import { saveAttachmentTextToCache } from '../index-db/attachment-text.js';
import {
  deleteStagedWriteRow,
  upsertStagedWriteRow,
  type StagedWriteRow,
} from '../index-db/staged-writes.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import type { EntityFile, Provenance } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { claimRequest, getProcessedRequest, getProcessedRequestRow, recordProcessedRequest } from './idempotency.js';
import type { CommitIdentity } from '../git/identity.js';
import { advanceIndexHead, type AppCommit } from '../git/index-head.js';
import { emptyIndexedWrites, writesCoverCommit, type IndexedWrites } from '../git/index-coverage.js';
import { gitCommitDetailed, gitCommitEmptyDetailed } from '../git/commit.js';

/**
 * Context object passed to the user function inside withTransaction().
 *
 * Provides the staged-write primitives. Each method appends to an internal
 * action list; nothing is persisted until withTransaction()'s outer wrapper
 * commits successfully. On failure the wrapper rolls back both git and the
 * SQLite transaction.
 */
export interface TransactionContext {
  /**
   * Write or update an entity file. Validates against the JSON Schema for
   * its type. Returns the same EntityFile passed in (for chaining).
   */
  writeEntity(type: EntityType, file: EntityFile): EntityFile;

  /** Mark an entity for deletion within this transaction. */
  deleteEntity(type: EntityType, id: string): void;

  /**
   * Write a non-entity artifact (fidelity report, exported GEDCOM file,
   * backup metadata) under the data repo. The file is included in the same
   * git commit as the entity writes.
   *
   * Constraints (enforced when the transaction applies):
   *   - `relativePath` must be POSIX-style and relative.
   *   - It must live under one of: `reports/`, `attachments/`, `staging/`,
   *     `exports/`. Anything else is rejected to keep the canonical entity
   *     directories untouched by this escape hatch.
   *   - No path traversal (`..`) is allowed.
   *
   * Per project-context.md Top 10 Rule 1: this is the ONLY supported way to
   * write non-entity files inside `withTransaction`. Direct `fs.writeFile`
   * from feature code is forbidden.
   */
  writeFile(relativePath: string, contents: string): void;

  /**
   * Delete a non-entity file written earlier with `writeFile` (same path
   * discipline). Missing files are fine. The deletion is part of the commit.
   */
  deleteFile(relativePath: string): void;

  /**
   * Upsert a row into the `staged_writes` table inside the same SQLite
   * transaction as the entity-index updates. Used by `core/staging` for the
   * stage/approve/reject flow: the staging markdown file is written via
   * `writeFile()` and the mirrored index row goes through this method, so
   * both share the same atomic boundary (and rollback together if any later
   * step fails).
   */
  upsertStagedWrite(row: StagedWriteRow): void;

  /**
   * Delete a row from the `staged_writes` table inside the same SQLite
   * transaction. Used by `core/staging/rebuild` and by future merge logic.
   */
  deleteStagedWrite(requestId: string): void;

  /**
   * INSERT a row into the `attachment_text` FTS5 virtual table
   * inside the same SQLite transaction as the entity-index updates. Used by
   * `create_attachment` (for sync-extracted small PDFs) and by
   * `completeAttachmentExtraction` (for the background queue). Narrow typed
   * surface intentionally — no generic `db.exec` escape hatch.
   *
   * NAMING NOTE (review P17): this is named `upsert*` for consistency with
   * `upsertStagedWrite`, but the implementation only INSERTs. FTS5 has no
   * ON CONFLICT — callers that need upsert semantics MUST queue
   * `deleteAttachmentText(id)` first. `withTransaction`'s
   * `processed_requests` idempotency table prevents accidental duplicates
   * on retries (request_id is unique-per-write).
   */
  upsertAttachmentText(row: AttachmentTextRow): void;

  /**
   * DELETE all FTS5 rows for an attachment_id from
   * `attachment_text`. Used by `completeAttachmentExtraction` before a
   * re-INSERT (FTS5 lacks ON CONFLICT, so the upsert pattern is delete-then-
   * insert).
   */
  deleteAttachmentText(attachment_id: string): void;
}

/** Narrow row shape for `attachment_text` FTS5 inserts. */
export interface AttachmentTextRow {
  attachment_id: string;
  page_number: number;
  content: string;
  sha256_of_content: string;
}

/** Allowed top-level directories for `tx.writeFile`. */
const ALLOWED_WRITE_FILE_ROOTS = ['reports', 'attachments', 'staging', 'exports', 'translations'];

/** How many of a transaction's file writes run at once. */
export const TX_WRITE_CONCURRENCY = Number(process.env.ANCESTRY_TX_WRITE_CONCURRENCY) > 0 ? Number(process.env.ANCESTRY_TX_WRITE_CONCURRENCY) : 16;

export interface WithTransactionOptions {
  /** Required: the data repo root path. */
  dataRepoRoot: string;
  /** Required: an opened IndexDatabase. */
  index: IndexDatabase;
  /** Required: an initialized SchemaValidator. */
  validator: SchemaValidator;
  /** Required: identifying metadata for the commit message. */
  meta: Omit<CommitMeta, 'requestId' | 'provenance'> & {
    /** ULID for idempotency. If the same requestId is seen twice, the second call is a no-op. */
    requestId: string;
    /** Who initiated this transaction. */
    provenance: Provenance;
  };
  /**
   * Optional git identity override (name + email) for the commit author.
   * Production callers pass the user's git config; tests pass a deterministic
   * identity.
   */
  identity?: CommitIdentity;
  /** For deterministic tests. Defaults to new Date().toISOString(). */
  now?: () => string;
  /**
   * When true, skip the `git add` + `git commit` step. The
   * file writes + index updates still happen + are recorded in
   * `processed_requests`. The returned `commitSha` will be undefined.
   * Caller is responsible for producing a git commit later (e.g., via
   * `flushBatchCommits` for chunked-commit grouping).
   */
  skipGitCommit?: boolean;
  /**
   * When the transaction writes no file, still make a commit
   * (HEAD's tree, one parent) carrying `meta`: an all-rejected merge records
   * its decisions. Ignored with `skipGitCommit`.
   */
  allowEmptyCommit?: boolean;
  /**
   * I-5 — false leaves the `processed_requests` row to the
   * caller, for a `skipGitCommit` caller that records its own result only
   * once its commit exists (a retry after a failed commit must run again,
   * not answer a result that never reached git). Default true.
   */
  recordRequest?: boolean;
  /**
   * Observability hook for idempotent replays. When the
   * request_id has already been processed, this callback fires BEFORE
   * the cached result is returned. Used by HTTP write routes to set
   * an `x-replayed: true` response header and emit a structured log.
   */
  onReplay?: (info: { requestId: string; originalProcessedAt: string }) => void;
}

export interface TransactionResult<T = unknown> {
  /** True if the operation succeeded (or was an idempotent replay). */
  ok: boolean;
  /** SHA of the new commit, or the SHA of the original commit on idempotent replay. */
  commitSha?: string;
  /** User function's return value. */
  data?: T;
  /** Validation errors that aborted the transaction. */
  errors?: Array<{ path: string; message: string }>;
  /** True if this was an idempotent replay (request_id already processed). */
  replayed?: boolean;
  /** Entities this transaction wrote or deleted (absent on replay). */
  changes?: CommittedEntityChange[];
  /**
   * Repo-relative (POSIX) paths this transaction wrote or
   * deleted. Callers that commit themselves (`skipGitCommit`, bulk
   * approve/reject) stage and commit exactly these, never `git add -A`.
   * Absent on replay.
   */
  writtenPaths?: string[];
  /**
   * For `skipGitCommit` callers that commit themselves
   * (bulk approve/reject): put this transaction's paths back exactly as they
   * were before it (contents and index), touching nothing else.
   */
  rollback?: () => Promise<void>;
  /**
   * For `skipGitCommit` callers that commit themselves: what this
   * transaction put into the index, path by path, so their commit can move
   * index-head only when it records exactly that (I-13). Absent on replay.
   */
  indexed?: IndexedWrites;
}

/**
 * Wrap a logical operation in an atomic boundary:
 *   1. Check idempotency: if request_id already processed, return stored response.
 *   2. Run user function, which queues writes/deletes via the context.
 *   3. Apply all writes to disk (canonical store).
 *   4. Validate each new/updated file's frontmatter against its JSON Schema.
 *      On failure: rollback everything.
 *   5. Update the SQLite index (within a SQLite transaction).
 *   6. `git add` + `git commit` with the structured message.
 *      On failure: rollback git + roll back index transaction (best-effort).
 *   7. Record request_id in processed_requests.
 *
 * Per project-context.md Top 10 Rule 1: never write to the canonical store
 * outside this function. Direct calls to writeEntityFile() are forbidden.
 */
export async function withTransaction<T>(
  opts: WithTransactionOptions,
  fn: (tx: TransactionContext) => T | Promise<T>,
): Promise<TransactionResult<T>> {
  // The whole transaction — idempotency check, read-modify-write
  // in `fn`, file writes, index, commit — runs under the repo write lock, so
  // concurrent writers never interleave (and two retries of one request_id
  // can't both execute). Re-entrant for callers already holding the lock.
  // Fast path: a pure idempotent replay needs no lock (and must not get a
  // busy error under load). The check is repeated inside the lock.
  const replay = getProcessedRequest(opts.index, opts.meta.requestId);
  if (replay !== null) return runTransaction(opts, fn);
  // Claim the id for this branch while it runs, so the same id
  // on another branch (another write lock) can't apply at the same moment.
  const release = claimRequest(opts.index, opts.meta.requestId);
  try {
    return await withRepoWriteLock(opts.dataRepoRoot, 'tx', () => runTransaction(opts, fn));
  } finally {
    release();
  }
}

async function runTransaction<T>(
  opts: WithTransactionOptions,
  fn: (tx: TransactionContext) => T | Promise<T>,
): Promise<TransactionResult<T>> {
  const { dataRepoRoot, index, validator, meta } = opts;
  // Re-read the layout marker under the write lock, so a
  // marker that arrived by pull, reset or revert is honoured by this write
  // (a stale layout would move records back and delete the real copy).
  try {
    refreshRepoLayout(dataRepoRoot);
  } catch (err) {
    return { ok: false, errors: [{ path: '/', message: (err as Error).message }] };
  }

  // Phase timings (perf mode only; one boolean check when off).
  // `phase(name)` records the time since the previous mark, so the code below
  // keeps its exact structure and early returns.
  const perfOn = perfEnabled();
  const tStart = perfOn ? performance.now() : 0;
  let tMark = tStart;
  const phase = (name: string): void => {
    if (!perfOn) return;
    const now = performance.now();
    recordSpan(name, now - tMark);
    tMark = now;
  };
  // A failed transaction records its total time as `tx.failed{stage=…}`, so
  // the slow, contended failures are not missing from the numbers.
  const failed = (stage: string): void => {
    if (perfOn) recordSpan('tx.failed', performance.now() - tStart, { stage });
  };

  // Idempotency check
  const existing = getProcessedRequest(index, meta.requestId);
  if (existing !== null) {
    const stored = existing as TransactionResult<T>;
    // Optional `onReplay` observability hook. Callers (HTTP
    // write-route-helper) use it to set the `x-replayed: true` response
    // header + emit a structured log line. The hook fires with the
    // original `processed_at` for forensics.
    if (opts.onReplay) {
      const rowMeta = getProcessedRequestRow(index, meta.requestId);
      try {
        opts.onReplay({
          requestId: meta.requestId,
          originalProcessedAt: rowMeta?.processed_at ?? '',
        });
      } catch {
        // Observability errors must not corrupt the replay path.
      }
    }
    countEvent('tx.replayed');
    return { ...stored, replayed: true };
  }
  phase('tx.idempotency');

  // Collect actions
  const writes: Array<{ type: EntityType; file: EntityFile }> = [];
  const deletes: Array<{ type: EntityType; id: string }> = [];
  const fileWrites: Array<{ relativePath: string; contents: string }> = [];
  const fileDeletes: string[] = [];
  const stagedWriteOps: Array<
    { kind: 'upsert'; row: StagedWriteRow } | { kind: 'delete'; requestId: string }
  > = [];
  // Attachment_text FTS5 ops. `deletes` carry attachment_id;
  // `upserts` carry the row to write after the delete (or alone for plain
  // inserts).
  const attachmentTextOps: Array<
    { kind: 'upsert'; row: AttachmentTextRow } | { kind: 'delete'; attachment_id: string }
  > = [];
  const ctx: TransactionContext = {
    writeEntity(type, file) {
      writes.push({ type, file });
      recordPendingWrite(type, file);
      return file;
    },
    deleteEntity(type, id) {
      deletes.push({ type, id });
      recordPendingDelete(type, id);
    },
    writeFile(relativePath, contents) {
      fileWrites.push({ relativePath, contents });
    },
    deleteFile(relativePath) {
      fileDeletes.push(relativePath);
    },
    upsertStagedWrite(row) {
      stagedWriteOps.push({ kind: 'upsert', row });
    },
    deleteStagedWrite(requestId) {
      stagedWriteOps.push({ kind: 'delete', requestId });
    },
    upsertAttachmentText(row) {
      attachmentTextOps.push({ kind: 'upsert', row });
    },
    deleteAttachmentText(attachment_id) {
      attachmentTextOps.push({ kind: 'delete', attachment_id });
    },
  };

  // Run user function. The user fn may be sync or async — we await
  // unconditionally so async read-modify-write operations (which load an
  // existing entity via `await readEntity(...)` BEFORE calling
  // `tx.writeEntity(...)`) queue their writes before validation runs.
  let userResult: T;
  try {
    // Queued writes are visible to readEntity() inside fn.
    userResult = await runWithPendingOverlay(dataRepoRoot, async () => fn(ctx));
  } catch (err) {
    const e = err as Error;
    failed('user_fn');
    return { ok: false, errors: [{ path: '/', message: e.message }] };
  }
  phase('tx.user_fn');

  // Validate every entity write
  const validationErrors: Array<{ path: string; message: string }> = [];
  for (const w of writes) {
    const result = validator.validate(w.type, w.file.frontmatter);
    if (!result.ok && result.errors) {
      for (const err of result.errors) {
        validationErrors.push({
          path: `${w.file.frontmatter.id}${err.path}`,
          message: err.message,
        });
      }
    }
  }
  // Validate every non-entity file write (path discipline only — no schema).
  for (const f of fileWrites) {
    const err = validateWriteFilePath(f.relativePath);
    if (err) validationErrors.push({ path: f.relativePath, message: err });
  }
  for (const rel of fileDeletes) {
    const err = validateWriteFilePath(rel);
    if (err) validationErrors.push({ path: rel, message: err });
  }
  if (validationErrors.length > 0) {
    failed('validate');
    return { ok: false, errors: validationErrors };
  }
  phase('tx.validate');

  // Every path this transaction may touch, computed before any
  // write, so a rollback restores exactly these (and nothing of another
  // writer's), even after a partial failure.
  const toRel = (abs: string): string => path.relative(dataRepoRoot, abs).split(path.sep).join('/');
  // A copy of a written or deleted entity in the OTHER layout
  // (flat vs bucketed) is removed in the same transaction, so an entity is
  // never in two places. Only copies that exist are touched (one probe each).
  // Every entity path is resolved once, here. A write
  // needs the current layout's path (an id that can't be bucketed in a
  // bucketed repo is a validation error, not a throw); a delete targets the
  // first candidate (flat for such an id), and any other existing copy is a
  // stray removed below.
  const writePaths = new Map<(typeof writes)[number], string>();
  const pathErrors: Array<{ path: string; message: string }> = [];
  for (const w of writes) {
    try {
      writePaths.set(w, entityFilePath(dataRepoRoot, w.type, String(w.file.frontmatter.id)));
    } catch (err) {
      if (!(err instanceof InvalidEntityIdError)) throw err;
      pathErrors.push({ path: String(w.file.frontmatter.id), message: err.message });
    }
  }
  if (pathErrors.length > 0) {
    failed('validate');
    return { ok: false, errors: pathErrors };
  }
  const deletePath = (d: (typeof deletes)[number]): string => entityPathCandidates(dataRepoRoot, d.type, d.id)[0]!;
  let strays: string[];
  try {
    strays = await existingOtherLayoutCopies(dataRepoRoot, [
      ...writes.map((w) => ({ type: w.type, id: String(w.file.frontmatter.id), primary: writePaths.get(w)! })),
      ...deletes.map((d) => ({ type: d.type, id: d.id, primary: deletePath(d) })),
    ]);
  } catch (err) {
    failed('fs_write');
    return { ok: false, errors: [{ path: '/', message: `layout probe failed: ${(err as Error).message}` }] };
  }
  const intendedRelPaths = [
    ...writes.map((w) => toRel(writePaths.get(w)!)),
    ...deletes.map((d) => toRel(deletePath(d))),
    ...strays.map(toRel),
    ...fileWrites.map((f) => toRel(path.join(dataRepoRoot, f.relativePath))),
    ...fileDeletes.map((rel) => toRel(path.join(dataRepoRoot, rel))),
  ];
  // Snapshot what those paths hold now, so a rollback restores exactly that
  // (another writer's uncommitted file at the same path survives).
  let snapshot: Awaited<ReturnType<typeof snapshotPaths>>;
  try {
    snapshot = await snapshotPaths(dataRepoRoot, intendedRelPaths);
  } catch (err) {
    failed('fs_write');
    return { ok: false, errors: [{ path: '/', message: `snapshot failed: ${(err as Error).message}` }] };
  }
  const rollback = async (): Promise<void> => {
    try {
      await restoreSnapshot(dataRepoRoot, snapshot);
    } catch {
      // tolerate — best effort, as before
    }
  };

  // Apply file writes. Concurrently (bounded), applying only the
  // LAST operation per path in the order entity writes → entity deletes →
  // file writes → file deletes — the same final state the sequential loops
  // produced (the pending overlay makes a later write to an entity carry the
  // earlier one's changes).
  const writtenPaths: string[] = [];
  type FsOp = { abs: string; run: () => Promise<unknown> };
  // On case-insensitive file systems (macOS, Windows) two
  // spellings of one file must collapse to one op, never run concurrently.
  const foldCase = process.platform === 'darwin' || process.platform === 'win32';
  const opKey = (abs: string): string => (foldCase ? abs.normalize('NFC').toLowerCase() : abs.normalize('NFC'));
  const ops = new Map<string, FsOp>();
  const lastOp = { set: (abs: string, op: FsOp): void => void ops.set(opKey(abs), op) };
  // Each entity is serialized once: those bytes are written, and the index gets
  // the file as it reads back from them, exactly what a re-index or a rebuild
  // of the file gives (the in-memory file can differ: an empty body reads back
  // as a newline). Sync no longer re-indexes the app's own commits (I-13), so
  // the live index must already equal the re-indexed one.
  const readBack = new Map<(typeof writes)[number], EntityFile>();
  // What the index is given, by path: the final text of each written path,
  // the removed paths, and which paths' index rows this transaction sets.
  // An index-head advance checks the commit against it (I-13).
  const indexed = emptyIndexedWrites();
  const wrote = (abs: string, text: string, entity: boolean): void => {
    const rel = toRel(abs);
    indexed.written.set(rel, text);
    indexed.removed.delete(rel);
    if (entity) indexed.entityPaths.add(rel);
    else indexed.entityPaths.delete(rel);
  };
  const removed = (abs: string, entity: boolean): void => {
    const rel = toRel(abs);
    indexed.removed.add(rel);
    indexed.written.delete(rel);
    if (entity) indexed.entityPaths.add(rel);
    else indexed.entityPaths.delete(rel);
  };
  for (const w of writes) {
    const abs = writePaths.get(w)!;
    let text: string;
    try {
      text = serializeFrontmatter(w.file);
      readBack.set(w, parseFrontmatter(text));
    } catch (err) {
      failed('validate');
      return { ok: false, errors: [{ path: String(w.file.frontmatter.id), message: `the entity does not read back: ${(err as Error).message}` }] };
    }
    wrote(abs, text, true);
    lastOp.set(abs, {
      abs,
      run: async () => {
        await mkdir(path.dirname(abs), { recursive: true });
        await writeFile(abs, text, 'utf8');
      },
    });
  }
  for (const d of deletes) {
    const abs = deletePath(d);
    removed(abs, true);
    lastOp.set(abs, { abs, run: () => rm(abs, { force: true }) });
  }
  // Other-layout copies are removed only AFTER every
  // write has landed, so a reader probing both layouts never finds neither.
  const strayOps: FsOp[] = strays.filter((abs) => !ops.has(opKey(abs))).map((abs) => ({ abs, run: () => rm(abs, { force: true }) }));
  for (const op of strayOps) removed(op.abs, true);
  for (const f of fileWrites) {
    const abs = path.join(dataRepoRoot, f.relativePath);
    wrote(abs, f.contents, false);
    lastOp.set(abs, {
      abs,
      run: async () => {
        await mkdir(path.dirname(abs), { recursive: true });
        await writeFile(abs, f.contents, 'utf8');
      },
    });
  }
  for (const rel of fileDeletes) {
    const abs = path.join(dataRepoRoot, rel);
    removed(abs, false);
    lastOp.set(abs, { abs, run: () => rm(abs, { force: true }) });
  }
  for (const op of stagedWriteOps) {
    if (op.kind === 'upsert') {
      indexed.stagedPaths.add(op.row.file_path.split(path.sep).join('/'));
      indexed.stagedRequestIds.add(op.row.request_id);
    } else indexed.stagedRequestIds.add(op.requestId);
  }
  try {
    // mapLimit stops on the first error and waits for in-flight writes, so
    // the rollback below never races with a write that is still running.
    await mapLimit([...ops.values()], TX_WRITE_CONCURRENCY, async (op) => {
      await op.run();
      writtenPaths.push(op.abs);
    });
    await mapLimit(strayOps, TX_WRITE_CONCURRENCY, async (op) => {
      await op.run();
      writtenPaths.push(op.abs);
    });
  } catch (err) {
    // Best-effort rollback of partial file writes — own paths only.
    countEvent('tx.rollback_restore', { reason: 'fs_write' });
    await rollback();
    const e = err as Error;
    failed('fs_write');
    return { ok: false, errors: [{ path: '/', message: `file I/O failed: ${e.message}` }] };
  }
  phase('tx.fs_write');

  // Update index in a SQLite transaction
  try {
    index.transaction(() => {
      for (const w of writes) {
        const relPath = path.relative(dataRepoRoot, writePaths.get(w)!);
        upsertEntity(index, { type: w.type, filePath: relPath, file: readBack.get(w)! });
      }
      for (const d of deletes) {
        deleteIndexEntity(index, d.id);
      }
      for (const op of stagedWriteOps) {
        if (op.kind === 'upsert') {
          upsertStagedWriteRow(index, op.row);
        } else {
          deleteStagedWriteRow(index, op.requestId);
        }
      }
      // Apply attachment_text FTS5 ops in the SAME ORDER they
      // were queued. FTS5 lacks ON CONFLICT, so callers that need
      // upsert-semantics queue `deleteAttachmentText(id)` BEFORE their
      // `upsertAttachmentText(...)` calls for the same id (the pattern used
      // by `completeAttachmentExtraction`'s re-extract path). The loop does
      // NOT reorder ops; the contract is on the caller. See upsert.ts:191
      // for the entity_fts equivalent.
      const deleteStmt = index.db.prepare(
        'DELETE FROM attachment_text WHERE attachment_id = ?',
      );
      const insertStmt = index.db.prepare(
        'INSERT INTO attachment_text (attachment_id, page_number, content, sha256_of_content) VALUES (?, ?, ?, ?)',
      );
      for (const op of attachmentTextOps) {
        if (op.kind === 'delete') {
          deleteStmt.run(op.attachment_id);
        } else {
          insertStmt.run(
            op.row.attachment_id,
            op.row.page_number,
            op.row.content,
            op.row.sha256_of_content,
          );
        }
      }
    });
  } catch (err) {
    // Roll back file writes — own paths only.
    countEvent('tx.rollback_restore', { reason: 'index' });
    await rollback();
    const e = err as Error;
    failed('index');
    return { ok: false, errors: [{ path: '/', message: `index update failed: ${e.message}` }] };
  }
  phase('tx.index');

  // Stage + commit to git
  // `skipGitCommit` defers the git commit to a later flush
  // (chunked-commit grouping via `flushBatchCommits`). The staging file
  // remains uncommitted in the working tree until the chunk fires; the
  // server-side recovery hook commits orphaned files on startup.
  let commitSha: string | undefined;
  if (!opts.skipGitCommit) {
    try {
      // Only paths git can commit (a deleted-but-never-tracked path has
      // nothing to commit, and an empty list must not commit anything).
      const relPaths = await committablePaths(dataRepoRoot, writtenPaths.map(toRel));
      let commit: AppCommit | undefined;
      if (relPaths.length > 0) {
        await gitAdd(dataRepoRoot, relPaths);
        commit = await gitCommitDetailed(
          dataRepoRoot,
          {
            ...meta,
            requestId: meta.requestId,
            provenance: meta.provenance,
          },
          opts.identity,
          // Commit exactly this transaction's paths.
          relPaths,
        );
      } else if (opts.allowEmptyCommit) {
        commit = await gitCommitEmptyDetailed(dataRepoRoot, { ...meta, requestId: meta.requestId, provenance: meta.provenance }, opts.identity);
      }
      if (commit) {
        commitSha = commit.sha;
        // The index already holds this commit's changes: index-head moves with it,
        // only when the commit records exactly what was indexed (I-13).
        await advanceIndexHead(dataRepoRoot, commit, { index, covers: (changes) => writesCoverCommit(indexed, changes) });
      }
    } catch (err) {
      // Best-effort rollback. Index is harder to roll back from here without a
      // full rebuild, so we record a pseudo-failure and recommend the operator
      // run rebuildIndex. In practice git failures at this stage are rare:
      // commit failures usually mean nothing staged (which means our writes
      // already failed) or pre-commit-hook rejection (treated as transient).
      countEvent('tx.rollback_restore', { reason: 'git' });
      await rollback();
      const e = err as Error;
      failed('git');
      return { ok: false, errors: [{ path: '/', message: `git commit failed: ${e.message}` }] };
    }
    phase('tx.git');
  }

  // Save the PDF text this write indexed to the text cache, so a
  // rebuild from a new index restores it without reading the PDF again. After
  // the commit, best effort: a failed cache write never fails the write.
  const textIds = attachmentTextOps.filter((op) => op.kind === 'upsert').map((op) => (op as { row: AttachmentTextRow }).row.attachment_id);
  if (textIds.length > 0) {
    const cached = await saveAttachmentTextToCache(index, textIds);
    if (cached.failed > 0) countEvent('tx.attachment_text_cache_failed', undefined, cached.failed);
    phase('tx.text_cache');
  }

  // Record idempotency entry. When `skipGitCommit` is true, `commitSha`
  // is undefined; the replay path returns this same undefined.
  const result: TransactionResult<T> = commitSha
    ? { ok: true, commitSha, data: userResult }
    : { ok: true, data: userResult };
  if (opts.recordRequest !== false) recordProcessedRequest(index, meta.requestId, result, opts.now ? { now: opts.now() } : {});
  phase('tx.record');

  // Tell listeners (the server's live-update event) what changed.
  const changes: CommittedEntityChange[] = [
    ...writes.map((w) => ({ type: w.type, id: String(w.file.frontmatter.id), op: 'upsert' as const })),
    ...deletes.map((d) => ({ type: d.type, id: d.id, op: 'delete' as const })),
  ];
  const stagedWrites: CommittedStagedWrite[] = stagedWriteOps.map((op) =>
    op.kind === 'upsert'
      ? {
          request_id: op.row.request_id,
          status: op.row.status,
          target_entity: op.row.target_entity,
          operation: op.row.operation,
        }
      : { request_id: op.requestId, status: 'deleted', target_entity: null, operation: null },
  );
  notifyCommitted(dataRepoRoot, {
    changes,
    stagedWrites,
    operation: meta.operation,
    requestId: meta.requestId,
    provenance: meta.provenance,
    ...(commitSha ? { commitSha } : {}),
  });
  phase('tx.listeners');
  if (perfOn) recordSpan('tx.total', performance.now() - tStart);

  return {
    ...result,
    changes,
    writtenPaths: writtenPaths.map(toRel),
    ...(opts.skipGitCommit ? { rollback: () => restoreSnapshot(dataRepoRoot, snapshot), indexed } : {}),
  };
}

/**
 * Enforce path discipline for `tx.writeFile`. Returns an error message string
 * if the path is rejected, or null if it's acceptable.
 *
 * Rules:
 *   - Must not be absolute.
 *   - Must not contain `..` segments (no traversal escape).
 *   - Must use POSIX `/` separators (we accept `\` but normalize for the check).
 *   - First segment must be one of ALLOWED_WRITE_FILE_ROOTS.
 *   - Must not collide with an entity directory (people, sources, etc.).
 */
function validateWriteFilePath(relativePath: string): string | null {
  if (relativePath.length === 0) return 'empty path';
  // Reject absolute paths in either POSIX or Windows form (defense in depth).
  if (path.posix.isAbsolute(relativePath) || /^[A-Za-z]:[\\/]/.test(relativePath)) {
    return 'absolute paths are forbidden';
  }
  const normalized = relativePath.replace(/\\/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((s) => s === '..')) return "path traversal ('..') is forbidden";
  const root = segments[0];
  if (root === undefined) return 'empty path after normalization';
  if (!ALLOWED_WRITE_FILE_ROOTS.includes(root)) {
    return `writeFile is restricted to ${ALLOWED_WRITE_FILE_ROOTS.join(', ')}; got '${root}'`;
  }
  return null;
}

/**
 * Existing copies of these entities in the layout that is not
 * the repo's current one (the write path is always the current layout).
 */
async function existingOtherLayoutCopies(
  dataRepoRoot: string,
  entities: Array<{ type: EntityType; id: string; primary: string }>,
): Promise<string[]> {
  const probes = new Set<string>();
  for (const { type, id, primary } of entities) {
    for (const p of entityPathCandidates(dataRepoRoot, type, id)) if (p !== primary) probes.add(p);
  }
  const out: string[] = [];
  // Bounded, like the writes (a whole batch approval can touch thousands).
  await mapLimit([...probes], TX_WRITE_CONCURRENCY, async (p) => {
    try {
      if ((await stat(p)).isFile()) out.push(p);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
    }
  });
  return out;
}
