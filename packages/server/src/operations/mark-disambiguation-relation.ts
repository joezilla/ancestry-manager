import { readEntity, type TransactionContext } from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { actingHumanProvenance } from '../auth/acting.js';

/**
 * Story 5.3 — `mark_disambiguation_relation`.
 *
 * Atomic two-Person write that records one of two relations between two
 * Persons sharing a display name:
 *   - `different`     → adds each id to the other's `dnd_pair_ids[]` so the
 *                       merge-suggester (future Epic 10) skips them.
 *   - `candidate_same` → adds an entry to each Person's
 *                       `candidate_merge_with[]` with a reasoning note
 *                       (the same reasoning is recorded on both sides).
 *
 * Both writes happen inside ONE `withTransaction` so the canonical store
 * never diverges (A points at B but B doesn't point at A). The op uses
 * `tx.writeEntity` twice — the underlying transaction wrapper batches both
 * file edits + index updates + git commit into a single atomic operation
 * (Top-10 Rule 5).
 *
 * Idempotency:
 *   - When the relation is `different` and `entity_id_b` is already in
 *     `A.dnd_pair_ids[]` (and vice versa), the op is a no-op — the file
 *     write skips the spread/append.
 *   - When the relation is `candidate_same`, an existing entry in
 *     `A.candidate_merge_with[]` for `entity_id_b` is REPLACED with the
 *     new reasoning + recorded_at. This matches Story 5.3 Open Question 3
 *     (replace, with the new reasoning_note recording the change).
 *   - request_id idempotency (Top-10 Rule 8) is handled by the standard
 *     `processed_requests` table — duplicate request_ids are no-ops.
 */

const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const REASONING_MAX_LENGTH = 10_000;
const RELATION_VALUES = ['different', 'candidate_same'] as const;
type Relation = (typeof RELATION_VALUES)[number];

export interface MarkDisambiguationRelationArgs {
  entity_id_a: string;
  entity_id_b: string;
  relation: Relation;
  reasoning?: string;
}

export interface MarkDisambiguationRelationPayload {
  entity_id_a: string;
  entity_id_b: string;
  relation: Relation;
  reasoning?: string;
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  recorded_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    entity_id_a: { type: 'string', pattern: PERSON_ID_PATTERN.source },
    entity_id_b: { type: 'string', pattern: PERSON_ID_PATTERN.source },
    relation: { type: 'string', enum: [...RELATION_VALUES] },
    reasoning: { type: 'string', maxLength: REASONING_MAX_LENGTH },
  },
  required: ['entity_id_a', 'entity_id_b', 'relation'],
  additionalProperties: false,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

interface PersonFmShape {
  dnd_pair_ids?: string[];
  candidate_merge_with?: Array<{ person_id: string; reasoning?: string; recorded_at?: string }>;
  [key: string]: unknown;
}

function addToDndPairs(fm: PersonFmShape, otherId: string): PersonFmShape['dnd_pair_ids'] {
  const existing = Array.isArray(fm.dnd_pair_ids) ? fm.dnd_pair_ids : [];
  if (existing.includes(otherId)) return existing;
  return [...existing, otherId];
}

function upsertCandidate(
  fm: PersonFmShape,
  otherId: string,
  reasoning: string | undefined,
  recordedAt: string,
): PersonFmShape['candidate_merge_with'] {
  const existing = Array.isArray(fm.candidate_merge_with) ? fm.candidate_merge_with : [];
  const filtered = existing.filter((e) => e.person_id !== otherId);
  const entry: { person_id: string; reasoning?: string; recorded_at: string } = {
    person_id: otherId,
    recorded_at: recordedAt,
  };
  if (reasoning !== undefined) entry.reasoning = reasoning;
  return [...filtered, entry];
}

export const markDisambiguationRelationOperation: OperationDefinition<
  MarkDisambiguationRelationArgs,
  MarkDisambiguationRelationPayload
