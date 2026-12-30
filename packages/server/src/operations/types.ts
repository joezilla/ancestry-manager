import type { TransactionContext, AgentProvenance, Principal } from '@ancestry-manager/core';
import type { ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';

/**
 * JSON Schema 2020-12 fragment shape we use for tool input schemas.
 * Kept intentionally loose (`Record<string, unknown>`) so we don't need to
 * pull a JSON-Schema-types package; the MCP SDK accepts plain objects.
 */
export type JsonSchemaFragment = Record<string, unknown>;

/**
 * Execution context handed to an operation's `parseArgs` / `buildPayload`.
 * The `apply` function gets a different context (TransactionContext).
 */
export interface OperationExecutionCtx {
  ctx: ServerContext;
  requestId: string;
  provenance: AgentProvenance;
  batchId: string;
  /** Story 27.3 — who the call acts as (`local` with auth off). */
  principal: Principal;
}

/**
 * An operation knows:
 *   - its name (same on HTTP and MCP)
 *   - its input schema (for MCP `inputSchema` and HTTP arg validation)
 *   - how to parse + validate raw input into a typed args object
 *   - how to build the staging payload from those args
 *   - what entity (if any) is the target
 *   - how to APPLY the staged payload on approval (the applyFn passed to
 *     core/staging.approve)
 *
 * `parseArgs` returns either the typed args object (success) or a
 * ProblemDetails (validation failure).
 *
 * Type parameters:
 *   TArgs    — caller-facing arg shape after parsing
 *   TPayload — what is stored in the staging file frontmatter under `payload`
 */
export interface OperationDefinition<TArgs, TPayload> {
  name: string;
  description: string;
  /** Input schema for MCP tools and (optionally) HTTP route validation. */
  argsSchema: JsonSchemaFragment;
  /** Parse + validate raw input into typed args. Errors → ProblemDetails. */
  parseArgs: (input: unknown, requestId: string) => TArgs | ProblemDetails;
  /**
   * Story 13.4 — optional async validation hook. Runs AFTER `parseArgs`
   * succeeds and BEFORE `buildPayload`. Use this when validation requires
   * I/O (file existence checks, hash verification, etc.) that doesn't
   * belong in pure-sync `parseArgs`.
   *
   * Return `null` on success; a `ProblemDetails` to short-circuit the
   * stage with that response. Existing operations leave this undefined
   * and behave unchanged.
   */
  validateAsync?: (
    args: TArgs,
    ectx: OperationExecutionCtx,
  ) => Promise<ProblemDetails | null>;
  /**
   * Optional: make a re-run safe. Runs after validation and before anything
   * is staged or applied. Return an outcome to answer with instead:
   *   - `unchanged`: the change is already in place (nothing to do);
   *   - `exists`: the thing a create would make already exists;
   *   - `already_proposed`: an identical proposal is waiting for review.
   * `direct` is true for the user's own edit from the web app: there a pending
   * agent proposal must not block the edit, so return `already_proposed` only
   * when `direct` is false.
   */
  existing?: (args: TArgs, ectx: OperationExecutionCtx, opts: { direct: boolean }) => Promise<ExistingOutcome | null>;
  /** Build the staging payload from typed args. Pure function (no I/O). */
  buildPayload: (args: TArgs, ectx: OperationExecutionCtx) => TPayload;
  /** Derive the target entity ID (or null) from typed args. */
  targetEntity: (args: TArgs) => string | null;
  /**
   * The applyFn passed to core/staging.approve when a staged write of this
   * operation is approved. Reads the payload (recovered from the staging
   * frontmatter) and performs canonical writes via the transaction context.
   */
  apply: (tx: TransactionContext, payload: TPayload, ctx: ServerContext) => Promise<void> | void;
  /**
   * Story 25.2 review — optional expensive preparation (hashing, metadata,
   * text extraction) that approval runs BEFORE taking the repo write lock.
   * `apply` must still be correct without it (it may recompute).
   */
  prepareApply?: (payload: TPayload, ctx: ServerContext) => Promise<void>;
}

/** What `existing` answers instead of staging (see OperationDefinition.existing). */
export interface ExistingOutcome {
  status: 'unchanged' | 'exists' | 'already_proposed';
  detail: string;
  target_entity?: string | null;
  /** The pending proposal, for `already_proposed`. */
  request_id?: string;
  /** Ids of what already exists, e.g. { collection_id }. */
  ids?: Record<string, string>;
}

/**
 * Erased operation reference for the registry. We lose the type parameters
 * at the registry boundary but `parseArgs` / `buildPayload` / `apply` still
 * roundtrip correctly because each operation owns its own narrowing.
 */
export type AnyOperationDefinition = OperationDefinition<unknown, unknown>;
