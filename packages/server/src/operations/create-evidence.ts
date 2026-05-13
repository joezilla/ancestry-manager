import {
  newEvidenceId,
  readEntity,
  type TransactionContext,
} from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';

const SURETY_VALUES = ['negligible', 'low', 'medium', 'high', 'certain'] as const;
type SuretyLevel = (typeof SURETY_VALUES)[number];
const SOURCE_ID_PATTERN = /^S-[0-9A-HJKMNP-TV-Z]{26}$/;
const SUBJECT_ID_PATTERN = /^(P|S|A|E|PL)-[0-9A-HJKMNP-TV-Z]{26}$/;
const EVIDENCE_ID_PATTERN = /^EV-[0-9A-HJKMNP-TV-Z]{26}$/;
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
}

export interface CreateEvidencePayload {
  target_source_id: string;
  evidence_id: string;
  statement: string;
  subject_refs: string[];
  surety: SuretyLevel;
  reasoning_note?: string;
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
    'Propose new Evidence on an existing Source. AI-originated Evidence defaults to surety: medium (Top 10 Rule 6).',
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
    let subject_refs: string[] = [];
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
    return {
      target_source_id: v.target_source_id,
      statement: v.statement,
      subject_refs,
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
      created_by: ectx.provenance,
      created_at: ectx.ctx.now(),
    };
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
      created: payload.created_at,
      created_by: payload.created_by,
    };
    tx.writeEntity('source', {
      frontmatter: {
        ...source.frontmatter,
        updated: ctx.now(),
        updated_by: { kind: 'human' },
        evidence: [...existing, newEvidence],
      },
      body: source.body,
    });
  },
};
