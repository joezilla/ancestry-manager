import {
  readEntity,
  reciprocalKindOf,
  type TransactionContext,
} from '@ancestry-manager/core';
import {
  isProblemDetails,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { actingHumanProvenance } from '../auth/acting.js';

const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const COMPOSITE_EVIDENCE_REF_PATTERN =
  /^S-[0-9A-HJKMNP-TV-Z]{26}#EV-[0-9A-HJKMNP-TV-Z]{26}$/;
const REASONING_MAX_LENGTH = 10_000;

const RELATION_KINDS = [
  'parent',
  'child',
  'spouse',
  'partner',
  'sibling',
  'guardian',
  'ward',
  'godparent',
  'godchild',
] as const;
type RelationKind = (typeof RELATION_KINDS)[number];

const SURETY_VALUES = ['negligible', 'low', 'medium', 'high', 'certain'] as const;
type Surety = (typeof SURETY_VALUES)[number];
/** Story 18.1 — nature of a parent/child link. Absent = birth. */
const PEDIGREE_VALUES = ['birth', 'adoptive', 'candidate'] as const;
type Pedigree = (typeof PEDIGREE_VALUES)[number];
const PEDIGREE_KINDS = new Set(['parent', 'child']);
function isPedigree(v: unknown): v is Pedigree {
  return typeof v === 'string' && (PEDIGREE_VALUES as readonly string[]).includes(v);
}

interface RelationShape {
  kind: RelationKind;
  other_id: string;
  surety: Surety;
  evidence_refs?: string[];
  qualifiers?: { start_time?: string; end_time?: string; end_reason?: string };
  reasoning?: string;
  pedigree?: Pedigree;
}

export type UpdatePersonRelationsArgs =
  | { entity_id: string; action: 'add'; auto_mirror?: boolean } & RelationShape
  | {
      entity_id: string;
      action: 'update';
      auto_mirror?: boolean;
      relation_index?: number;
      kind?: RelationKind;
      other_id?: string;
      patch: Partial<RelationShape>;
    }
  | {
      entity_id: string;
      action: 'delete';
      auto_mirror?: boolean;
      relation_index?: number;
      kind?: RelationKind;
      other_id?: string;
    };

export interface UpdatePersonRelationsPayload {
  args: UpdatePersonRelationsArgs;
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    entity_id: { type: 'string', pattern: PERSON_ID_PATTERN.source },
    action: { type: 'string', enum: ['add', 'update', 'delete'] },
    auto_mirror: { type: 'boolean' },
    // Branch-specific properties — validated in parseArgs.
    kind: { type: 'string', enum: [...RELATION_KINDS] },
    other_id: { type: 'string', pattern: PERSON_ID_PATTERN.source },
    surety: { type: 'string', enum: [...SURETY_VALUES] },
    evidence_refs: {
      type: 'array',
      items: { type: 'string', pattern: COMPOSITE_EVIDENCE_REF_PATTERN.source },
    },
    qualifiers: {
      type: 'object',
      properties: {
        start_time: { type: 'string' },
        end_time: { type: 'string' },
        end_reason: { type: 'string' },
      },
      additionalProperties: false,
    },
    reasoning: { type: 'string', maxLength: REASONING_MAX_LENGTH },
    pedigree: { type: 'string', enum: [...PEDIGREE_VALUES] },
    relation_index: { type: 'integer', minimum: 0 },
    patch: { type: 'object', additionalProperties: true },
  },
  required: ['entity_id', 'action'],
  additionalProperties: false,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isRelationKind(v: unknown): v is RelationKind {
  return typeof v === 'string' && (RELATION_KINDS as readonly string[]).includes(v);
}

function isSurety(v: unknown): v is Surety {
  return typeof v === 'string' && (SURETY_VALUES as readonly string[]).includes(v);
}

function validateRelationShape(
  v: Record<string, unknown>,
  requestId: string,
  opPrefix: string,
): RelationShape | ProblemDetails {
  if (!isRelationKind(v.kind)) {
    return validationProblem(
      requestId,
      `${opPrefix}: kind must be one of ${RELATION_KINDS.join(', ')}`,
    );
  }
  if (typeof v.other_id !== 'string' || !PERSON_ID_PATTERN.test(v.other_id)) {
    return validationProblem(requestId, `${opPrefix}: other_id must be a Person ID`);
  }
  if (!isSurety(v.surety)) {
    return validationProblem(
      requestId,
      `${opPrefix}: surety must be one of ${SURETY_VALUES.join(', ')}`,
    );
  }
  const out: RelationShape = { kind: v.kind, other_id: v.other_id, surety: v.surety };
  if (v.evidence_refs !== undefined) {
    if (!Array.isArray(v.evidence_refs)) {
      return validationProblem(requestId, `${opPrefix}: evidence_refs must be an array`);
    }
    for (let i = 0; i < v.evidence_refs.length; i += 1) {
      const ref = v.evidence_refs[i];
      if (typeof ref !== 'string' || !COMPOSITE_EVIDENCE_REF_PATTERN.test(ref)) {
        return validationProblem(
          requestId,
          `${opPrefix}: evidence_refs[${i}] must match S-<ULID>#EV-<ULID>`,
        );
      }
    }
    out.evidence_refs = v.evidence_refs as string[];
  }
  if (v.qualifiers !== undefined) {
    if (!isPlainObject(v.qualifiers)) {
      return validationProblem(requestId, `${opPrefix}: qualifiers must be an object`);
    }
    const q = v.qualifiers;
    const ALLOWED_Q = new Set(['start_time', 'end_time', 'end_reason']);
    for (const k of Object.keys(q)) {
      if (!ALLOWED_Q.has(k)) {
        return validationProblem(requestId, `${opPrefix}: qualifiers.${k} is not allowed`);
      }
    }
    out.qualifiers = {};
    if (q.start_time !== undefined) {
      if (typeof q.start_time !== 'string') {
        return validationProblem(
          requestId,
          `${opPrefix}: qualifiers.start_time must be a string`,
        );
      }
      out.qualifiers.start_time = q.start_time;
    }
    if (q.end_time !== undefined) {
      if (typeof q.end_time !== 'string') {
        return validationProblem(
          requestId,
          `${opPrefix}: qualifiers.end_time must be a string`,
        );
      }
      out.qualifiers.end_time = q.end_time;
    }
    if (q.end_reason !== undefined) {
      if (typeof q.end_reason !== 'string') {
        return validationProblem(
          requestId,
          `${opPrefix}: qualifiers.end_reason must be a string`,
        );
      }
      out.qualifiers.end_reason = q.end_reason;
    }
  }
  if (v.reasoning !== undefined) {
    if (typeof v.reasoning !== 'string') {
      return validationProblem(requestId, `${opPrefix}: reasoning must be a string`);
    }
    if (v.reasoning.length > REASONING_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `${opPrefix}: reasoning exceeds ${REASONING_MAX_LENGTH} chars`,
      );
    }
    out.reasoning = v.reasoning;
  }
  if (v.pedigree !== undefined) {
    if (!isPedigree(v.pedigree)) {
      return validationProblem(
        requestId,
        `${opPrefix}: pedigree must be one of ${PEDIGREE_VALUES.join(', ')}`,
      );
    }
    if (!PEDIGREE_KINDS.has(out.kind)) {
      return validationProblem(
        requestId,
        `${opPrefix}: pedigree applies only to parent/child relations (got kind '${out.kind}')`,
      );
    }
    out.pedigree = v.pedigree;
  }
  return out;
}

