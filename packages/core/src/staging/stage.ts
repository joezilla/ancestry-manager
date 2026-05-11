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
}

export interface StageOptions {
  dataRepoRoot: string;
  index: IndexDatabase;
  validator: SchemaValidator;
  identity?: { name: string; email: string };
  now?: () => string;
  args: StageArgs;
}

export interface StageResult {
  requestId: string;
  filePath: string; // relative to data repo root
  status: 'staged';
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

  return withTransaction<StageResult>(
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
      });
      return { requestId: args.requestId, filePath, status: 'staged' as const };
    },
  );
}
