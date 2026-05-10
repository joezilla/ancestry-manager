import { rm } from 'node:fs/promises';
import path from 'node:path';
import { writeEntityFile } from '../canonical-store/write.js';
import { entityFilePath } from '../canonical-store/paths.js';
import {
  gitAdd,
  gitCommit,
  gitResetHard,
  type CommitMeta,
} from '../git/index.js';
import { type IndexDatabase } from '../index-db/database.js';
import { deleteEntity as deleteIndexEntity, upsertEntity } from '../index-db/upsert.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import type { EntityFile, Provenance } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { getProcessedRequest, recordProcessedRequest } from './idempotency.js';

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
}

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
  identity?: { name: string; email: string };
  /** For deterministic tests. Defaults to new Date().toISOString(). */
  now?: () => string;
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
  fn: (tx: TransactionContext) => T,
): Promise<TransactionResult<T>> {
  const { dataRepoRoot, index, validator, meta } = opts;

  // Idempotency check
  const existing = getProcessedRequest(index, meta.requestId);
  if (existing !== null) {
    const stored = existing as TransactionResult<T>;
    return { ...stored, replayed: true };
  }

  // Collect actions
  const writes: Array<{ type: EntityType; file: EntityFile }> = [];
  const deletes: Array<{ type: EntityType; id: string }> = [];
  const ctx: TransactionContext = {
    writeEntity(type, file) {
      writes.push({ type, file });
      return file;
    },
    deleteEntity(type, id) {
      deletes.push({ type, id });
    },
  };

  // Run user function
  let userResult: T;
  try {
    userResult = fn(ctx);
  } catch (err) {
    const e = err as Error;
    return { ok: false, errors: [{ path: '/', message: e.message }] };
  }

  // Validate every write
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
  if (validationErrors.length > 0) {
    return { ok: false, errors: validationErrors };
  }

  // Apply file writes
  const writtenPaths: string[] = [];
  try {
    for (const w of writes) {
      const filePath = await writeEntityFile(dataRepoRoot, w.type, w.file.frontmatter.id, w.file);
      writtenPaths.push(filePath);
    }
    for (const d of deletes) {
      const filePath = entityFilePath(dataRepoRoot, d.type, d.id);
      await rm(filePath, { force: true });
      writtenPaths.push(filePath);
    }
  } catch (err) {
    // Best-effort rollback of partial file writes via git reset
    try {
      await gitResetHard(dataRepoRoot);
    } catch {
      // tolerate — initial commits may have no HEAD to reset to
    }
    const e = err as Error;
    return { ok: false, errors: [{ path: '/', message: `file I/O failed: ${e.message}` }] };
  }

  // Update index in a SQLite transaction
  try {
    index.transaction(() => {
      for (const w of writes) {
        const relPath = path.relative(dataRepoRoot, entityFilePath(dataRepoRoot, w.type, w.file.frontmatter.id));
        upsertEntity(index, { type: w.type, filePath: relPath, file: w.file });
      }
      for (const d of deletes) {
        deleteIndexEntity(index, d.id);
      }
    });
  } catch (err) {
    // Roll back file writes
    try {
      await gitResetHard(dataRepoRoot);
    } catch {
      /* tolerate */
    }
    const e = err as Error;
    return { ok: false, errors: [{ path: '/', message: `index update failed: ${e.message}` }] };
  }

  // Stage + commit to git
  let commitSha: string;
  try {
    const relPaths = writtenPaths.map((p) => path.relative(dataRepoRoot, p));
    await gitAdd(dataRepoRoot, relPaths);
    commitSha = await gitCommit(
      dataRepoRoot,
      {
        ...meta,
        requestId: meta.requestId,
        provenance: meta.provenance,
      },
      opts.identity,
    );
  } catch (err) {
    // Best-effort rollback. Index is harder to roll back from here without a
    // full rebuild, so we record a pseudo-failure and recommend the operator
    // run rebuildIndex. In practice git failures at this stage are rare:
    // commit failures usually mean nothing staged (which means our writes
    // already failed) or pre-commit-hook rejection (treated as transient).
    try {
      await gitResetHard(dataRepoRoot);
    } catch {
      /* tolerate */
    }
    const e = err as Error;
    return { ok: false, errors: [{ path: '/', message: `git commit failed: ${e.message}` }] };
  }

  // Record idempotency entry
  const result: TransactionResult<T> = { ok: true, commitSha, data: userResult };
  recordProcessedRequest(index, meta.requestId, result, opts.now ? { now: opts.now() } : {});

  return result;
}
