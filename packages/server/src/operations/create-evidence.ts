import {
  findStagedAttachToEntityInBatch,
  newEvidenceId,
  readEntity,
  type TransactionContext,
} from '@ancestry-manager/core';
import { problem, validationProblem, ERROR_TYPES, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { actingHumanProvenance } from '../auth/acting.js';

const SURETY_VALUES = ['negligible', 'low', 'medium', 'high', 'certain'] as const;
type SuretyLevel = (typeof SURETY_VALUES)[number];
const SOURCE_ID_PATTERN = /^S-[0-9A-HJKMNP-TV-Z]{26}$/;
const SUBJECT_ID_PATTERN = /^(P|S|AR|A|E|PL)-[0-9A-HJKMNP-TV-Z]{26}$/;
const EVIDENCE_ID_PATTERN = /^EV-[0-9A-HJKMNP-TV-Z]{26}$/;
const ATTACHMENT_ID_PATTERN = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;
const MAX_ATTACHMENT_IDS = 50;
// Story 6.4 review P7: server-side cap on the Evidence statement field.
// The SPA's PromoteToEvidenceDialog enforces 1000 via maxLength on the
// TextField, but non-SPA callers (MCP, curl, future tooling) have no
// client-side bound and could land arbitrarily large strings on disk.
// Generous cap (5000 chars) so legitimate long-form reasoning still fits.
const STATEMENT_MAX_LENGTH = 5000;

export interface CreateEvidenceArgs {
  target_source_id: string;        // the Source the Evidence lives on
  statement: string;
  subject_refs?: string[];         // Persons/etc. the claim is about
  surety?: SuretyLevel;            // default 'medium' for AI-originated
  reasoning_note?: string;
  /**
   * Story 3.3 — Optional client-minted `EV-<ULID>` so the SPA's two-step
   * claim-attachment flow can share one evidence_id across the
   * `create_evidence` write and the subsequent `update_source_regions`
   * write. When omitted, the server mints a fresh id (back-compat with the
   * v0.1 MCP/AI callers).
   */
  evidence_id?: string;
  /** Story 20.5 — Attachments of the Source this Evidence was read from. */
  attachment_ids?: string[];
}

export interface CreateEvidencePayload {
  target_source_id: string;
  evidence_id: string;
  statement: string;
  subject_refs: string[];
  surety: SuretyLevel;
  reasoning_note?: string;
  attachment_ids?: string[];
  created_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  created_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    target_source_id: { type: 'string', pattern: SOURCE_ID_PATTERN.source },
    statement: { type: 'string', minLength: 1 },
    subject_refs: {
      type: 'array',
      items: { type: 'string', pattern: SUBJECT_ID_PATTERN.source },
      default: [],
    },
    surety: { type: 'string', enum: [...SURETY_VALUES] },
    reasoning_note: { type: 'string' },
    evidence_id: { type: 'string', pattern: EVIDENCE_ID_PATTERN.source },
    attachment_ids: {
      type: 'array',
      items: { type: 'string', pattern: ATTACHMENT_ID_PATTERN.source },
      uniqueItems: true,
      maxItems: MAX_ATTACHMENT_IDS,
      description:
        "Story 20.5 — the scans/files (AT- ids) this Evidence was read from. Each must already be attached to the Source (its attachments[]) or be attached to it by an attach_to_entity staged in the same _batch_id.",
    },
  },
  required: ['target_source_id', 'statement'],
  additionalProperties: false,
};

export const createEvidenceOperation: OperationDefinition<
  CreateEvidenceArgs,
  CreateEvidencePayload
