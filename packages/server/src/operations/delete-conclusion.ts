import { readEntity, type TransactionContext } from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { actingHumanProvenance } from '../auth/acting.js';

const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const CONCLUSION_ID_PATTERN = /^CO-[0-9A-HJKMNP-TV-Z]{26}$/;
const REASON_MAX_LENGTH = 2_000;

export interface DeleteConclusionArgs {
  entity_id: string; // Person ID
  conclusion_id: string;
  /** Optional: why the fact is removed (duplicate, wrong person, …). */
  reason?: string;
}

export interface DeleteConclusionPayload {
  entity_id: string;
  conclusion_id: string;
  reason?: string;
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    entity_id: { type: 'string', pattern: PERSON_ID_PATTERN.source },
    conclusion_id: { type: 'string', pattern: CONCLUSION_ID_PATTERN.source },
    reason: {
      type: 'string',
      minLength: 1,
      maxLength: REASON_MAX_LENGTH,
      description: 'Why the fact is removed, e.g. "duplicate of CO-…" or "belongs to a different person".',
    },
  },
  required: ['entity_id', 'conclusion_id'],
  additionalProperties: false,
};

/**
 * Story 21.7 — delete a Person Conclusion (a fact) outright.
 *
 * Staged like every write (FR60); applied by approve_staged_write, which
 * makes one git commit, so the removed fact stays recoverable from history.
 * Attachments the fact linked are not deleted. If the fact was preferred,
 * no sibling is promoted: choosing the next preferred fact is the
 * researcher's call (no silent autocorrect, Top-10 Rule 7).
 */
export const deleteConclusionOperation: OperationDefinition<
  DeleteConclusionArgs,
  DeleteConclusionPayload
> = {
  name: 'delete_conclusion',
  description:
    'Delete a Person Conclusion (a fact) outright. Per FR60 the delete is staged; approve via approve_staged_write. Media records the fact linked are kept. If it was the preferred fact, no sibling is promoted. Git history keeps the old version. Give `reason` to say why (e.g. duplicate, wrong person).',
  argsSchema,
  parseArgs(input, requestId): DeleteConclusionArgs | ProblemDetails {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return validationProblem(requestId, 'delete_conclusion: args must be an object');
    }
    const v = input as Record<string, unknown>;
    const ALLOWED_KEYS = new Set(['entity_id', 'conclusion_id', 'reason']);
    for (const k of Object.keys(v)) {
      if (!ALLOWED_KEYS.has(k)) {
        return validationProblem(
          requestId,
          `delete_conclusion: unexpected property '${k}' (allowed: ${[...ALLOWED_KEYS].join(', ')})`,
        );
      }
    }
    if (typeof v.entity_id !== 'string' || !PERSON_ID_PATTERN.test(v.entity_id)) {
      return validationProblem(
        requestId,
        'delete_conclusion: entity_id must be a valid Person ID (P-<ULID>)',
      );
    }
    if (typeof v.conclusion_id !== 'string' || !CONCLUSION_ID_PATTERN.test(v.conclusion_id)) {
      return validationProblem(requestId, 'delete_conclusion: conclusion_id must match CO-<ULID>');
    }
    let reason: string | undefined;
    if (v.reason !== undefined) {
      if (typeof v.reason !== 'string' || v.reason.trim().length === 0) {
        return validationProblem(
          requestId,
          'delete_conclusion: reason (when supplied) must be a non-empty, non-whitespace string',
        );
      }
      if (v.reason.length > REASON_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `delete_conclusion: reason exceeds ${REASON_MAX_LENGTH} chars`,
        );
      }
      reason = v.reason;
    }
    return {
      entity_id: v.entity_id,
      conclusion_id: v.conclusion_id,
      ...(reason !== undefined ? { reason } : {}),
    };
  },
  buildPayload(args, ectx: OperationExecutionCtx): DeleteConclusionPayload {
    return {
      entity_id: args.entity_id,
      conclusion_id: args.conclusion_id,
      ...(args.reason !== undefined ? { reason: args.reason } : {}),
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  async validateAsync(args, ectx): Promise<ProblemDetails | null> {
    let list: Array<{ id: string }>;
    try {
      const person = await readEntity(ectx.ctx.dataRepoRoot, 'person', args.entity_id);
      list = (person.frontmatter as { conclusions?: Array<{ id: string }> }).conclusions ?? [];
    } catch {
      return validationProblem(ectx.requestId, `delete_conclusion: person ${args.entity_id} not found`);
    }
    if (!list.some((c) => c.id === args.conclusion_id)) {
      return validationProblem(
        ectx.requestId,
        `delete_conclusion: conclusion ${args.conclusion_id} not found on ${args.entity_id}`,
      );
    }
    return null;
  },
  targetEntity(args): string {
    return args.entity_id;
  },
  async apply(
    tx: TransactionContext,
    payload: DeleteConclusionPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const entity = await readEntity(ctx.dataRepoRoot, 'person', payload.entity_id);
    const conclusions =
      (entity.frontmatter as { conclusions?: Array<{ id: string; [k: string]: unknown }> })
        .conclusions ?? [];
    const remaining = conclusions.filter((c) => c.id !== payload.conclusion_id);
    if (remaining.length === conclusions.length) {
      // No silent autocorrect (Top-10 Rule 7) — refuse the apply.
      throw new Error(
        `delete_conclusion.apply: conclusion_id ${payload.conclusion_id} not found in person ${payload.entity_id}`,
      );
    }
    tx.writeEntity('person', {
      frontmatter: {
        ...entity.frontmatter,
        conclusions: remaining,
        updated: ctx.now(),
        // Approval is human-initiated regardless of who proposed; the staged
        // file records the proposer via `proposed_by` (as update_conclusion).
        updated_by: actingHumanProvenance(),
      },
      body: entity.body,
    });
  },
};
