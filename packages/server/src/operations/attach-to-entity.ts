/**
 * Story 13.5 — `attach_to_entity` MCP operation.
 *
 * Binds an existing Attachment entity (Story 13.4) to a parent entity
 * (Person / Source / Artifact / Event / Place) by stable ID. Many-to-many:
 * the same Attachment can be referenced by multiple parents, with different
 * roles per parent (e.g., a Source's scan referenced as `primary_scan` on
 * the Source and `portrait` on a Person depicted in it).
 *
 * Args (v0.5 / Story 13.5 shape — REPLACES the v0.1 inline-binary shape):
 *   - target_entity: a P-/S-/AR- (or older A-)/E-/PL- ULID
 *   - attachment_id: an AT-ULID (Story 13.4's create_attachment registered it)
 *   - role?: one of the AttachmentRole enum, validated against the target type
 *   - caption?: free-text caption (length-capped + control-char-filtered)
 *
 * v0.1 callers passing `target_id`, `attachment_kind`, or an inline
 * `attachment` field are rejected with a Problem Details 400 directing
 * them to the new two-step (HTTP upload + MCP create_attachment + MCP
 * attach_to_entity) pattern. See AC #2 in the story spec.
 *
 * Apply behavior CHANGED vs v0.1: the old apply appended `[[<type>:<id>]]`
 * to the entity BODY. The new apply mutates the FRONTMATTER `attachments[]`
 * array. Legacy body references on existing entities are NOT removed by
 * Story 13.5 — a future cleanup story may sweep them.
 *
 * Duplicate semantics: multiple `(attachment_id, role)` tuples on the same
 * parent are permitted (the schema doesn't forbid them, and different views
 * of the same file under different roles is a legitimate use case). The
 * staging layer's request_id-based idempotency handles retried calls.
 *
 * Schema-vs-API role divergence (Story 13.5 review P4): the published
 * `argsSchema` declares `role` as the full `AttachmentRole` enum (all 8
 * values) for compatibility with MCP clients that generate input forms
 * from the schema. The operation, however, ENFORCES a stricter per-target-
 * type allowlist (see `ROLES_BY_TARGET_TYPE`). External readers parsing
 * the schema may offer all 8 roles in a UI; the operation will reject the
 * disallowed combinations with a 400 Problem Details. The SPEC.md
 * subsection documents the runtime policy.
 */

import {
  findStagedAttachmentInBatch,
  getEntityRow,
  readEntity,
  type AttachmentRole,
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

/**
 * Story 13.5 / 35.5: artifacts are `AR-`, or `A-` when created before Story
 * 35.5 (those ids stay valid; `create_artifact` minted `A-` until then).
 */
const TARGET_ENTITY_PATTERN = /^(P|S|AR|A|E|PL)-[0-9A-HJKMNP-TV-Z]{26}$/;
const ATTACHMENT_ID_PATTERN = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;
const CAPTION_MAX_LENGTH = 500;
/** ASCII control chars (\x00-\x1f) + Unicode format/control category code points. */
const UNSAFE_CAPTION_CHARS_PATTERN = /[\p{C}]/u;

type TargetEntityType = 'person' | 'source' | 'artifact' | 'event' | 'place';

const PREFIX_TO_TYPE: Record<string, TargetEntityType> = {
  P: 'person',
  S: 'source',
  AR: 'artifact',
  A: 'artifact',
  E: 'event',
  PL: 'place',
};

/**
 * Per-target-type allowlist of `role` values. Schema permits any role on any
 * parent; this table is the API-layer policy. Story 13.5 AC #4.
 *
 * Future extensions (new SmartGroup target, new roles) update this table.
 */
export const ROLES_BY_TARGET_TYPE: Record<TargetEntityType, ReadonlySet<AttachmentRole>> = {
  person: new Set<AttachmentRole>(['portrait', 'primary_scan', 'supporting_scan', 'other']),
  source: new Set<AttachmentRole>([
    'primary_scan',
    'supporting_scan',
    'transcript',
    'audio_clip',
    'video_clip',
    'gedcom_export',
    'other',
  ]),
  artifact: new Set<AttachmentRole>(['primary_scan', 'supporting_scan', 'other']),
  event: new Set<AttachmentRole>(['primary_scan', 'supporting_scan', 'other']),
  place: new Set<AttachmentRole>(['primary_scan', 'supporting_scan', 'other']),
};

const ALL_ROLES: readonly AttachmentRole[] = [
  'primary_scan',
  'supporting_scan',
  'transcript',
  'audio_clip',
  'video_clip',
  'gedcom_export',
  'portrait',
  'other',
];

export interface AttachToEntityArgs {
  target_entity: string;
  attachment_id: string;
  role?: AttachmentRole;
  caption?: string;
}

export interface AttachToEntityPayload {
  target_entity: string;
  attachment_id: string;
  role?: AttachmentRole;
  caption?: string;
  created_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  created_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    target_entity: { type: 'string', pattern: TARGET_ENTITY_PATTERN.source },
    attachment_id: { type: 'string', pattern: ATTACHMENT_ID_PATTERN.source },
    role: { type: 'string', enum: ALL_ROLES },
    caption: { type: 'string', maxLength: CAPTION_MAX_LENGTH },
  },
  required: ['target_entity', 'attachment_id'],
  additionalProperties: false,
};

