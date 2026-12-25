import { readEntity, type TransactionContext } from '@ancestry-manager/core';
import { isProblemDetails, validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { validateTagsArray } from './create-source.js';
import { actingHumanProvenance } from '../auth/acting.js';

const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const DISPLAY_NAME_MAX = 200;
const ANCESTRY_RECORD_ID_MAX = 200;
const CONTROL_CHARS_PATTERN = /[\x00-\x1f]/;

const SEX_VALUES = ['male', 'female', 'unknown', 'other'] as const;
type SexValue = (typeof SEX_VALUES)[number];

const VISIBILITY_VALUES = ['private', 'family_only', 'public'] as const;
type Visibility = (typeof VISIBILITY_VALUES)[number];

/**
 * Story 12.4 Task 5 — fields the Person edit page (Story 12.5) is allowed
 * to patch through this operation. Mirrors `update-source-metadata.ts`:
 * whitelisted at parseArgs so callers cannot sneak `id`, `conclusions`,
 * `relations`, `portrait_attachment_id` (use `attach_portrait_to_person`),
 * or any other system-owned field through `frontmatter`.
 */
const EDITABLE_FIELDS = [
  'display_name',
  'sex',
  'ancestry_record_id',
  'visibility',
  'tags',
  'living',
] as const;
type EditableField = (typeof EDITABLE_FIELDS)[number];
const EDITABLE_FIELD_SET: ReadonlySet<string> = new Set<string>(EDITABLE_FIELDS);

type Partial2<K extends string, V> = { [P in K]?: V };
export type PersonMetadataPatch = Partial2<EditableField, unknown>;

export interface UpdatePersonMetadataArgs {
  entity_id: string;
  frontmatter: PersonMetadataPatch;
}

export interface UpdatePersonMetadataPayload {
  entity_id: string;
  frontmatter: PersonMetadataPatch;
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    entity_id: { type: 'string', pattern: PERSON_ID_PATTERN.source },
    frontmatter: {
      type: 'object',
      // Review patch (MED): advertise the whitelist to MCP tool discovery
      // instead of `additionalProperties: true`. The parseArgs runtime
      // re-validates regardless, but this makes the contract self-documenting
      // and prevents AI peers from being told arbitrary fields are allowed.
      properties: {
        display_name: { type: 'string', minLength: 1, maxLength: DISPLAY_NAME_MAX },
        sex: { type: 'string', enum: [...SEX_VALUES] },
        ancestry_record_id: { type: 'string', minLength: 1, maxLength: ANCESTRY_RECORD_ID_MAX },
        visibility: { type: 'string', enum: [...VISIBILITY_VALUES] },
        tags: {
          type: 'array',
          items: { type: 'string', minLength: 1, maxLength: 200 },
          maxItems: 200,
        },
        living: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  required: ['entity_id', 'frontmatter'],
  additionalProperties: false,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validatePatch(
  patch: unknown,
  requestId: string,
): PersonMetadataPatch | ProblemDetails {
  if (!isPlainObject(patch)) {
    return validationProblem(
      requestId,
      'update_person_metadata: frontmatter must be an object',
    );
  }
  for (const k of Object.keys(patch)) {
    if (!EDITABLE_FIELD_SET.has(k)) {
      return validationProblem(
        requestId,
        `update_person_metadata: field '${k}' is not editable through this op (allowed: ${EDITABLE_FIELDS.join(', ')})`,
      );
    }
  }
  const out: PersonMetadataPatch = {};
  if ('display_name' in patch) {
    const v = patch.display_name;
    if (typeof v !== 'string' || v.length > DISPLAY_NAME_MAX) {
      return validationProblem(
        requestId,
        `update_person_metadata: display_name must be a string ≤${DISPLAY_NAME_MAX} chars`,
      );
    }
    if (v.trim().length === 0) {
      return validationProblem(
        requestId,
        'update_person_metadata: display_name must contain non-whitespace characters',
      );
    }
    if (CONTROL_CHARS_PATTERN.test(v)) {
      return validationProblem(
        requestId,
        'update_person_metadata: display_name must not contain NUL or control characters',
      );
    }
    out.display_name = v;
  }
  if ('sex' in patch) {
    const v = patch.sex;
    if (typeof v !== 'string' || !(SEX_VALUES as readonly string[]).includes(v)) {
      return validationProblem(
        requestId,
        `update_person_metadata: sex must be one of ${SEX_VALUES.join(', ')}`,
      );
    }
    out.sex = v as SexValue;
  }
  if ('ancestry_record_id' in patch) {
    const v = patch.ancestry_record_id;
    if (typeof v !== 'string' || v.length === 0 || v.length > ANCESTRY_RECORD_ID_MAX) {
      return validationProblem(
        requestId,
        `update_person_metadata: ancestry_record_id must be a non-empty string ≤${ANCESTRY_RECORD_ID_MAX} chars`,
      );
    }
    if (CONTROL_CHARS_PATTERN.test(v)) {
      return validationProblem(
        requestId,
        'update_person_metadata: ancestry_record_id must not contain NUL or control characters',
      );
    }
    out.ancestry_record_id = v;
  }
  if ('visibility' in patch) {
    const v = patch.visibility;
    if (typeof v !== 'string' || !(VISIBILITY_VALUES as readonly string[]).includes(v)) {
      return validationProblem(
        requestId,
        `update_person_metadata: visibility must be one of ${VISIBILITY_VALUES.join(', ')}`,
      );
    }
    out.visibility = v as Visibility;
  }
  if ('tags' in patch) {
    const tagsErr = validateTagsArray(patch.tags);
    if (tagsErr !== null) {
      return validationProblem(requestId, `update_person_metadata: ${tagsErr}`);
    }
    out.tags = patch.tags as string[];
  }
  if ('living' in patch) {
    const v = patch.living;
    if (typeof v !== 'boolean') {
      return validationProblem(requestId, 'update_person_metadata: living must be a boolean');
    }
    out.living = v;
  }
  if (Object.keys(out).length === 0) {
    return validationProblem(
      requestId,
      'update_person_metadata: frontmatter patch is empty (no editable fields supplied)',
    );
  }
  return out;
}

export const updatePersonMetadataOperation: OperationDefinition<
  UpdatePersonMetadataArgs,
  UpdatePersonMetadataPayload
> = {
  name: 'update_person_metadata',
  description:
    "Update a Person's editable metadata fields (display_name, sex, ancestry_record_id, visibility, tags, living). Per FR60 the write is staged. Portrait attachment uses attach_portrait_to_person, not this op.",
  argsSchema,
  parseArgs(input, requestId): UpdatePersonMetadataArgs | ProblemDetails {
    if (!isPlainObject(input)) {
      return validationProblem(requestId, 'update_person_metadata: args must be an object');
    }
    const v = input as Record<string, unknown>;
    const ALLOWED = new Set(['entity_id', 'frontmatter']);
    for (const k of Object.keys(v)) {
      if (!ALLOWED.has(k)) {
        return validationProblem(
          requestId,
          `update_person_metadata: unexpected property '${k}' (allowed: entity_id, frontmatter)`,
        );
      }
    }
    if (typeof v.entity_id !== 'string' || !PERSON_ID_PATTERN.test(v.entity_id)) {
      return validationProblem(
        requestId,
        'update_person_metadata: entity_id must be a Person ID (P-<ULID>)',
      );
    }
    const patch = validatePatch(v.frontmatter, requestId);
    if (isProblemDetails(patch)) return patch;
    return { entity_id: v.entity_id, frontmatter: patch };
  },
  buildPayload(args, ectx: OperationExecutionCtx): UpdatePersonMetadataPayload {
    return {
      entity_id: args.entity_id,
      frontmatter: args.frontmatter,
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  targetEntity(args): string {
    return args.entity_id;
  },
  async apply(
    tx: TransactionContext,
    payload: UpdatePersonMetadataPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const person = await readEntity(ctx.dataRepoRoot, 'person', payload.entity_id);
    // Merge semantics — scalars REPLACE; tags REPLACE wholly (form is
    // authoritative, never concat). Same pattern as update_source_metadata.
    //
    // Review patch (H6): defense-in-depth. Story 6.3's `update_staged_payload`
    // can mutate staged payloads in-place after parseArgs has run; the apply
    // re-plucks only the whitelisted EDITABLE_FIELDS keys to ensure no
    // smuggled `id` / `conclusions` / `relations` / `portrait_attachment_id`
    // can splat onto the canonical person frontmatter on approval. Today
    // update_staged_payload's PATCH_WHITELIST only allows `create_source.tags`,
    // but this guard ensures forward-compatibility.
    const sanitizedPatch: Record<string, unknown> = {};
    const rawPatch = payload.frontmatter as Record<string, unknown>;
    for (const key of EDITABLE_FIELDS) {
      if (key in rawPatch) {
        sanitizedPatch[key] = rawPatch[key];
      }
    }
    tx.writeEntity('person', {
      frontmatter: {
        ...person.frontmatter,
        ...sanitizedPatch,
        updated: ctx.now(),
        updated_by: actingHumanProvenance(),
      },
      body: person.body,
    });
  },
};
