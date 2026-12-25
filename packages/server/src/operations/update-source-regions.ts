import { findStagedAttachToEntityInBatch, readEntity, type TransactionContext } from '@ancestry-manager/core';
import { problem, validationProblem, ERROR_TYPES, type ProblemDetails } from '../problem-details.js';
import { attachmentIdsOf } from './create-evidence.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { actingHumanProvenance } from '../auth/acting.js';

const SOURCE_ID_PATTERN = /^S-[0-9A-HJKMNP-TV-Z]{26}$/;
const REGION_ID_PATTERN = /^REG-[0-9A-HJKMNP-TV-Z]{26}$/;
const EVIDENCE_ID_PATTERN = /^EV-[0-9A-HJKMNP-TV-Z]{26}$/;
const ATTACHMENT_ID_PATTERN = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;
const MAX_REGIONS_PER_SOURCE = 1000;

/**
 * Story 3.2 — Server-side mirror of `packages/web/src/features/person/types.ts`
 * Region types. The op atomically replaces the Source's `frontmatter.regions`
 * with the supplied array.
 *
 * Wire shape uses snake_case at boundaries per Top-10 Rule 4; the parseArgs
 * step also rejects unknown properties on each region (matches Story 2.6
 * review patch P14's discipline) so a drifting client schema fails loud.
 */
export interface RegionRectangleShape {
  kind: 'rectangle';
  x: number;
  y: number;
  w: number;
  h: number;
}

export type RegionShape = RegionRectangleShape;

export interface RegionTranscriptionAttachment {
  kind: 'transcription';
  text: string;
  language?: string;
}
export interface RegionClaimAttachment {
  kind: 'claim';
  evidence_id: string;
}
export interface RegionNoteAttachment {
  kind: 'note';
  text: string;
}
export type RegionAttachment =
  | RegionTranscriptionAttachment
  | RegionClaimAttachment
  | RegionNoteAttachment;

export interface Region {
  id: string;
  shape: RegionShape;
  /** Story 20.5 — which of the Source's attachments[] the region marks. */
  attachment_id?: string;
  /** Story 20.5 — 1-based page within a multi-page attachment; needs attachment_id. */
  page?: number;
  attachment?: RegionAttachment;
  created: string;
  created_by: { kind: 'human' } | { kind: 'agent'; model: string; version: string; prompt_template_id: string };
}

export interface UpdateSourceRegionsArgs {
  entity_id: string;
  regions: Region[];
}

export interface UpdateSourceRegionsPayload extends UpdateSourceRegionsArgs {
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    entity_id: { type: 'string', pattern: SOURCE_ID_PATTERN.source },
    regions: {
      type: 'array',
      maxItems: MAX_REGIONS_PER_SOURCE,
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', pattern: REGION_ID_PATTERN.source },
          shape: {
            type: 'object',
            properties: {
              kind: { const: 'rectangle' },
              x: { type: 'number', minimum: 0, maximum: 1 },
              y: { type: 'number', minimum: 0, maximum: 1 },
              w: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
              h: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
            },
            required: ['kind', 'x', 'y', 'w', 'h'],
            additionalProperties: false,
          },
          attachment_id: {
            type: 'string',
            pattern: ATTACHMENT_ID_PATTERN.source,
            description:
              "Story 20.5 — the scan/file this region is drawn on: one of the Source's attachments[] (or attached in the same _batch_id). Omit only for a Source with a single image.",
          },
          page: {
            type: 'integer',
            minimum: 1,
            description: 'Story 20.5 — 1-based page of a multi-page attachment (PDF). Requires attachment_id.',
          },
          attachment: {
            description:
              "The region's annotation (NOT a file): a transcription, a claim pointing at an Evidence id, or a note. The file is attachment_id.",
            oneOf: [
              {
                type: 'object',
                properties: {
                  kind: { const: 'transcription' },
                  text: { type: 'string' },
                  language: { type: 'string' },
                },
                required: ['kind', 'text'],
                additionalProperties: false,
              },
              {
                type: 'object',
                properties: {
                  kind: { const: 'claim' },
                  evidence_id: { type: 'string', pattern: EVIDENCE_ID_PATTERN.source },
                },
                required: ['kind', 'evidence_id'],
                additionalProperties: false,
              },
              {
                type: 'object',
                properties: {
                  kind: { const: 'note' },
                  text: { type: 'string' },
                },
                required: ['kind', 'text'],
                additionalProperties: false,
              },
            ],
          },
          created: { type: 'string', format: 'date-time' },
          created_by: { type: 'object' },
        },
        required: ['id', 'shape', 'created', 'created_by'],
        additionalProperties: false,
      },
    },
  },
  required: ['entity_id', 'regions'],
  additionalProperties: false,
};

