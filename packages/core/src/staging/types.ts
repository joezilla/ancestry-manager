import type { AgentProvenance, Provenance } from '../types/frontmatter.js';

/**
 * Lifecycle states for a staged AI-peer write.
 *
 * - `proposed`: written by the AI peer, awaiting human review
 * - `approved`: human approved; the proposed change has been applied to the canonical store
 * - `rejected`: human rejected; the canonical store is unchanged
 *
 * Terminal states (`approved`, `rejected`) are immutable — see AC5 — and
 * archived: Story 26.9 deletes the staged file in the decision commit; the
 * decided proposal lives in git history (see `history.ts`).
 */
export type StagedWriteStatus = 'proposed' | 'approved' | 'rejected';

/**
 * On-disk frontmatter shape for `staging/<batch-id>/<request-id>.md`
 * (open proposals; decided ones are read back from history in this shape).
 *
 * Mirrors architecture.md lines 419–431. Keys are `snake_case` per
 * project-context.md Top 10 Rule 4 (data-boundary discipline).
 *
 * The body of the markdown file holds the proposed change payload as a fenced
 * ```yaml``` block, optionally followed by free-text reasoning. See `stage()`.
 */
export interface StagedWriteFrontmatter {
  request_id: string;
  batch_id: string;
  status: StagedWriteStatus;
  proposed_by: AgentProvenance;
  proposed_at: string;
  /** Entity ID targeted by the proposed change, or null when the op creates a new entity. */
  target_entity: string | null;
  /** MCP / HTTP operation name (snake_case), e.g., `create_evidence`. */
  operation: string;
  /**
   * Structured operation arguments. Lives in frontmatter (not body) so
   * approve() reads it back with the same gray-matter parser used to write
   * it — avoids brittle fenced-code-block extraction that earlier-design
   * regex matching could corrupt.
   */
  payload: unknown;
  /** Filled on approve/reject; null while `status === 'proposed'`. */
  human_decision: 'approve' | 'reject' | null;
  human_reasoning: string | null;
  /** ISO 8601 of the last status change. Matches `proposed_at` initially. */
  updated: string;
  /** Provenance of the last status change (the human approver on approve/reject). */
  updated_by: Provenance;
}

export { type StagedWriteRow } from '../index-db/staged-writes.js';

/** Crockford-base32 ULID body: 26 chars. */
const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** Sanitized batch_id grammar: alphanumeric + dash + underscore, 1–100 chars. */
const BATCH_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/** Validate a `request_id` ULID. Returns null on success or an error message. */
export function validateRequestId(id: string): string | null {
  if (typeof id !== 'string' || id.length === 0) return 'request_id is required';
  if (!ULID_PATTERN.test(id)) {
    return `request_id must be a 26-character Crockford-base32 ULID; got "${id}"`;
  }
  return null;
}

/** Validate a `batch_id`. Returns null on success or an error message. */
export function validateBatchId(id: string): string | null {
  if (typeof id !== 'string' || id.length === 0) return 'batch_id is required';
  if (!BATCH_ID_PATTERN.test(id)) {
    return `batch_id must match ${BATCH_ID_PATTERN.source}; got "${id}"`;
  }
  return null;
}

/** Build the canonical relative file path for a staging entry. */
export function stagingFilePath(batchId: string, requestId: string): string {
  return `staging/${batchId}/${requestId}.md`;
}

/** Serialize an AgentProvenance into the compact form used by `staged_writes.proposed_by_agent`. */
export function serializeAgentProvenance(p: AgentProvenance): string {
  return `${p.model}@${p.version}/${p.prompt_template_id}`;
}

/**
 * Compact string for the `staged_writes.proposed_by_agent` column. Returns
 * `'human'` for a HumanProvenance (defensive — staging files SHOULD always
 * have an AgentProvenance for `proposed_by`, but a hand-edited file might
 * not). Use this everywhere `staged_writes.proposed_by_agent` is being
 * populated.
 */
export function proposedByAgentString(provenance: Provenance): string {
  return provenance.kind === 'agent' ? serializeAgentProvenance(provenance) : 'human';
}
