import { readEntity, type TransactionContext } from '@ancestry-manager/core';
import { isProblemDetails, validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';

/**
 * Story 4.1 — `update_artifact_metadata`.
 *
 * Twin of `update_source_metadata` (Story 3.4) and `update_place_metadata`
 * (Story 5.1). Whitelist + parseArgs + apply merge through `withTransaction`.
 * Story 3.4 review patches that apply by analogy:
 *   - P3 / P5 / P7: reject empty patches and whitespace-only display_name.
 *
 * Out of scope for this story: `custody_chain[]` edits (Story 4.2),
 * `acquisition_records[]` edits (Story 4.3), photo attachments (future polish).
 */

const ARTIFACT_ID_PATTERN = /^A-[0-9A-HJKMNP-TV-Z]{26}$/;
const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const DISPLAY_NAME_MAX_LENGTH = 1_000;
const DESCRIPTION_MAX_LENGTH = 10_000;
const ARTIFACT_TYPE_MAX_LENGTH = 200;
const TAGS_MAX_COUNT = 200;
const TAG_MAX_LENGTH = 200;
const CONDITION_NOTES_MAX_LENGTH = 10_000;

const EDITABLE_FIELDS = [
  'display_name',
  'description',
  'current_custodian_id',
  'artifact_type',
  'tags',
  'visibility',
  'condition_notes',
] as const;
type EditableField = (typeof EDITABLE_FIELDS)[number];
const EDITABLE_FIELD_SET: ReadonlySet<string> = new Set<string>(EDITABLE_FIELDS);

const VISIBILITY_VALUES = ['private', 'family_only', 'public'] as const;
type Visibility = (typeof VISIBILITY_VALUES)[number];

type Partial2<K extends string, V> = { [P in K]?: V };
export type ArtifactMetadataPatch = Partial2<EditableField, unknown>;

export interface UpdateArtifactMetadataArgs {
  artifact_id: string;
  frontmatter: ArtifactMetadataPatch;
}

export interface UpdateArtifactMetadataPayload {
  artifact_id: string;
  frontmatter: ArtifactMetadataPatch;
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    artifact_id: { type: 'string', pattern: ARTIFACT_ID_PATTERN.source },
    frontmatter: { type: 'object', additionalProperties: true },
  },
  required: ['artifact_id', 'frontmatter'],
  additionalProperties: false,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validatePatch(
  patch: unknown,
  requestId: string,
): ArtifactMetadataPatch | ProblemDetails {
  if (!isPlainObject(patch)) {
    return validationProblem(
      requestId,
      'update_artifact_metadata: frontmatter must be an object',
    );
  }
  for (const k of Object.keys(patch)) {
    if (!EDITABLE_FIELD_SET.has(k)) {
      return validationProblem(
        requestId,
        `update_artifact_metadata: field '${k}' is not editable through this op (allowed: ${EDITABLE_FIELDS.join(', ')})`,
      );
    }
  }
  const out: ArtifactMetadataPatch = {};

  if ('display_name' in patch) {
    const v = patch.display_name;
    if (typeof v !== 'string' || v.length > DISPLAY_NAME_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `update_artifact_metadata: display_name must be a string ≤${DISPLAY_NAME_MAX_LENGTH} chars`,
      );
    }
    if (v.trim().length === 0) {
      return validationProblem(
        requestId,
        'update_artifact_metadata: display_name must contain non-whitespace characters',
      );
    }
    out.display_name = v;
  }

  if ('description' in patch) {
    const v = patch.description;
    if (typeof v !== 'string' || v.length > DESCRIPTION_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `update_artifact_metadata: description must be a string ≤${DESCRIPTION_MAX_LENGTH} chars`,
      );
    }
    if (v.trim().length === 0) {
      return validationProblem(
        requestId,
        'update_artifact_metadata: description must contain non-whitespace characters',
      );
    }
    out.description = v;
  }

  if ('current_custodian_id' in patch) {
    const v = patch.current_custodian_id;
    if (typeof v !== 'string' || !PERSON_ID_PATTERN.test(v)) {
      return validationProblem(
        requestId,
        'update_artifact_metadata: current_custodian_id must match P-<ULID>',
      );
    }
    out.current_custodian_id = v;
  }

  if ('artifact_type' in patch) {
    const v = patch.artifact_type;
    if (typeof v !== 'string' || v.length > ARTIFACT_TYPE_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `update_artifact_metadata: artifact_type must be a string ≤${ARTIFACT_TYPE_MAX_LENGTH} chars`,
      );
    }
    out.artifact_type = v;
  }

  if ('tags' in patch) {
    const v = patch.tags;
    if (!Array.isArray(v)) {
      return validationProblem(requestId, 'update_artifact_metadata: tags must be an array');
    }
    if (v.length > TAGS_MAX_COUNT) {
      return validationProblem(
        requestId,
        `update_artifact_metadata: tags exceeds ${TAGS_MAX_COUNT} entries`,
      );
    }
    for (const t of v) {
      if (typeof t !== 'string' || t.length === 0 || t.length > TAG_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `update_artifact_metadata: each tag must be a non-empty string ≤${TAG_MAX_LENGTH} chars`,
        );
      }
    }
    out.tags = v;
  }

  if ('visibility' in patch) {
    const v = patch.visibility;
    if (typeof v !== 'string' || !(VISIBILITY_VALUES as readonly string[]).includes(v)) {
      return validationProblem(
        requestId,
        `update_artifact_metadata: visibility must be one of ${VISIBILITY_VALUES.join(', ')}`,
      );
    }
    out.visibility = v as Visibility;
  }

  if ('condition_notes' in patch) {
    const v = patch.condition_notes;
    if (typeof v !== 'string' || v.length > CONDITION_NOTES_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `update_artifact_metadata: condition_notes must be a string ≤${CONDITION_NOTES_MAX_LENGTH} chars`,
      );
    }
    out.condition_notes = v;
  }

  if (Object.keys(out).length === 0) {
    return validationProblem(
      requestId,
      'update_artifact_metadata: frontmatter patch is empty (no editable fields supplied)',
    );
  }
  return out;
}