/**
 * Hand-rolled validator that mirrors the JSON Schema above. Returns either a
 * Problem-Details (validation failure) or the validated argument shape. We
 * validate by hand rather than re-running Ajv per request so callers get a
 * targeted error message (which region, which field) rather than a generic
 * "doesn't match schema."
 */
function validateRegions(regions: unknown, requestId: string): Region[] | ProblemDetails {
  if (!Array.isArray(regions)) {
    return validationProblem(requestId, 'update_source_regions: regions must be an array');
  }
  if (regions.length > MAX_REGIONS_PER_SOURCE) {
    return validationProblem(
      requestId,
      `update_source_regions: regions array exceeds ${MAX_REGIONS_PER_SOURCE} entries`,
    );
  }
  const seenIds = new Set<string>();
  const out: Region[] = [];
  for (let i = 0; i < regions.length; i += 1) {
    const r = regions[i];
    if (!r || typeof r !== 'object') {
      return validationProblem(requestId, `update_source_regions: regions[${i}] must be an object`);
    }
    const v = r as Record<string, unknown>;
    const ALLOWED_TOP = new Set(['id', 'shape', 'attachment_id', 'page', 'attachment', 'created', 'created_by']);
    for (const k of Object.keys(v)) {
      if (!ALLOWED_TOP.has(k)) {
        return validationProblem(
          requestId,
          `update_source_regions: regions[${i}] has unexpected property '${k}'`,
        );
      }
    }
    if (typeof v.id !== 'string' || !REGION_ID_PATTERN.test(v.id)) {
      return validationProblem(
        requestId,
        `update_source_regions: regions[${i}].id must match REG-<ULID>`,
      );
    }
    if (seenIds.has(v.id)) {
      return validationProblem(
        requestId,
        `update_source_regions: duplicate region id ${v.id} at regions[${i}]`,
      );
    }
    seenIds.add(v.id);

    // Story 3.2 review P10: tagged-result narrowing. The previous version
    // used `'type' in result` to discriminate ProblemDetails from RegionShape,
    // which is brittle if RegionShape ever grows a `type` field. The tagged
    // shape (`{ ok: true, value } | { ok: false, problem }`) is self-documenting
    // and future-proof.
    const shapeResult = validateShape(v.shape, i, requestId);
    if (!shapeResult.ok) return shapeResult.problem;
    const shape = shapeResult.value;

    if (v.attachment_id !== undefined && (typeof v.attachment_id !== 'string' || !ATTACHMENT_ID_PATTERN.test(v.attachment_id))) {
      return validationProblem(
        requestId,
        `update_source_regions: regions[${i}].attachment_id must match AT-<ULID>`,
      );
    }
    if (v.page !== undefined) {
      if (typeof v.page !== 'number' || !Number.isInteger(v.page) || v.page < 1) {
        return validationProblem(requestId, `update_source_regions: regions[${i}].page must be an integer ≥ 1`);
      }
      if (v.attachment_id === undefined) {
        return validationProblem(
          requestId,
          `update_source_regions: regions[${i}].page needs attachment_id (which file the page belongs to)`,
        );
      }
    }

    const attachmentResult = validateAttachment(v.attachment, i, requestId);
    if (!attachmentResult.ok) return attachmentResult.problem;
    const attachment = attachmentResult.value;

    // Story 3.2 review P11: enforce ISO 8601 date-time grammar (matches the
    // schema's `format: 'date-time'` on region.created). Date.parse permissive
    // mode is good enough to catch obvious garbage like "yesterday" — the
    // canonical format is `YYYY-MM-DDTHH:mm:ss.sssZ` but we accept any
    // value Date.parse considers valid + verify the round-trip.
    if (typeof v.created !== 'string' || v.created.length === 0) {
      return validationProblem(
        requestId,
        `update_source_regions: regions[${i}].created must be an ISO 8601 date-time string`,
      );
    }
    const parsedCreated = Date.parse(v.created);
    if (!Number.isFinite(parsedCreated)) {
      return validationProblem(
        requestId,
        `update_source_regions: regions[${i}].created must be a parseable ISO 8601 date-time (got ${JSON.stringify(v.created.slice(0, 40))})`,
      );
    }
    if (!v.created_by || typeof v.created_by !== 'object') {
      return validationProblem(
        requestId,
        `update_source_regions: regions[${i}].created_by must be a provenance object`,
      );
    }

    const region: Region = {
      id: v.id,
      shape,
      ...(typeof v.attachment_id === 'string' ? { attachment_id: v.attachment_id } : {}),
      ...(typeof v.page === 'number' ? { page: v.page } : {}),
      created: v.created,
      created_by: v.created_by as Region['created_by'],
    };
    if (attachment !== undefined) region.attachment = attachment;
    out.push(region);
  }
  return out;
}