function targetTypeFromId(id: string): TargetEntityType | null {
  // The whole prefix before the dash (`AR`, `A`, `PL`, `P`, …).
  const dash = id.indexOf('-');
  return dash > 0 ? (PREFIX_TO_TYPE[id.slice(0, dash)] ?? null) : null;
}

export const attachToEntityOperation: OperationDefinition<
  AttachToEntityArgs,
  AttachToEntityPayload
> = {
  name: 'attach_to_entity',
  description:
    'Story 13.5 — Bind an existing Attachment entity (created via `POST /api/upload_attachment` + `create_attachment`) to a parent entity (Person / Source / Artifact / Event / Place) by stable ID. Appends to the parent\'s `attachments[]` frontmatter array.',
  argsSchema,

  parseArgs(input, requestId): AttachToEntityArgs | ProblemDetails {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return validationProblem(requestId, 'attach_to_entity: args must be an object');
    }
    const v = input as Record<string, unknown>;

    // Story 13.5 AC #2: reject v0.1 args with helpful redirects.
    if (v.target_id !== undefined) {
      return validationProblem(
        requestId,
        "attach_to_entity: 'target_id' is the v0.1 arg name. Use 'target_entity' (Story 13.5).",
      );
    }
    if (v.attachment_kind !== undefined) {
      return validationProblem(
        requestId,
        "attach_to_entity: 'attachment_kind' is the v0.1 free-string label. Use 'role' (one of the AttachmentRole enum) instead (Story 13.5).",
      );
    }
    if (v.attachment !== undefined) {
      return validationProblem(
        requestId,
        "attach_to_entity: the v0.1 inline-binary 'attachment' arg is removed. Use the two-step pattern: POST /api/upload_attachment to write the binary, then call create_attachment to register the Attachment entity, then attach_to_entity with the resulting attachment_id.",
      );
    }

    // Required: target_entity
    if (typeof v.target_entity !== 'string' || !TARGET_ENTITY_PATTERN.test(v.target_entity)) {
      return validationProblem(
        requestId,
        "attach_to_entity: target_entity must match a known entity ID pattern (P-, S-, AR- or the older A- for artifacts, E-, PL- followed by a 26-char ULID).",
      );
    }
    const targetType = targetTypeFromId(v.target_entity);
    if (targetType === null) {
      return validationProblem(
        requestId,
        `attach_to_entity: target_entity '${v.target_entity}' has an unknown prefix`,
      );
    }

    // Required: attachment_id
    if (typeof v.attachment_id !== 'string' || !ATTACHMENT_ID_PATTERN.test(v.attachment_id)) {
      return validationProblem(
        requestId,
        'attach_to_entity: attachment_id must match AT-<ULID>. Story 13.4 create_attachment registers Attachment entities.',
      );
    }

    const out: AttachToEntityArgs = {
      target_entity: v.target_entity,
      attachment_id: v.attachment_id,
    };

    // Optional: role
    if (v.role !== undefined) {
      if (typeof v.role !== 'string' || !ALL_ROLES.includes(v.role as AttachmentRole)) {
        return validationProblem(
          requestId,
          `attach_to_entity: role must be one of ${ALL_ROLES.join(', ')}`,
        );
      }
      const role = v.role as AttachmentRole;
      const allowed = ROLES_BY_TARGET_TYPE[targetType];
      if (!allowed.has(role)) {
        return validationProblem(
          requestId,
          `attach_to_entity: role '${role}' is not valid for target type '${targetType}'. Allowed roles for ${targetType}: ${[...allowed].join(', ')}`,
        );
      }
      out.role = role;
    }

    // Optional: caption
    if (v.caption !== undefined) {
      if (typeof v.caption !== 'string') {
        return validationProblem(requestId, 'attach_to_entity: caption must be a string');
      }
      if (v.caption.length === 0) {
        return validationProblem(
          requestId,
          'attach_to_entity: caption must be a non-empty string when provided',
        );
      }
      // Story 13.5 review P5: whitespace-only captions are visually empty and
      // defeat the non-empty-string intent. Reject explicitly.
      if (v.caption.trim().length === 0) {
        return validationProblem(
          requestId,
          'attach_to_entity: caption must contain non-whitespace characters',
        );
      }
      if (v.caption.length > CAPTION_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `attach_to_entity: caption must be ≤${CAPTION_MAX_LENGTH} chars`,
        );
      }
      if (UNSAFE_CAPTION_CHARS_PATTERN.test(v.caption)) {
        return validationProblem(
          requestId,
          'attach_to_entity: caption must not contain NUL, ASCII controls, or Unicode format/control code points',
        );
      }
      // Story 13.5 review P6: normalize to Unicode NFC before storage so
      // equality/dedup/search are consistent across NFD and NFC inputs.
      out.caption = v.caption.normalize('NFC');
    }

    return out;
  },

  async validateAsync(args, ectx): Promise<ProblemDetails | null> {
    // Story 13.5 AC #5: assert the Attachment entity exists in the canonical-store index.
    // Story 13.6 extends this: when the Attachment isn't in the canonical
    // store yet, fall back to checking whether a sibling `create_attachment`
    // staged write in the SAME `_batch_id` proposes that AT-ULID. This
    // permits the chained `upload → create_attachment → attach_to_entity`
    // flow to validateAsync before the Attachment has been applied.
    const row = getEntityRow(ectx.ctx.index, args.attachment_id);
    if (!row) {
      // Story 13.6 AC #3 — same-batch staged Attachment detection.
      // Story 13.6 review P13 — pass the logger so corrupt-payload skips
      // surface in operator diagnostics.
      const stagedSibling = await findStagedAttachmentInBatch(
        ectx.ctx.dataRepoRoot,
        ectx.ctx.index,
        ectx.batchId,
        args.attachment_id,
        ectx.ctx.logger,
      );
      if (stagedSibling) return null;
      return problem({
        type: ERROR_TYPES.not_found,
        title: 'Attachment not found',
        status: 404,
        detail: `attach_to_entity: attachment_id '${args.attachment_id}' is not registered in the canonical store. Verify upload_attachment + create_attachment succeeded with the same _batch_id, OR call create_attachment first to register the Attachment in the canonical store.`,
        requestId: ectx.requestId,
      });
    }
    // Story 13.5 review P3: defense-in-depth — the row's `type` must be
    // 'attachment'. An ID collision is impossible today given ULID + prefix
    // disjointness, but a corrupted index could surface a non-attachment row.
    if (row.type !== 'attachment') {
      return problem({
        type: ERROR_TYPES.validation,
        title: 'Not an Attachment',
        status: 400,
        detail: `attach_to_entity: '${args.attachment_id}' resolves to a '${row.type}' entity, not an attachment. Index may be corrupted; consider running rebuild_index.`,
        requestId: ectx.requestId,
      });
    }
    return null;
  },

  buildPayload(args, ectx: OperationExecutionCtx): AttachToEntityPayload {
    return {
      target_entity: args.target_entity,
      attachment_id: args.attachment_id,
      ...(args.role !== undefined ? { role: args.role } : {}),
      ...(args.caption !== undefined ? { caption: args.caption } : {}),
      created_by: ectx.provenance,
      created_at: ectx.ctx.now(),
    };
  },

  targetEntity(args): string | null {
    return args.target_entity;
  },

  async apply(
    tx: TransactionContext,
    payload: AttachToEntityPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const targetType = targetTypeFromId(payload.target_entity);
    if (!targetType) {
      throw new Error(
        `attach_to_entity.apply: unknown target prefix in '${payload.target_entity}'`,
      );
    }

    // Story 13.5 review P1: re-verify Attachment existence at apply time.
    // Closes the propose→approve TOCTOU window. validateAsync passes when the
    // proposal is made; the staged write may sit in the queue for hours/days
    // and the Attachment can be deleted out-of-band before approval. Without
    // this re-check, the canonical entity would commit a dangling ref.
    const atRow = getEntityRow(ctx.index, payload.attachment_id);
    if (!atRow) {
      throw new Error(
        `attach_to_entity.apply: attachment_id '${payload.attachment_id}' no longer exists in the canonical store (was deleted between propose and approve)`,
      );
    }
    if (atRow.type !== 'attachment') {
      throw new Error(
        `attach_to_entity.apply: '${payload.attachment_id}' resolves to a '${atRow.type}' entity, not an attachment`,
      );
    }

    const entity = await readEntity(ctx.dataRepoRoot, targetType, payload.target_entity);

    // Story 13.5 review P7: assert the parent's stored `type` matches the type
    // derived from the ID prefix. A mismatch indicates canonical-store
    // corruption (file moved, wrong rebuild, etc.); refuse to mutate.
    const storedType = (entity.frontmatter as unknown as Record<string, unknown>)['type'];
    if (storedType !== targetType) {
      throw new Error(
        `attach_to_entity.apply: target '${payload.target_entity}' frontmatter type='${String(storedType)}' does not match expected '${targetType}'; refusing to mutate`,
      );
    }

    // Story 13.5 AC #8: mutate the frontmatter `attachments[]` array.
    // (v0.1 appended `[[<type>:<id>]]` to body; that path is now removed.)
    // Story 13.5 review P2: throw on a non-array existing `attachments` value
    // — silently overwriting (the previous `Array.isArray(existing) ? ... : []`
    // form) would erase corrupt data instead of surfacing it.
    const fm = entity.frontmatter as unknown as Record<string, unknown>;
    const existing = fm['attachments'];
    if (existing !== undefined && !Array.isArray(existing)) {
      throw new Error(
        `attach_to_entity.apply: target '${payload.target_entity}' has a non-array 'attachments' field (got ${typeof existing}); refusing to overwrite. Manual repair required.`,
      );
    }
    const attachments: Array<{ attachment_id: string; role?: string; caption?: string }> =
      Array.isArray(existing)
        ? [...(existing as Array<{ attachment_id: string; role?: string; caption?: string }>)]
        : [];
    // Story 26.4b review (owner decision): one profile photo. Attaching a
    // person's portrait demotes any other portrait entry and clears the legacy
    // filename portrait (the old file stays in git until the 26.7 migration).
    const newPortrait = targetType === 'person' && payload.role === 'portrait';
    const kept = newPortrait ? attachments.map((a) => (a.role === 'portrait' ? { ...a, role: 'other' } : a)) : attachments;
    kept.push({
      attachment_id: payload.attachment_id,
      ...(payload.role !== undefined ? { role: payload.role } : {}),
      ...(payload.caption !== undefined ? { caption: payload.caption } : {}),
    });

    const nextFm: Record<string, unknown> = {
      ...entity.frontmatter,
      attachments: kept,
      updated: ctx.now(),
      updated_by: actingHumanProvenance(),
    };
    if (newPortrait) delete nextFm['portrait_attachment_id'];
    tx.writeEntity(targetType, {
      frontmatter: nextFm as unknown as typeof entity.frontmatter,
      body: entity.body,
    });
  },
};
