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
  /** Optional new reasoning text. At least one of `reasoning` / `preferred` must be supplied. */
  reasoning?: string;
  /**
   * Story 12.5 AC12 — optional preferred toggle. When `true`, atomically
   * demotes sibling conclusions on the same `fact` to `preferred: false`
   * in the same write (mirrors Story 12.4's `create_conclusion` atomic-flip).
   * When `false`, just patches this conclusion's preferred field.
   */
  preferred?: boolean;
}

export interface UpdateConclusionPayload {
  entity_id: string;
  conclusion_id: string;
  reasoning?: string;
  preferred?: boolean;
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
    preferred: { type: 'boolean' },
  },
  required: ['entity_id', 'conclusion_id'],
  additionalProperties: false,
};

/**
 * Story 2.6 — the FIRST write path through the SPA. Updates a Person
 * Conclusion's `reasoning` field. Per FR60 (no silent autocorrect): writes
 * through `core/withTransaction`, stages by default, requires explicit
 * approve via `approve_staged_write`.
 *
 * Story 12.5 AC12 — extended to support an optional `preferred` toggle
 * with atomic-flip semantics. The edit page (Story 12.5) uses this to
 * mark a sibling conclusion as preferred without going through the
 * create-then-demote-old workflow. At least one of `reasoning` /
 * `preferred` must be supplied per request.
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
    "Update a Person Conclusion's reasoning field and/or preferred flag. Per FR60, writes are staged; the human must approve via approve_staged_write. When preferred:true, atomically demotes sibling conclusions on the same fact to preferred:false in the same write.",
  argsSchema,
  parseArgs(input, requestId): UpdateConclusionArgs | ProblemDetails {
    if (!input || typeof input !== 'object') {
      return validationProblem(requestId, 'update_conclusion: args must be an object');
    }
    const v = input as Record<string, unknown>;
    // Story 2.6 review patch P14: reject extra properties (matches the
    // declared `argsSchema.additionalProperties: false`).
    const ALLOWED_KEYS = new Set(['entity_id', 'conclusion_id', 'reasoning', 'preferred']);
    for (const k of Object.keys(v)) {
      if (!ALLOWED_KEYS.has(k)) {
        return validationProblem(
          requestId,
          `update_conclusion: unexpected property '${k}' (allowed: entity_id, conclusion_id, reasoning, preferred)`,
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
    // Story 12.5 AC12: at least one of reasoning / preferred must be supplied.
    const hasReasoning = v.reasoning !== undefined;
    const hasPreferred = v.preferred !== undefined;
    if (!hasReasoning && !hasPreferred) {
      return validationProblem(
        requestId,
        'update_conclusion: at least one of `reasoning` or `preferred` must be supplied',
      );
    }
    let reasoning: string | undefined;
    if (hasReasoning) {
      // Story 2.6 review patch P13: reject whitespace-only reasoning when supplied.
      if (typeof v.reasoning !== 'string' || v.reasoning.trim().length === 0) {
        return validationProblem(
          requestId,
          'update_conclusion: reasoning (when supplied) must be a non-empty, non-whitespace string',
        );
      }
      if (v.reasoning.length > REASONING_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `update_conclusion: reasoning exceeds ${REASONING_MAX_LENGTH} chars`,
        );
      }
      reasoning = v.reasoning;
    }
    let preferred: boolean | undefined;
    if (hasPreferred) {
      if (typeof v.preferred !== 'boolean') {
        return validationProblem(
          requestId,
          'update_conclusion: preferred must be a boolean when supplied',
        );
      }
      preferred = v.preferred;
    }
    return {
      entity_id: v.entity_id,
      conclusion_id: v.conclusion_id,
      ...(reasoning !== undefined ? { reasoning } : {}),
      ...(preferred !== undefined ? { preferred } : {}),
    };
  },
  buildPayload(args, ectx: OperationExecutionCtx): UpdateConclusionPayload {
    return {
      entity_id: args.entity_id,
      conclusion_id: args.conclusion_id,
      ...(args.reasoning !== undefined ? { reasoning: args.reasoning } : {}),
      ...(args.preferred !== undefined ? { preferred: args.preferred } : {}),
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
    const fm = entity.frontmatter as {
      conclusions?: Array<{ id: string; fact?: string; preferred?: boolean; reasoning?: string; [k: string]: unknown }>;
    };
    const conclusions = fm.conclusions ?? [];
    const idx = conclusions.findIndex((c) => c.id === payload.conclusion_id);
    if (idx < 0) {
      // No silent autocorrect (Top-10 Rule 7) — refuse the apply.
      throw new Error(
        `update_conclusion.apply: conclusion_id ${payload.conclusion_id} not found in person ${payload.entity_id}`,
      );
    }
    const target = conclusions[idx]!;
    const now = ctx.now();
    // Story 12.5 AC12 — atomic preferred-flip. When the patch sets
    // preferred:true, demote every sibling conclusion on the same fact
    // that is currently preferred. Mirrors Story 12.4 create-conclusion's
    // logic at create-conclusion.ts:303-309.
    let updatedConclusions = conclusions.map((c, i) => {
      if (i === idx) {
        // Story 2.6 review patch P7: bump the Conclusion's own updated/updated_by
        // so the per-Conclusion audit trail reflects this edit. Conclusion
        // schema lists these as required; without the bump, schema validation
        // could reject the apply step on schema-strict data.
        return {
          ...c,
          ...(payload.reasoning !== undefined ? { reasoning: payload.reasoning } : {}),
          ...(payload.preferred !== undefined ? { preferred: payload.preferred } : {}),
          updated: now,
          updated_by: { kind: 'human' },
        };
      }
      return c;
    });
    if (payload.preferred === true) {
      const targetFact = target.fact;
      // Review patch (Edge H7) — guard against legacy data that has
      // conclusions without a `fact` field. The schema requires fact,
      // but apply-time defense ensures we never silently demote
      // unrelated fact-less siblings when targetFact is undefined.
      if (typeof targetFact !== 'string' || targetFact.length === 0) {
        throw new Error(
          `update_conclusion.apply: conclusion ${payload.conclusion_id} has no fact; cannot atomic-flip preferred`,
        );
      }
      updatedConclusions = updatedConclusions.map((c, i) => {
        if (i !== idx && c.fact === targetFact && c.preferred === true) {
          return {
            ...c,
            preferred: false,
            updated: now,
            updated_by: { kind: 'human' },
          };
        }
        return c;
      });
    }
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