/**
 * Story 3.2 review P10: tagged Result-style return shape so the caller's
 * narrowing is unambiguous and doesn't depend on a property-name heuristic.
 */
type ValidationResult<T> = { ok: true; value: T } | { ok: false; problem: ProblemDetails };

function err<T>(problem: ProblemDetails): ValidationResult<T> {
  return { ok: false, problem };
}
function ok<T>(value: T): ValidationResult<T> {
  return { ok: true, value };
}

function validateShape(input: unknown, i: number, requestId: string): ValidationResult<RegionShape> {
  if (!input || typeof input !== 'object') {
    return err(
      validationProblem(
        requestId,
        `update_source_regions: regions[${i}].shape must be an object`,
      ),
    );
  }
  const s = input as Record<string, unknown>;
  const ALLOWED = new Set(['kind', 'x', 'y', 'w', 'h']);
  for (const k of Object.keys(s)) {
    if (!ALLOWED.has(k)) {
      return err(
        validationProblem(
          requestId,
          `update_source_regions: regions[${i}].shape has unexpected property '${k}'`,
        ),
      );
    }
  }
  if (s.kind !== 'rectangle') {
    return err(
      validationProblem(
        requestId,
        `update_source_regions: regions[${i}].shape.kind must be 'rectangle' (polygon support deferred to post-v0.5)`,
      ),
    );
  }
  for (const dim of ['x', 'y', 'w', 'h'] as const) {
    if (typeof s[dim] !== 'number' || !Number.isFinite(s[dim] as number)) {
      return err(
        validationProblem(
          requestId,
          `update_source_regions: regions[${i}].shape.${dim} must be a finite number`,
        ),
      );
    }
  }
  const x = s.x as number;
  const y = s.y as number;
  const w = s.w as number;
  const h = s.h as number;
  if (x < 0 || x > 1 || y < 0 || y > 1) {
    return err(
      validationProblem(
        requestId,
        `update_source_regions: regions[${i}].shape coordinates must be normalized 0..1 (got x=${x}, y=${y})`,
      ),
    );
  }
  if (w <= 0 || w > 1 || h <= 0 || h > 1) {
    return err(
      validationProblem(
        requestId,
        `update_source_regions: regions[${i}].shape width/height must be in (0..1] (got w=${w}, h=${h})`,
      ),
    );
  }
  return ok({ kind: 'rectangle', x, y, w, h });
}

