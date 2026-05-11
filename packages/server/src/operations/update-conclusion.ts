import { readEntity, type TransactionContext } from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';

const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const CONCLUSION_ID_PATTERN = /^CO-[0-9A-HJKMNP-TV-Z]{26}$/;
const REASONING_MAX_LENGTH = 10_000;

export interface UpdateConclusionArgs {
  entity_id: string; // Person ID
  conclusion_id: string;
  reasoning: string;
}

export interface UpdateConclusionPayload {
  entity_id: string;
  conclusion_id: string;
  reasoning: string;
  /** The provenance of the proposer (Story 2.6 sends "human-shaped" agent provenance). */
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    entity_id: { type: 'string', pattern: PERSON_ID_PATTERN.source },
    conclusion_id: { type: 'string', pattern: CONCLUSION_ID_PATTERN.source },
    reasoning: { type: 'string', minLength: 1, maxLength: REASONING_MAX_LENGTH },
  },
  required: ['entity_id', 'conclusion_id', 'reasoning'],
  additionalProperties: false,
};

/**
 * Story 2.6 — the FIRST write path through the SPA. Updates a Person
 * Conclusion's `reasoning` field. Per FR60 (no silent autocorrect): writes
 * through `core/withTransaction`, stages by default, requires explicit
 * approve via `approve_staged_write`.
 *
 * **Provenance discipline:** the operation execution layer assumes
 * `AgentProvenance` shape throughout (see `server/src/operations/execute.ts`).
 * For v0.5 human edits the SPA sends "human-shaped" agent provenance headers
 * (`x-ai-model: human-ui` / `x-ai-version: 1` / `x-ai-prompt-template-id:
 * spa-reasoning-edit-v1`). The staged file records this as the proposer.
 * Future Epic 7 story will refactor the operations layer to natively
 * distinguish human vs agent provenance.
 */
export const updateConclusionOperation: OperationDefinition<
  UpdateConclusionArgs,
  UpdateConclusionPayload
> = {
  name: 'update_conclusion',
  description:
    "Update a Person Conclusion's reasoning field. Per FR60, writes are staged; the human must approve via approve_staged_write.",
  argsSchema,
  parseArgs(input, requestId): UpdateConclusionArgs | ProblemDetails {
    if (!input || typeof input !== 'object') {
      return validationProblem(requestId, 'update_conclusion: args must be an object');
    }
    const v = input as Record<string, unknown>;
    // Story 2.6 review patch P14: reject extra properties (matches the
    // declared `argsSchema.additionalProperties: false`).
    const ALLOWED_KEYS = new Set(['entity_id', 'conclusion_id', 'reasoning']);
    for (const k of Object.keys(v)) {
      if (!ALLOWED_KEYS.has(k)) {
        return validationProblem(
          requestId,
          `update_conclusion: unexpected property '${k}' (allowed: entity_id, conclusion_id, reasoning)`,
        );
      }
    }
    if (typeof v.entity_id !== 'string' || !PERSON_ID_PATTERN.test(v.entity_id)) {
      return validationProblem(
        requestId,
        'update_conclusion: entity_id must be a valid Person ID (P-<ULID>)',
      );
    }
    if (typeof v.conclusion_id !== 'string' || !CONCLUSION_ID_PATTERN.test(v.conclusion_id)) {
      return validationProblem(
        requestId,
        'update_conclusion: conclusion_id must match CO-<ULID>',
      );
    }
    // Story 2.6 review patch P13: reject whitespace-only reasoning.
    // `.trim().length === 0` catches `'   '` which the SPA's ReasoningEditor
    // already filters but raw HTTP/MCP callers could still send.
    if (typeof v.reasoning !== 'string' || v.reasoning.trim().length === 0) {
      return validationProblem(
        requestId,
        'update_conclusion: reasoning is required (non-empty, non-whitespace string)',
      );
    }
    if (v.reasoning.length > REASONING_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `update_conclusion: reasoning exceeds ${REASONING_MAX_LENGTH} chars`,
      );
    }
    return {
      entity_id: v.entity_id,
      conclusion_id: v.conclusion_id,
      reasoning: v.reasoning,
    };
  },
  buildPayload(args, ectx: OperationExecutionCtx): UpdateConclusionPayload {
    return {
      entity_id: args.entity_id,
      conclusion_id: args.conclusion_id,
      reasoning: args.reasoning,
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  targetEntity(args): string {
    return args.entity_id;
  },
  async apply(
    tx: TransactionContext,
    payload: UpdateConclusionPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const entity = await readEntity(ctx.dataRepoRoot, 'person', payload.entity_id);
    const fm = entity.frontmatter as { conclusions?: Array<{ id: string; reasoning?: string; [k: string]: unknown }> };
    const conclusions = fm.conclusions ?? [];
    const idx = conclusions.findIndex((c) => c.id === payload.conclusion_id);
    if (idx < 0) {
      // No silent autocorrect (Top-10 Rule 7) — refuse the apply.
      throw new Error(
        `update_conclusion.apply: conclusion_id ${payload.conclusion_id} not found in person ${payload.entity_id}`,
      );
    }
    // Story 2.6 review patch P7: bump the Conclusion's own updated/updated_by
    // so the per-Conclusion audit trail reflects this edit. Conclusion schema
    // lists these as required; without the bump, schema validation could
    // reject the apply step on schema-strict data.
    const now = ctx.now();
    const updatedConclusions = conclusions.map((c, i) =>
      i === idx
        ? {
            ...c,
            reasoning: payload.reasoning,
            updated: now,
            updated_by: { kind: 'human' },
          }
        : c,
    );
    tx.writeEntity('person', {
      frontmatter: {
        ...entity.frontmatter,
        conclusions: updatedConclusions,
        updated: now, // Same timestamp as the conclusion's `updated` for consistency.
        // Approval is human-initiated regardless of who proposed; the staged
        // file records the proposer via `proposed_by`. Mirrors create-note's
        // approach.
        updated_by: { kind: 'human' },
      },
      body: entity.body,
    });
  },
};