/**
 * Story 12.4 Task 7 — update_person_relations.
 *
 * Discriminated add/update/delete on Person.relations[]. Optional
 * `auto_mirror` flag (default ON in this op — callers must opt out)
 * queues a paired write on the other person in the same transaction so
 * both directions land atomically.
 *
 * For update/delete, the locator is `relation_index` (preferred — fast,
 * unambiguous) OR composite `(kind, other_id)` (rejected if multiple
 * matches — caller must use relation_index). The mirror write uses the
 * reciprocal kind from `RECIPROCAL_KIND` (shared core/web map per Task 2).
 *
 * Mirror failure for update/delete is best-effort: when the mirror
 * relation is missing on the other person, the apply LOGS a warning via
 * Pino and completes the primary write. The Family-tab's asymmetric chip
 * (Story 12.3) surfaces this state to the curator.
 */
export const updatePersonRelationsOperation: OperationDefinition<
  UpdatePersonRelationsArgs,
  UpdatePersonRelationsPayload
> = {
  name: 'update_person_relations',
  description:
    "Add / update / delete a relation in Person.relations[]. Optional auto_mirror (default ON) queues a paired write on the other person in the same transaction.",
  argsSchema,
  parseArgs(input, requestId): UpdatePersonRelationsArgs | ProblemDetails {
    if (!isPlainObject(input)) {
      return validationProblem(requestId, 'update_person_relations: args must be an object');
    }
    const v = input as Record<string, unknown>;
    const ALLOWED = new Set([
      'entity_id',
      'action',
      'auto_mirror',
      'kind',
      'other_id',
      'surety',
      'evidence_refs',
      'qualifiers',
      'reasoning',
      'pedigree',
      'relation_index',
      'patch',
    ]);
    for (const k of Object.keys(v)) {
      if (!ALLOWED.has(k)) {
        return validationProblem(
          requestId,
          `update_person_relations: unexpected property '${k}'`,
        );
      }
    }
    if (typeof v.entity_id !== 'string' || !PERSON_ID_PATTERN.test(v.entity_id)) {
      return validationProblem(
        requestId,
        'update_person_relations: entity_id must be a Person ID (P-<ULID>)',
      );
    }
    if (v.action !== 'add' && v.action !== 'update' && v.action !== 'delete') {
      return validationProblem(
        requestId,
        "update_person_relations: action must be one of 'add', 'update', 'delete'",
      );
    }
    const autoMirror = v.auto_mirror === undefined ? true : v.auto_mirror;
    if (typeof autoMirror !== 'boolean') {
      return validationProblem(
        requestId,
        'update_person_relations: auto_mirror must be a boolean if supplied',
      );
    }

    if (v.action === 'add') {
      const shape = validateRelationShape(v, requestId, 'update_person_relations.add');
      if (isProblemDetails(shape)) return shape;
      // Cannot mirror a relation to self (other_id === entity_id is nonsensical).
      if (shape.other_id === v.entity_id) {
        return validationProblem(
          requestId,
          'update_person_relations.add: other_id cannot equal entity_id (no self-relations)',
        );
      }
      return {
        entity_id: v.entity_id,
        action: 'add' as const,
        auto_mirror: autoMirror,
        ...shape,
      };
    }

    // update / delete: locator validation.
    const hasIndex = v.relation_index !== undefined;
    const hasComposite = v.kind !== undefined && v.other_id !== undefined;
    if (!hasIndex && !hasComposite) {
      return validationProblem(
        requestId,
        `update_person_relations.${v.action}: provide relation_index OR (kind, other_id) to locate the relation`,
      );
    }
    // Review patch (MED) — reject ambiguity: when caller supplies BOTH
    // index and composite, intent is unclear and silent-prefer-index
    // hides the second locator's mismatch. Require exactly one form.
    if (hasIndex && hasComposite) {
      return validationProblem(
        requestId,
        `update_person_relations.${v.action}: supply EITHER relation_index OR (kind, other_id), not both`,
      );
    }
    if (hasIndex && typeof v.relation_index !== 'number') {
      return validationProblem(
        requestId,
        `update_person_relations.${v.action}: relation_index must be a non-negative integer`,
      );
    }
    if (hasIndex && (!Number.isInteger(v.relation_index) || (v.relation_index as number) < 0)) {
      return validationProblem(
        requestId,
        `update_person_relations.${v.action}: relation_index must be a non-negative integer`,
      );
    }
    if (hasComposite) {
      if (!isRelationKind(v.kind)) {
        return validationProblem(
          requestId,
          `update_person_relations.${v.action}: kind must be one of ${RELATION_KINDS.join(', ')}`,
        );
      }
      if (typeof v.other_id !== 'string' || !PERSON_ID_PATTERN.test(v.other_id)) {
        return validationProblem(
          requestId,
          `update_person_relations.${v.action}: other_id must be a Person ID`,
        );
      }
      // Review patch (H4) — composite locator MUST NOT point at self;
      // a self-relation can never exist legitimately (parseArgs.add
      // rejects them), so locating one here is a caller error.
      if (v.other_id === v.entity_id) {
        return validationProblem(
          requestId,
          `update_person_relations.${v.action}: other_id cannot equal entity_id (self-relations are not permitted)`,
        );
      }
    }

    if (v.action === 'update') {
      if (!isPlainObject(v.patch)) {
        return validationProblem(
          requestId,
          'update_person_relations.update: patch must be an object',
        );
      }
      // The patch only allows a subset of relation fields.
      const ALLOWED_PATCH = new Set([
        'kind',
        'other_id',
        'surety',
        'evidence_refs',
        'qualifiers',
        'reasoning',
        'pedigree',
      ]);
      for (const k of Object.keys(v.patch)) {
        if (!ALLOWED_PATCH.has(k)) {
          return validationProblem(
            requestId,
            `update_person_relations.update.patch: field '${k}' is not patchable`,
          );
        }
      }
      const patch: Partial<RelationShape> = {};
      const p = v.patch;
      if (p.kind !== undefined) {
        if (!isRelationKind(p.kind)) {
          return validationProblem(
            requestId,
            'update_person_relations.update.patch.kind invalid',
          );
        }
        patch.kind = p.kind;
      }
      if (p.other_id !== undefined) {
        if (typeof p.other_id !== 'string' || !PERSON_ID_PATTERN.test(p.other_id)) {
          return validationProblem(
            requestId,
            'update_person_relations.update.patch.other_id must be a Person ID',
          );
        }
        // Review patch (H4) — patching to a self-relation is rejected for
        // the same reason as the add path: nonsensical and would corrupt
        // the mirror logic.
        if (p.other_id === v.entity_id) {
          return validationProblem(
            requestId,
            'update_person_relations.update.patch.other_id cannot equal entity_id (no self-relations)',
          );
        }
        patch.other_id = p.other_id;
      }
      if (p.surety !== undefined) {
        if (!isSurety(p.surety)) {
          return validationProblem(
            requestId,
            'update_person_relations.update.patch.surety invalid',
          );
        }
        patch.surety = p.surety;
      }
      if (p.evidence_refs !== undefined) {
        if (!Array.isArray(p.evidence_refs)) {
          return validationProblem(
            requestId,
            'update_person_relations.update.patch.evidence_refs must be an array',
          );
        }
        // Review patch (MED) — mirror the add-path max-100 cap.
        if (p.evidence_refs.length > 100) {
          return validationProblem(
            requestId,
            'update_person_relations.update.patch.evidence_refs exceeds 100 entries',
          );
        }
        for (let i = 0; i < p.evidence_refs.length; i += 1) {
          const ref = p.evidence_refs[i];
          if (typeof ref !== 'string' || !COMPOSITE_EVIDENCE_REF_PATTERN.test(ref)) {
            return validationProblem(
              requestId,
              `update_person_relations.update.patch.evidence_refs[${i}] invalid`,
            );
          }
        }
        patch.evidence_refs = [...p.evidence_refs] as string[];
      }
      if (p.qualifiers !== undefined) {
        if (!isPlainObject(p.qualifiers)) {
          return validationProblem(
            requestId,
            'update_person_relations.update.patch.qualifiers must be an object',
          );
        }
        // Review patch (H5) — deep-validate qualifiers in the update branch
        // (the add path already does this via validateRelationShape).
        // Without this, a malicious caller could smuggle prototype-
        // polluting keys (`__proto__`, `constructor`) or arbitrary
        // nested objects into the staged payload.
        const ALLOWED_Q = new Set(['start_time', 'end_time', 'end_reason']);
        for (const k of Object.keys(p.qualifiers)) {
          if (!ALLOWED_Q.has(k)) {
            return validationProblem(
              requestId,
              `update_person_relations.update.patch.qualifiers.${k} is not allowed (only start_time, end_time, end_reason)`,
            );
          }
        }
        const cleanQualifiers: { start_time?: string; end_time?: string; end_reason?: string } = {};
        const pq = p.qualifiers as Record<string, unknown>;
        if (pq.start_time !== undefined) {
          if (typeof pq.start_time !== 'string') {
            return validationProblem(
              requestId,
              'update_person_relations.update.patch.qualifiers.start_time must be a string',
            );
          }
          cleanQualifiers.start_time = pq.start_time;
        }
        if (pq.end_time !== undefined) {
          if (typeof pq.end_time !== 'string') {
            return validationProblem(
              requestId,
              'update_person_relations.update.patch.qualifiers.end_time must be a string',
            );
          }
          cleanQualifiers.end_time = pq.end_time;
        }
        if (pq.end_reason !== undefined) {
          if (typeof pq.end_reason !== 'string') {
            return validationProblem(
              requestId,
              'update_person_relations.update.patch.qualifiers.end_reason must be a string',
            );
          }
          cleanQualifiers.end_reason = pq.end_reason;
        }
        if (
          cleanQualifiers.start_time &&
          cleanQualifiers.end_time &&
          cleanQualifiers.start_time > cleanQualifiers.end_time
        ) {
          return validationProblem(
            requestId,
            'update_person_relations.update.patch.qualifiers.start_time must be <= end_time',
          );
        }
        patch.qualifiers = cleanQualifiers;
      }
      if (p.reasoning !== undefined) {
        if (typeof p.reasoning !== 'string' || p.reasoning.length > REASONING_MAX_LENGTH) {
          return validationProblem(
            requestId,
            `update_person_relations.update.patch.reasoning must be a string ≤${REASONING_MAX_LENGTH} chars`,
          );
        }
        patch.reasoning = p.reasoning;
      }
      if (p.pedigree !== undefined) {
        if (!isPedigree(p.pedigree)) {
          return validationProblem(
            requestId,
            `update_person_relations.update.patch.pedigree must be one of ${PEDIGREE_VALUES.join(', ')}`,
          );
        }
        patch.pedigree = p.pedigree;
      }
      if (Object.keys(patch).length === 0) {
        return validationProblem(
          requestId,
          'update_person_relations.update.patch is empty',
        );
      }
      return {
        entity_id: v.entity_id,
        action: 'update',
        auto_mirror: autoMirror,
        ...(hasIndex ? { relation_index: v.relation_index as number } : {}),
        ...(hasComposite
          ? { kind: v.kind as RelationKind, other_id: v.other_id as string }
          : {}),
        patch,
      };
    }

    // delete
    return {
      entity_id: v.entity_id,
      action: 'delete',
      auto_mirror: autoMirror,
      ...(hasIndex ? { relation_index: v.relation_index as number } : {}),
      ...(hasComposite
        ? { kind: v.kind as RelationKind, other_id: v.other_id as string }
        : {}),
    };
  },
  buildPayload(args, ectx: OperationExecutionCtx): UpdatePersonRelationsPayload {
    return {
      args,
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  targetEntity(args): string {
    return args.entity_id;
  },
  async apply(
    tx: TransactionContext,
    payload: UpdatePersonRelationsPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const args = payload.args;
    const primary = await readEntity(ctx.dataRepoRoot, 'person', args.entity_id);
    const primaryFm = primary.frontmatter as {
      relations?: Array<Record<string, unknown>>;
      [k: string]: unknown;
    };
    const relations = primaryFm.relations ?? [];
    const now = ctx.now();

    // Three mirror-action types, queued onto the same transaction so all
    // commit atomically (or roll back together) with the primary write.
    //
    // Review patch (H2+H3): the update branch may produce BOTH a
    // `delete-old-mirror` AND an `add-new-mirror` when the patch changes
    // `kind` or `other_id`. The prior in-place patch-the-mirror approach
    // silently left dangling reverse-links on the OLD other-person and
    // never created the NEW mirror.
    interface AddMirror {
      kind: 'add';
      other_id: string;
      relation: Record<string, unknown>;
    }
    interface PatchMirror {
      kind: 'patch';
      other_id: string;
      locator: { kind: string; other_id: string };
      patch: Record<string, unknown>;
    }
    interface DeleteMirror {
      kind: 'delete';
      other_id: string;
      locator: { kind: string; other_id: string };
    }
    type MirrorAction = AddMirror | PatchMirror | DeleteMirror;
    const mirrorActions: MirrorAction[] = [];
    let updatedRelations: Array<Record<string, unknown>>;

    if (args.action === 'add') {
      // Story 12.6 review patch (MED-P7): persist `created_by` onto the
      // new relation sub-entity so the read-side AI-staged detection
      // (Story 12.3 FamilyCard + Story 12.6 RelationEditCard's gradient/
      // pill) actually works against real server data. Without this,
      // every relation read back from the canonical store falsely looks
      // human-authored and the AI-staged visual treatment is dead code.
      const newRelation: Record<string, unknown> = {
        kind: args.kind,
        other_id: args.other_id,
        surety: args.surety,
        ...(args.evidence_refs ? { evidence_refs: [...args.evidence_refs] } : {}),
        ...(args.qualifiers ? { qualifiers: { ...args.qualifiers } } : {}),
        ...(args.reasoning ? { reasoning: args.reasoning } : {}),
        ...(args.pedigree ? { pedigree: args.pedigree } : {}),
        created_by: payload.proposed_by,
        created_at: payload.proposed_at,
      };
      updatedRelations = [...relations, newRelation];
      if (args.auto_mirror) {
        const reverseKind = reciprocalKindOf(args.kind);
        if (!reverseKind) {
          throw new Error(
            `update_person_relations.add: no reciprocal kind for '${args.kind}' (cannot auto-mirror)`,
          );
        }
        mirrorActions.push({
          kind: 'add',
          other_id: args.other_id,
          relation: {
            kind: reverseKind,
            other_id: args.entity_id,
            surety: args.surety,
            ...(args.evidence_refs ? { evidence_refs: [...args.evidence_refs] } : {}),
            ...(args.qualifiers ? { qualifiers: { ...args.qualifiers } } : {}),
            ...(args.reasoning ? { reasoning: args.reasoning } : {}),
            ...(args.pedigree ? { pedigree: args.pedigree } : {}),
            created_by: payload.proposed_by,
            created_at: payload.proposed_at,
          },
        });
      }
    } else if (args.action === 'update') {
      const idx = locateRelationIndex(relations, args);
      if (idx < 0) {
        throw new Error('update_person_relations.update: relation not found');
      }
      const old = relations[idx]!;
      const oldKind = old.kind as string;
      const oldOtherId = old.other_id as string;
      const patch = args.patch as Record<string, unknown>;
      const next = { ...old, ...patch };
      updatedRelations = relations.map((r, i) => (i === idx ? next : r));
      if (args.auto_mirror) {
        const newKind = (patch.kind as string | undefined) ?? oldKind;
        const newOtherId = (patch.other_id as string | undefined) ?? oldOtherId;
        const kindOrOtherChanged = newKind !== oldKind || newOtherId !== oldOtherId;
        if (kindOrOtherChanged) {
          // Review patch (H2+H3): delete-old + add-new semantics.
          // Remove the stale mirror from the OLD other-person's relations
          // AND write a fresh mirror onto the NEW other-person's relations.
          const oldReverseKind = reciprocalKindOf(oldKind);
          if (oldReverseKind) {
            mirrorActions.push({
              kind: 'delete',
              other_id: oldOtherId,
              locator: { kind: oldReverseKind, other_id: args.entity_id },
            });
          }
          const newReverseKind = reciprocalKindOf(newKind);
          if (newReverseKind) {
            mirrorActions.push({
              kind: 'add',
              other_id: newOtherId,
              relation: {
                kind: newReverseKind,
                other_id: args.entity_id,
                surety: (next.surety as string) ?? old.surety,
                ...((next.evidence_refs as unknown[] | undefined)
                  ? { evidence_refs: [...(next.evidence_refs as unknown[])] }
                  : {}),
                ...((next.qualifiers as Record<string, unknown> | undefined)
                  ? { qualifiers: { ...(next.qualifiers as Record<string, unknown>) } }
                  : {}),
                ...((next.reasoning as string | undefined)
                  ? { reasoning: next.reasoning }
                  : {}),
                ...((next.pedigree as string | undefined) && PEDIGREE_KINDS.has(newReverseKind)
                  ? { pedigree: next.pedigree }
                  : {}),
              },
            });
          }
        } else {
          // In-place patch of the existing mirror — kind/other_id stable.
          const reverseKind = reciprocalKindOf(oldKind);
          if (reverseKind) {
            // Strip kind/other_id from the patch; they're stable here and
            // the mirror locator already pinpoints the row.
            const { kind: _ignored1, other_id: _ignored2, ...mirrorPatch } = patch;
            mirrorActions.push({
              kind: 'patch',
              other_id: oldOtherId,
              locator: { kind: reverseKind, other_id: args.entity_id },
              patch: mirrorPatch,
            });
          }
        }
      }
    } else {
      // delete
      const idx = locateRelationIndex(relations, args);
      if (idx < 0) {
        throw new Error('update_person_relations.delete: relation not found');
      }
      const old = relations[idx]!;
      updatedRelations = relations.filter((_r, i) => i !== idx);
      if (args.auto_mirror) {
        const oldKind = old.kind as string;
        const reverseKind = reciprocalKindOf(oldKind);
        if (reverseKind) {
          mirrorActions.push({
            kind: 'delete',
            other_id: old.other_id as string,
            locator: { kind: reverseKind, other_id: args.entity_id },
          });
        }
      }
    }

    tx.writeEntity('person', {
      frontmatter: {
        ...primary.frontmatter,
        relations: updatedRelations,
        updated: now,
        updated_by: actingHumanProvenance(),
      },
      body: primary.body,
    });

    // Execute mirror actions. Best-effort for patch/delete: log + continue
    // when the mirror cannot be located. ADD-mirror failures (target
    // person missing) ALSO log + continue per H13 review patch — the
    // primary write still represents the curator's intent and the
    // asymmetric-chip in the Family tab surfaces the drift.
    //
    // Mirror writes on the same other_id are merged into one writeEntity
    // call so the transaction stages exactly one write per touched person.
    const mirrorsByOtherId = new Map<string, MirrorAction[]>();
    for (const m of mirrorActions) {
      const list = mirrorsByOtherId.get(m.other_id) ?? [];
      list.push(m);
      mirrorsByOtherId.set(m.other_id, list);
    }
    for (const [otherId, actions] of mirrorsByOtherId) {
      let other;
      try {
        other = await readEntity(ctx.dataRepoRoot, 'person', otherId);
      } catch (err) {
        ctx.logger.warn(
          {
            event: 'mirror_entity_missing',
            primary: args.entity_id,
            other: otherId,
            action: args.action,
            err: (err as Error).message,
          },
          'update_person_relations: mirror entity unreadable, completing primary only',
        );
        continue;
      }
      const otherFm = other.frontmatter as {
        relations?: Array<Record<string, unknown>>;
        [k: string]: unknown;
      };
      const otherRelations = [...(otherFm.relations ?? [])];
      let anyApplied = false;
      for (const action of actions) {
        if (action.kind === 'add') {
          otherRelations.push(action.relation);
          anyApplied = true;
        } else if (action.kind === 'delete') {
          const mirrorIdx = otherRelations.findIndex(
            (r) => r.kind === action.locator.kind && r.other_id === action.locator.other_id,
          );
          if (mirrorIdx < 0) {
            ctx.logger.warn(
              {
                event: 'mirror_relation_not_found',
                primary: args.entity_id,
                other: otherId,
                locator: action.locator,
                action: 'delete',
              },
              'update_person_relations: mirror relation not found, completing primary only',
            );
            continue;
          }
          otherRelations.splice(mirrorIdx, 1);
          anyApplied = true;
        } else {
          // patch
          const mirrorIdx = otherRelations.findIndex(
            (r) => r.kind === action.locator.kind && r.other_id === action.locator.other_id,
          );
          if (mirrorIdx < 0) {
            ctx.logger.warn(
              {
                event: 'mirror_relation_not_found',
                primary: args.entity_id,
                other: otherId,
                locator: action.locator,
                action: 'update',
              },
              'update_person_relations: mirror relation not found, completing primary only',
            );
            continue;
          }
          otherRelations[mirrorIdx] = {
            ...otherRelations[mirrorIdx]!,
            ...action.patch,
          };
          anyApplied = true;
        }
      }
      if (anyApplied) {
        tx.writeEntity('person', {
          frontmatter: {
            ...other.frontmatter,
            relations: otherRelations,
            updated: now,
            updated_by: actingHumanProvenance(),
          },
          body: other.body,
        });
      }
    }
  },
};

/**
 * Locate the relation to update/delete. Prefer `relation_index`; fall
 * back to composite `(kind, other_id)`. Ambiguous composite (multiple
 * matches) throws — caller must use relation_index. parseArgs guarantees
 * exactly one locator form is supplied.
 */
function locateRelationIndex(
  relations: Array<Record<string, unknown>>,
  args: Extract<UpdatePersonRelationsArgs, { action: 'update' | 'delete' }>,
): number {
  if (args.relation_index !== undefined) {
    if (args.relation_index >= relations.length) {
      throw new Error(
        `update_person_relations.${args.action}: relation_index ${args.relation_index} out of bounds (only ${relations.length} relations)`,
      );
    }
    return args.relation_index;
  }
  if (args.kind === undefined || args.other_id === undefined) {
    // parseArgs should have caught this — defensive.
    return -1;
  }
  const matches = relations
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.kind === args.kind && r.other_id === args.other_id);
  if (matches.length === 0) return -1;
  if (matches.length > 1) {
    throw new Error(
      `update_person_relations.${args.action}: composite locator (${args.kind}, ${args.other_id}) matches ${matches.length} relations; use relation_index`,
    );
  }
  return matches[0]!.i;
}

// Review patch (H2+H3): the prior mapPatchForMirror helper was removed.
// The new delete-old + add-new semantics in apply() construct a fresh
// mirror payload from the merged `next` row instead of mapping a patch
// in-place — see the apply() implementation above.