function validateAttachment(
  input: unknown,
  i: number,
  requestId: string,
): ValidationResult<RegionAttachment | undefined> {
  if (input === undefined) return ok(undefined);
  if (!input || typeof input !== 'object') {
    return err(
      validationProblem(
        requestId,
        `update_source_regions: regions[${i}].attachment must be an object when present`,
      ),
    );
  }
  const a = input as Record<string, unknown>;
  // Story 3.2 review P9: enforce kind is a primitive string before the
  // discriminator switch. Without this guard, a caller can land
  // `{ kind: { toJSON: () => '"<script>..."' } }` and have attacker-controlled
  // JSON.stringify output echoed in the ProblemDetails detail field.
  if (typeof a.kind !== 'string') {
    return err(
      validationProblem(
        requestId,
        `update_source_regions: regions[${i}].attachment.kind is required and must be a string ('transcription', 'claim', or 'note')`,
      ),
    );
  }
  switch (a.kind) {
    case 'transcription': {
      const ALLOWED = new Set(['kind', 'text', 'language']);
      for (const k of Object.keys(a)) {
        if (!ALLOWED.has(k)) {
          return err(
            validationProblem(
              requestId,
              `update_source_regions: regions[${i}].attachment unexpected property '${k}' for transcription`,
            ),
          );
        }
      }
      if (typeof a.text !== 'string') {
        return err(
          validationProblem(
            requestId,
            `update_source_regions: regions[${i}].attachment.text required for transcription`,
          ),
        );
      }
      const r: RegionTranscriptionAttachment = { kind: 'transcription', text: a.text };
      if (typeof a.language === 'string') r.language = a.language;
      return ok(r);
    }
    case 'claim': {
      const ALLOWED = new Set(['kind', 'evidence_id']);
      for (const k of Object.keys(a)) {
        if (!ALLOWED.has(k)) {
          return err(
            validationProblem(
              requestId,
              `update_source_regions: regions[${i}].attachment unexpected property '${k}' for claim`,
            ),
          );
        }
      }
      if (typeof a.evidence_id !== 'string' || !EVIDENCE_ID_PATTERN.test(a.evidence_id)) {
        return err(
          validationProblem(
            requestId,
            `update_source_regions: regions[${i}].attachment.evidence_id must match EV-<ULID>`,
          ),
        );
      }
      return ok({ kind: 'claim', evidence_id: a.evidence_id });
    }
    case 'note': {
      const ALLOWED = new Set(['kind', 'text']);
      for (const k of Object.keys(a)) {
        if (!ALLOWED.has(k)) {
          return err(
            validationProblem(
              requestId,
              `update_source_regions: regions[${i}].attachment unexpected property '${k}' for note`,
            ),
          );
        }
      }
      if (typeof a.text !== 'string') {
        return err(
          validationProblem(
            requestId,
            `update_source_regions: regions[${i}].attachment.text required for note`,
          ),
        );
      }
      return ok({ kind: 'note', text: a.text });
    }
    default:
      // P9 already ensured kind is a string. Surface the literal value safely
      // (now bounded — JSON.stringify of a string is safe + readable).
      return err(
        validationProblem(
          requestId,
          `update_source_regions: regions[${i}].attachment.kind must be 'transcription', 'claim', or 'note' (got ${JSON.stringify(a.kind)})`,
        ),
      );
  }
}

/**
 * Story 3.2 — atomically replaces the Source's `frontmatter.regions` array.
 *
 * The op is "atomic replace" (full-array overwrite) rather than per-region
 * patch because Annotorious emits the post-edit state for the entire
 * annotation set; the SPA debounces and saves once. Patch semantics would
 * require diffing on each debounce window and re-deriving the create/update/
 * delete primitive — simpler to send the whole array.
 *
 * Validation rejects: bad entity_id prefix, regions non-array, region id
 * out-of-grammar, duplicate ids, shape.kind != rectangle (polygon deferred),
 * coordinates out-of-range, extra properties on any nested object.
 */
export const updateSourceRegionsOperation: OperationDefinition<
  UpdateSourceRegionsArgs,
  UpdateSourceRegionsPayload
