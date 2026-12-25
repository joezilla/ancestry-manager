import { withTransaction, type TransactionResult } from '../transaction/with-transaction.js';
import type { IndexDatabase } from '../index-db/database.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import type { AgentProvenance } from '../types/frontmatter.js';
import { buildStagingBody, serializeStagingFile } from './serialize.js';
import {
  proposedByAgentString,
  stagingFilePath,
  validateBatchId,
  validateRequestId,
  type StagedWriteFrontmatter,
} from './types.js';
import type { CommitIdentity } from '../git/identity.js';

export interface StageArgs {
  /** Caller-supplied ULID — must already pass ULID validation upstream (we re-check). */
  requestId: string;
  /** Sanitized batch identifier; e.g., `batch-2026-09-15-reppots`. */
  batchId: string;
  /** Agent provenance of the AI peer proposing the change. */
  proposedBy: AgentProvenance;
  /** Entity ID targeted by the change, or null when creating a new entity. */
  targetEntity: string | null;
  /** MCP/HTTP operation name in `snake_case`, e.g., `create_evidence`. */
  operation: string;
  /** Structured operation arguments. Serialized into the body as a fenced yaml block. */
  payload: unknown;
  /** Optional human-readable markdown appended after the YAML payload block. */
  explanation?: string;
  /** ISO 8601 — defaults to the option's `now()` if absent. */
  proposedAt?: string;
  /**
   * Story 20.1 — opaque digest of the caller's request (operation + args).
   * Stored with the idempotency record so a replay that reuses a request_id
   * for DIFFERENT arguments can be told apart from a genuine retry.
   */
  fingerprint?: string;
}

export interface StageOptions {
  dataRepoRoot: string;
  index: IndexDatabase;
  validator: SchemaValidator;
  identity?: CommitIdentity;
  now?: () => string;
  args: StageArgs;
  /**
   * Story 7.2: control git-commit timing.
   *   - 'immediate' (default): commit the staging file in its own git
   *     commit immediately. Backward compatible with v0.1 callers.
   *   - 'batched': write the file + index row, but SKIP the git commit.
   *     Caller is responsible for flushing via `flushBatchCommits`. The
   *     returned result has `commitSha: undefined`.
   *
   * P12 review patch: prior JSDoc mentioned an `'auto'` value that the
   * type literally forbids. Auto-selection (lookup `batches` table, pick
   * 'batched' for open lifecycle batches else 'immediate') happens in
   * the server-layer `stageOperation` BEFORE this option is set; core
   * stays unaware of the `batches` table.
   */
  flushStrategy?: 'immediate' | 'batched';
}

export interface StageResult {
  requestId: string;
  filePath: string; // relative to data repo root
  status: 'staged';
  /** Story 20.1 — echo of `StageArgs.fingerprint`, when one was given. */
  fingerprint?: string;
}

/**
 * Write an AI-peer proposed change to `staging/<batch>/<req>.md` and mirror
 * it in the `staged_writes` table.
 *
 * Idempotent via `withTransaction`'s `processed_requests` table keyed off
 * `args.requestId` — a replay returns the original result.
 */
export async function stage(
  opts: StageOptions,
): Promise<TransactionResult<StageResult>> {
  const { args } = opts;

  // Up-front validation: ULID + batch grammar.
  const reqErr = validateRequestId(args.requestId);
  if (reqErr) {
    return { ok: false, errors: [{ path: '/request_id', message: reqErr }] };
  }
  const batchErr = validateBatchId(args.batchId);
  if (batchErr) {
    return { ok: false, errors: [{ path: '/batch_id', message: batchErr }] };
  }
  if (!args.operation || typeof args.operation !== 'string') {
    return {
      ok: false,
      errors: [{ path: '/operation', message: 'operation is required' }],
    };
  }

  const proposedAt = args.proposedAt ?? opts.now?.() ?? new Date().toISOString();
  const filePath = stagingFilePath(args.batchId, args.requestId);

  const frontmatter: StagedWriteFrontmatter = {
    request_id: args.requestId,
    batch_id: args.batchId,
    status: 'proposed',
    proposed_by: args.proposedBy,
    proposed_at: proposedAt,
    target_entity: args.targetEntity,
    operation: args.operation,
    payload: args.payload,
    human_decision: null,
    human_reasoning: null,
    updated: proposedAt,
    updated_by: args.proposedBy,
  };
  const body = buildStagingBody(args.explanation);
  const serialized = serializeStagingFile(frontmatter, body);

  const result = await withTransaction<StageResult>(
    {
      dataRepoRoot: opts.dataRepoRoot,
      index: opts.index,
      validator: opts.validator,
      meta: {
        operation: 'staged',
        scope: args.operation,
        summary: `propose ${args.operation}${args.targetEntity ? ' on ' + args.targetEntity : ''}`,
        requestId: args.requestId,
        batchId: args.batchId,
        provenance: args.proposedBy,
        reasoning: `proposed ${args.operation}${args.targetEntity ? ' on ' + args.targetEntity : ''}`,
      },
      ...(opts.identity ? { identity: opts.identity } : {}),
      ...(opts.now ? { now: opts.now } : {}),
      // Story 7.2: when flushStrategy is 'batched', defer the git commit
      // to a later `flushBatchCommits` call. The staging file is written
      // and indexed normally; only the git step is skipped.
      ...(opts.flushStrategy === 'batched' ? { skipGitCommit: true } : {}),
    },
    (tx) => {
      tx.writeFile(filePath, serialized);
      tx.upsertStagedWrite({
        request_id: args.requestId,
        batch_id: args.batchId,
        status: 'proposed',
        proposed_by_agent: proposedByAgentString(args.proposedBy),
        proposed_at: proposedAt,
        target_entity: args.targetEntity,
        operation: args.operation,
        file_path: filePath,
        // Story 7.3: denormalize `surety` from the payload when present.
        // Enables the review-queue surety filter without O(N) file reads.
        surety: extractSuretyFromPayload(args.payload),
      });
      return {
        requestId: args.requestId,
        filePath,
        status: 'staged' as const,
        ...(args.fingerprint !== undefined ? { fingerprint: args.fingerprint } : {}),
      };
    },
  );

  // P10 review patch: the `onStaged` callback path was removed — the
  // server's `stageOperation` does the buffer append inline using
  // `result.data.filePath`, so the callback was unused dead code.

  return result;
}

/**
 * Story 7.3: shared helper for extracting `surety` from a staged-write
 * payload. Used by `stage()` (fresh writes), `approve` / `reject` (status
 * flips preserve surety from the loaded staging file's payload), and
 * `rebuild` (reconstructs `staged_writes` rows from disk).
 *
 * Story 7.3 review patch P3: `'certain'` is REJECTED at this boundary per
 * FR44 — Conclusion-level surety can't surface on AI-staged writes. If a
 * payload sneaks `surety: 'certain'` past upstream validation, the staged
 * write is indexed with NULL surety rather than persisting an unfilterable
 * value (the SPA filter enum excludes 'certain' too).
 */
const VALID_SURETIES: ReadonlySet<string> = new Set([
  'negligible',
  'low',
  'medium',
  'high',
]);

export function extractSuretyFromPayload(payload: unknown): string | null {
  if (payload === null || typeof payload !== 'object') return null;
  const v = (payload as { surety?: unknown }).surety;
  if (typeof v !== 'string') return null;
  return VALID_SURETIES.has(v) ? v : null;
}