export const updateArtifactMetadataOperation: OperationDefinition<
  UpdateArtifactMetadataArgs,
  UpdateArtifactMetadataPayload
> = {
  name: 'update_artifact_metadata',
  description:
    'Update an Artifact\'s editable metadata fields (display_name, description, current_custodian_id, artifact_type, tags, visibility, condition_notes). Per FR60 the write is staged.',
  argsSchema,
  parseArgs(input, requestId): UpdateArtifactMetadataArgs | ProblemDetails {
    if (!isPlainObject(input)) {
      return validationProblem(requestId, 'update_artifact_metadata: args must be an object');
    }
    const v = input as Record<string, unknown>;
    const ALLOWED = new Set(['artifact_id', 'frontmatter']);
    for (const k of Object.keys(v)) {
      if (!ALLOWED.has(k)) {
        return validationProblem(
          requestId,
          `update_artifact_metadata: unexpected property '${k}' (allowed: artifact_id, frontmatter)`,
        );
      }
    }
    if (typeof v.artifact_id !== 'string' || !ARTIFACT_ID_PATTERN.test(v.artifact_id)) {
      return validationProblem(
        requestId,
        'update_artifact_metadata: artifact_id must be an Artifact ID (A-<ULID>)',
      );
    }
    const patch = validatePatch(v.frontmatter, requestId);
    if (isProblemDetails(patch)) return patch;
    return { artifact_id: v.artifact_id, frontmatter: patch };
  },
  buildPayload(args, ectx: OperationExecutionCtx): UpdateArtifactMetadataPayload {
    return {
      artifact_id: args.artifact_id,
      frontmatter: args.frontmatter,
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  targetEntity(args): string {
    return args.artifact_id;
  },
  async apply(
    tx: TransactionContext,
    payload: UpdateArtifactMetadataPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const artifact = await readEntity(ctx.dataRepoRoot, 'artifact', payload.artifact_id);
    tx.writeEntity('artifact', {
      frontmatter: {
        ...artifact.frontmatter,
        ...(payload.frontmatter as Record<string, unknown>),
        updated: ctx.now(),
        updated_by: { kind: 'human' },
      },
      body: artifact.body,
    });
  },
};