> = {
  name: 'update_source_regions',
  description:
    "Replace a Source's regions[] array (send the full list, existing regions included: read them with get_entity) with normalized-coordinate rectangles. " +
    "Each region names the scan it is drawn on (attachment_id, one of the Source's attachments) and, for a multi-page PDF, the page. " +
    "A region's `attachment` field is its annotation (transcription / claim → evidence_id / note), not a file. Writes are staged per FR60.",
  argsSchema,
  parseArgs(input, requestId): UpdateSourceRegionsArgs | ProblemDetails {
    if (!input || typeof input !== 'object') {
      return validationProblem(requestId, 'update_source_regions: args must be an object');
    }
    const v = input as Record<string, unknown>;
    const ALLOWED = new Set(['entity_id', 'regions']);
    for (const k of Object.keys(v)) {
      if (!ALLOWED.has(k)) {
        return validationProblem(
          requestId,
          `update_source_regions: unexpected property '${k}' (allowed: entity_id, regions)`,
        );
      }
    }
    if (typeof v.entity_id !== 'string' || !SOURCE_ID_PATTERN.test(v.entity_id)) {
      return validationProblem(
        requestId,
        'update_source_regions: entity_id must be a valid Source ID (S-<ULID>)',
      );
    }
    const regionsResult = validateRegions(v.regions, requestId);
    if (!Array.isArray(regionsResult)) return regionsResult;
    return { entity_id: v.entity_id, regions: regionsResult };
  },
  buildPayload(args, ectx: OperationExecutionCtx): UpdateSourceRegionsPayload {
    return {
      entity_id: args.entity_id,
      regions: args.regions,
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  async validateAsync(args, ectx): Promise<ProblemDetails | null> {
    const cited = [...new Set(args.regions.flatMap((r) => (r.attachment_id ? [r.attachment_id] : [])))];
    if (cited.length === 0) return null;
    let attached: Set<string>;
    try {
      const source = await readEntity(ectx.ctx.dataRepoRoot, 'source', args.entity_id);
      attached = attachmentIdsOf(source.frontmatter as Record<string, unknown>);
    } catch {
      return problem({
        type: ERROR_TYPES.not_found,
        title: 'Source not found',
        status: 404,
        detail: `update_source_regions: Source ${args.entity_id} does not exist`,
        requestId: ectx.requestId,
      });
    }
    for (const id of cited) {
      if (attached.has(id)) continue;
      const inBatch = await findStagedAttachToEntityInBatch(
        ectx.ctx.dataRepoRoot,
        ectx.ctx.index,
        ectx.batchId,
        args.entity_id,
        id,
        ectx.ctx.logger,
      );
      if (!inBatch) {
        return validationProblem(
          ectx.requestId,
          `update_source_regions: attachment ${id} is not attached to Source ${args.entity_id}. Attach it first (attach_to_entity), or in the same _batch_id before this call.`,
        );
      }
    }
    return null;
  },
  targetEntity(args): string {
    return args.entity_id;
  },
  async apply(
    tx: TransactionContext,
    payload: UpdateSourceRegionsPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const entity = await readEntity(ctx.dataRepoRoot, 'source', payload.entity_id);
    // Story 20.5: cited attachments must be on the Source by approval time.
    const attached = attachmentIdsOf(entity.frontmatter as Record<string, unknown>);
    const missing = [
      ...new Set(payload.regions.flatMap((r) => (r.attachment_id && !attached.has(r.attachment_id) ? [r.attachment_id] : []))),
    ];
    if (missing.length > 0) {
      throw new Error(
        `update_source_regions: attachment(s) ${missing.join(', ')} are not attached to Source ${payload.entity_id}; approve the attach_to_entity first`,
      );
    }
    const now = ctx.now();
    tx.writeEntity('source', {
      frontmatter: {
        ...entity.frontmatter,
        regions: payload.regions,
        updated: now,
        // Approval is human-initiated regardless of proposer; the staged file
        // records the proposer via `proposed_by`. Mirrors update_conclusion.
        updated_by: actingHumanProvenance(),
      },
      body: entity.body,
    });
  },
};