> = {
  name: 'create_evidence',
  description:
    'Propose new Evidence on an existing Source. AI-originated Evidence defaults to surety: medium (Top 10 Rule 6). ' +
    'Cite the scans it was read from with attachment_ids (Attachments of that Source). To mark where on a scan, add a region with update_source_regions (attachment_id + page, and a claim pointing at this evidence_id).',
  argsSchema,
  parseArgs(input, requestId): CreateEvidenceArgs | ProblemDetails {
    if (!input || typeof input !== 'object') {
      return validationProblem(requestId, 'create_evidence: args must be an object');
    }
    const v = input as Record<string, unknown>;
    if (typeof v.target_source_id !== 'string' || !SOURCE_ID_PATTERN.test(v.target_source_id)) {
      return validationProblem(
        requestId,
        'create_evidence: target_source_id must be a Source ID (S-<ULID>)',
      );
    }
    if (typeof v.statement !== 'string' || v.statement.length === 0) {
      return validationProblem(requestId, 'create_evidence: statement is required (non-empty string)');
    }
    if (v.statement.length > STATEMENT_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `create_evidence: statement exceeds maximum length of ${STATEMENT_MAX_LENGTH} characters (got ${v.statement.length})`,
      );
    }
    const subject_refs: string[] = [];
    if (v.subject_refs !== undefined) {
      if (!Array.isArray(v.subject_refs)) {
        return validationProblem(requestId, 'create_evidence: subject_refs must be an array');
      }
      for (const ref of v.subject_refs) {
        if (typeof ref !== 'string' || !SUBJECT_ID_PATTERN.test(ref)) {
          return validationProblem(
            requestId,
            `create_evidence: invalid subject_ref "${String(ref)}"`,
          );
        }
        subject_refs.push(ref);
      }
    }
    let surety: SuretyLevel | undefined;
    if (v.surety !== undefined) {
      if (typeof v.surety !== 'string' || !(SURETY_VALUES as readonly string[]).includes(v.surety)) {
        return validationProblem(
          requestId,
          `create_evidence: surety must be one of ${SURETY_VALUES.join(', ')}`,
        );
      }
      // AI cannot self-elevate to 'certain' (Conclusion-only level per Top 10
      // Rule 6). Refuse this at the boundary.
      if (v.surety === 'certain') {
        return validationProblem(
          requestId,
          'create_evidence: surety "certain" is reserved for human-approved Conclusions; AI Evidence may not self-assert "certain"',
        );
      }
      surety = v.surety as SuretyLevel;
    }
    let reasoning_note: string | undefined;
    if (v.reasoning_note !== undefined) {
      if (typeof v.reasoning_note !== 'string') {
        return validationProblem(requestId, 'create_evidence: reasoning_note must be a string');
      }
      reasoning_note = v.reasoning_note;
    }
    let evidence_id: string | undefined;
    if (v.evidence_id !== undefined) {
      if (typeof v.evidence_id !== 'string' || !EVIDENCE_ID_PATTERN.test(v.evidence_id)) {
        return validationProblem(
          requestId,
          'create_evidence: evidence_id must match EV-<ULID>',
        );
      }
      evidence_id = v.evidence_id;
    }
    let attachment_ids: string[] | undefined;
    if (v.attachment_ids !== undefined) {
      if (!Array.isArray(v.attachment_ids)) {
        return validationProblem(requestId, 'create_evidence: attachment_ids must be an array of AT- ids');
      }
      if (v.attachment_ids.length > MAX_ATTACHMENT_IDS) {
        return validationProblem(requestId, `create_evidence: at most ${MAX_ATTACHMENT_IDS} attachment_ids`);
      }
      for (const id of v.attachment_ids) {
        if (typeof id !== 'string' || !ATTACHMENT_ID_PATTERN.test(id)) {
          return validationProblem(requestId, `create_evidence: invalid attachment_id "${String(id)}" (expected AT-<ULID>)`);
        }
      }
      if (new Set(v.attachment_ids).size !== v.attachment_ids.length) {
        return validationProblem(requestId, 'create_evidence: duplicate attachment_ids');
      }
      attachment_ids = v.attachment_ids as string[];
    }
    return {
      target_source_id: v.target_source_id,
      statement: v.statement,
      subject_refs,
      ...(attachment_ids !== undefined && attachment_ids.length > 0 ? { attachment_ids } : {}),
      ...(surety !== undefined ? { surety } : {}),
      ...(reasoning_note !== undefined ? { reasoning_note } : {}),
      ...(evidence_id !== undefined ? { evidence_id } : {}),
    };
  },
  buildPayload(args, ectx: OperationExecutionCtx): CreateEvidencePayload {
    return {
      target_source_id: args.target_source_id,
      // Story 3.3: prefer the client-minted id when present (two-step flow);
      // otherwise mint a fresh one server-side (v0.1 / MCP back-compat).
      evidence_id: args.evidence_id ?? newEvidenceId(),
      statement: args.statement,
      subject_refs: args.subject_refs ?? [],
      // Top 10 Rule 6: AI-originated Evidence defaults to 'medium'.
      surety: args.surety ?? 'medium',
      ...(args.reasoning_note !== undefined ? { reasoning_note: args.reasoning_note } : {}),
      ...(args.attachment_ids !== undefined ? { attachment_ids: args.attachment_ids } : {}),
      created_by: ectx.provenance,
      created_at: ectx.ctx.now(),
    };
  },
  async validateAsync(args, ectx): Promise<ProblemDetails | null> {
    if (!args.attachment_ids) return null;
    let attached: Set<string>;
    try {
      attached = await sourceAttachmentIds(ectx.ctx, args.target_source_id);
    } catch {
      return problem({
        type: ERROR_TYPES.not_found,
        title: 'Source not found',
        status: 404,
        detail: `create_evidence: Source ${args.target_source_id} does not exist`,
        requestId: ectx.requestId,
      });
    }
    for (const id of args.attachment_ids) {
      if (attached.has(id)) continue;
      const inBatch = await findStagedAttachToEntityInBatch(
        ectx.ctx.dataRepoRoot,
        ectx.ctx.index,
        ectx.batchId,
        args.target_source_id,
        id,
        ectx.ctx.logger,
      );
      if (!inBatch) {
        return validationProblem(
          ectx.requestId,
          `create_evidence: attachment ${id} is not attached to Source ${args.target_source_id}. Attach it first (attach_to_entity), or in the same _batch_id before this call.`,
        );
      }
    }
    return null;
  },
  targetEntity(args): string | null {
    return args.target_source_id;
  },
  async apply(
    tx: TransactionContext,
    payload: CreateEvidencePayload,
    ctx: ServerContext,
  ): Promise<void> {
    const source = await readEntity(ctx.dataRepoRoot, 'source', payload.target_source_id);
    // Story 20.5: by approval time every cited attachment must be on the
    // Source (a same-batch attach_to_entity applies first: proposal order).
    if (payload.attachment_ids) {
      const attached = attachmentIdsOf(source.frontmatter);
      const missing = payload.attachment_ids.filter((id) => !attached.has(id));
      if (missing.length > 0) {
        throw new Error(
          `create_evidence: attachment(s) ${missing.join(', ')} are not attached to Source ${payload.target_source_id}; approve the attach_to_entity first`,
        );
      }
    }
    const existing = Array.isArray(source.frontmatter.evidence)
      ? (source.frontmatter.evidence as unknown[])
      : [];
    // Story 3.3 P3: defense against an EV id collision when a client-minted
    // id reuses one that already exists on the Source (theoretical with
    // ULIDs, but cheap to detect; safer than silent overwrite).
    for (const ex of existing) {
      if (
        ex !== null &&
        typeof ex === 'object' &&
        'id' in ex &&
        (ex as { id: unknown }).id === payload.evidence_id
      ) {
        throw new Error(
          `create_evidence: evidence_id ${payload.evidence_id} already exists on Source ${payload.target_source_id}`,
        );
      }
    }
    const newEvidence = {
      id: payload.evidence_id,
      statement: payload.statement,
      subject_refs: payload.subject_refs,
      surety: payload.surety,
      ...(payload.reasoning_note !== undefined ? { reasoning_note: payload.reasoning_note } : {}),
      ...(payload.attachment_ids !== undefined ? { attachment_ids: payload.attachment_ids } : {}),
      created: payload.created_at,
      created_by: payload.created_by,
    };
    tx.writeEntity('source', {
      frontmatter: {
        ...source.frontmatter,
        updated: ctx.now(),
        updated_by: actingHumanProvenance(),
        evidence: [...existing, newEvidence],
      },
      body: source.body,
    });
  },
};

/** Story 20.5 — the AT- ids in a Source's `attachments[]`. */
export function attachmentIdsOf(frontmatter: Record<string, unknown>): Set<string> {
  const refs = Array.isArray(frontmatter.attachments) ? (frontmatter.attachments as unknown[]) : [];
  const out = new Set<string>();
  for (const r of refs) {
    const id = r && typeof r === 'object' ? (r as { attachment_id?: unknown }).attachment_id : undefined;
    if (typeof id === 'string') out.add(id);
  }
  return out;
}

export async function sourceAttachmentIds(ctx: ServerContext, sourceId: string): Promise<Set<string>> {
  const source = await readEntity(ctx.dataRepoRoot, 'source', sourceId);
  return attachmentIdsOf(source.frontmatter as Record<string, unknown>);
}