> = {
  name: 'mark_disambiguation_relation',
  description:
    'Record a disambiguation relation between two Persons sharing a display name. ' +
    'Either "different" (skip from merge-suggester) or "candidate_same" (queue for merge ' +
    'consideration with a reasoning note). Per FR60 the write is staged.',
  argsSchema,
  parseArgs(input, requestId): MarkDisambiguationRelationArgs | ProblemDetails {
    if (!isPlainObject(input)) {
      return validationProblem(
        requestId,
        'mark_disambiguation_relation: args must be an object',
      );
    }
    const v = input as Record<string, unknown>;
    const ALLOWED = new Set(['entity_id_a', 'entity_id_b', 'relation', 'reasoning']);
    for (const k of Object.keys(v)) {
      if (!ALLOWED.has(k)) {
        return validationProblem(
          requestId,
          `mark_disambiguation_relation: unexpected property '${k}'`,
        );
      }
    }
    if (typeof v.entity_id_a !== 'string' || !PERSON_ID_PATTERN.test(v.entity_id_a)) {
      return validationProblem(
        requestId,
        'mark_disambiguation_relation: entity_id_a must be a Person ID (P-<ULID>)',
      );
    }
    if (typeof v.entity_id_b !== 'string' || !PERSON_ID_PATTERN.test(v.entity_id_b)) {
      return validationProblem(
        requestId,
        'mark_disambiguation_relation: entity_id_b must be a Person ID (P-<ULID>)',
      );
    }
    if (v.entity_id_a === v.entity_id_b) {
      return validationProblem(
        requestId,
        'mark_disambiguation_relation: entity_id_a and entity_id_b must be different',
      );
    }
    if (typeof v.relation !== 'string' || !(RELATION_VALUES as readonly string[]).includes(v.relation)) {
      return validationProblem(
        requestId,
        `mark_disambiguation_relation: relation must be one of ${RELATION_VALUES.join(', ')}`,
      );
    }
    let reasoning: string | undefined;
    if (v.reasoning !== undefined) {
      if (typeof v.reasoning !== 'string') {
        return validationProblem(
          requestId,
          'mark_disambiguation_relation: reasoning must be a string',
        );
      }
      if (v.reasoning.length > REASONING_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `mark_disambiguation_relation: reasoning exceeds ${REASONING_MAX_LENGTH} chars`,
        );
      }
      reasoning = v.reasoning;
    }
    return {
      entity_id_a: v.entity_id_a,
      entity_id_b: v.entity_id_b,
      relation: v.relation as Relation,
      ...(reasoning !== undefined ? { reasoning } : {}),
    };
  },
  buildPayload(args, ectx: OperationExecutionCtx): MarkDisambiguationRelationPayload {
    return {
      entity_id_a: args.entity_id_a,
      entity_id_b: args.entity_id_b,
      relation: args.relation,
      ...(args.reasoning !== undefined ? { reasoning: args.reasoning } : {}),
      proposed_by: ectx.provenance,
      recorded_at: ectx.ctx.now(),
    };
  },
  // Both Persons are touched; we report A as the primary target. The
  // staging/review-queue surface lists this write once with target_entity=A;
  // the actual file write touches both within the same transaction.
  targetEntity(args): string {
    return args.entity_id_a;
  },
  async apply(
    tx: TransactionContext,
    payload: MarkDisambiguationRelationPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const personA = await readEntity(ctx.dataRepoRoot, 'person', payload.entity_id_a);
    const personB = await readEntity(ctx.dataRepoRoot, 'person', payload.entity_id_b);

    const now = payload.recorded_at;
    // PersonFmShape is a structural view used to compute the new array
    // values; spread the ORIGINAL `frontmatter` into the write so the
    // FrontmatterBase discriminator (id/type/schema_version/created/...)
    // survives.
    const fmAShape = personA.frontmatter as unknown as PersonFmShape;
    const fmBShape = personB.frontmatter as unknown as PersonFmShape;

    if (payload.relation === 'different') {
      tx.writeEntity('person', {
        frontmatter: {
          ...personA.frontmatter,
          dnd_pair_ids: addToDndPairs(fmAShape, payload.entity_id_b),
          updated: now,
          updated_by: actingHumanProvenance(),
        },
        body: personA.body,
      });
      tx.writeEntity('person', {
        frontmatter: {
          ...personB.frontmatter,
          dnd_pair_ids: addToDndPairs(fmBShape, payload.entity_id_a),
          updated: now,
          updated_by: actingHumanProvenance(),
        },
        body: personB.body,
      });
    } else {
      // candidate_same — symmetric upsert with reasoning note on both.
      tx.writeEntity('person', {
        frontmatter: {
          ...personA.frontmatter,
          candidate_merge_with: upsertCandidate(
            fmAShape,
            payload.entity_id_b,
            payload.reasoning,
            now,
          ),
          updated: now,
          updated_by: actingHumanProvenance(),
        },
        body: personA.body,
      });
      tx.writeEntity('person', {
        frontmatter: {
          ...personB.frontmatter,
          candidate_merge_with: upsertCandidate(
            fmBShape,
            payload.entity_id_a,
            payload.reasoning,
            now,
          ),
          updated: now,
          updated_by: actingHumanProvenance(),
        },
        body: personB.body,
      });
    }
  },
};
