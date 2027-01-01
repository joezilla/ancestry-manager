import { MARKDOWN_SUPPORT } from '../mcp-text-format.js';
import {
  ARTIFACT_ID_PREFIXES,
  getEntityRow,
  newArtifactId,
  newFrontmatterBase,
  ulidBodyOf,
  type IndexDatabase,
  type TransactionContext,
} from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';

/**
 * Story 4.1 — `create_artifact`.
 *
 * Pattern follows `create_source` (Story 1.x) plus Story 3.3's P3 lesson:
 * accept an optional client-minted `artifact_id` so future two-step flows
 * (e.g., "create artifact + immediately attach photo") can share one id
 * across the staged writes.
 *
 * Required fields at the boundary: `description` (non-empty after trim) and
 * `current_custodian_id` (P-<ULID>). Story 3.4 P7 lesson: whitespace-only
 * `display_name` rejects at the boundary; `display_name` itself is optional
 * (falls back to "Untitled artifact").
 */

const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
// Story 14.5 review patch — accept BOTH the legacy single-char `A-` prefix
// (pre-Story-13.2 entities) AND the migrated `AR-` prefix. Matches the
// canonical schema's `^(A|AR)-...$` pattern (artifact.schema.json:12) and
// the `attach_to_entity` route's accepted target prefix. Without this,
// Story 14.5's chained-pipeline modal that mints AR- artifacts (post-13.2
// canonical prefix) cannot create them.
const ARTIFACT_ID_PATTERN = /^(A|AR)-[0-9A-HJKMNP-TV-Z]{26}$/;
/**
 * Story 35.5 review: `A-X` and `AR-X` would be two artifacts with one ULID, so
 * a client-supplied id is refused when the same body exists under the other
 * artifact prefix (ids are never renamed, so neither may be "normalised").
 */
function twinArtifactIds(id: string): string[] {
  const body = ulidBodyOf(id);
  return ARTIFACT_ID_PREFIXES.map((p) => `${p}-${body}`).filter((x) => x !== id);
}
const takenBy = (index: IndexDatabase, id: string): string | null =>
  getEntityRow(index, id) ? id : (twinArtifactIds(id).find((t) => getEntityRow(index, t)) ?? null);

const DISPLAY_NAME_MAX_LENGTH = 1_000;
const DESCRIPTION_MAX_LENGTH = 10_000;
const ARTIFACT_TYPE_MAX_LENGTH = 200;
const TAGS_MAX_COUNT = 200;
const TAG_MAX_LENGTH = 200;

const VISIBILITY_VALUES = ['private', 'family_only', 'public'] as const;
type Visibility = (typeof VISIBILITY_VALUES)[number];

export interface CreateArtifactArgs {
  description: string;
  current_custodian_id: string;
  display_name?: string;
  artifact_type?: string;
  tags?: string[];
  visibility?: Visibility;
  /** Story 3.3 P3 — optional client-minted id for two-step flows. */
  artifact_id?: string;
}

export interface CreateArtifactPayload {
  artifact_id: string;
  description: string;
  current_custodian_id: string;
  display_name: string;
  artifact_type?: string;
  tags?: string[];
  visibility: Visibility;
  created_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  created_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    description: {
      type: 'string',
      minLength: 1,
      description: `What the object is and its story; becomes the artifact's body. ${MARKDOWN_SUPPORT}`,
    },
    current_custodian_id: { type: 'string', pattern: PERSON_ID_PATTERN.source },
    display_name: { type: 'string', minLength: 1 },
    artifact_type: { type: 'string' },
    tags: { type: 'array', items: { type: 'string', minLength: 1 } },
    visibility: { type: 'string', enum: [...VISIBILITY_VALUES] },
    artifact_id: { type: 'string', pattern: ARTIFACT_ID_PATTERN.source },
  },
  required: ['description', 'current_custodian_id'],
  additionalProperties: false,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export const createArtifactOperation: OperationDefinition<
  CreateArtifactArgs,
  CreateArtifactPayload
> = {
  name: 'create_artifact',
  description:
    'Propose a new Artifact entity (medal, bible, photograph, letter, etc.). Mints an AR-<ULID> accession id; per FR60 the write is staged.',
  argsSchema,
  parseArgs(input, requestId): CreateArtifactArgs | ProblemDetails {
    if (!isPlainObject(input)) {
      return validationProblem(requestId, 'create_artifact: args must be an object');
    }
    const v = input as Record<string, unknown>;
    const ALLOWED = new Set([
      'description',
      'current_custodian_id',
      'display_name',
      'artifact_type',
      'tags',
      'visibility',
      'artifact_id',
    ]);
    for (const k of Object.keys(v)) {
      if (!ALLOWED.has(k)) {
        return validationProblem(requestId, `create_artifact: unexpected property '${k}'`);
      }
    }
    if (typeof v.description !== 'string' || v.description.length === 0) {
      return validationProblem(requestId, 'create_artifact: description is required (non-empty string)');
    }
    if (v.description.trim().length === 0) {
      return validationProblem(
        requestId,
        'create_artifact: description must contain non-whitespace characters',
      );
    }
    if (v.description.length > DESCRIPTION_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `create_artifact: description exceeds ${DESCRIPTION_MAX_LENGTH} chars`,
      );
    }
    if (typeof v.current_custodian_id !== 'string' || !PERSON_ID_PATTERN.test(v.current_custodian_id)) {
      return validationProblem(
        requestId,
        'create_artifact: current_custodian_id must be a Person ID (P-<ULID>)',
      );
    }
    let display_name: string | undefined;
    if (v.display_name !== undefined) {
      if (typeof v.display_name !== 'string' || v.display_name.length > DISPLAY_NAME_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `create_artifact: display_name must be a string ≤${DISPLAY_NAME_MAX_LENGTH} chars`,
        );
      }
      if (v.display_name.trim().length === 0) {
        return validationProblem(
          requestId,
          'create_artifact: display_name must contain non-whitespace characters',
        );
      }
      display_name = v.display_name;
    }
    let artifact_type: string | undefined;
    if (v.artifact_type !== undefined) {
      if (typeof v.artifact_type !== 'string' || v.artifact_type.length > ARTIFACT_TYPE_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `create_artifact: artifact_type must be a string ≤${ARTIFACT_TYPE_MAX_LENGTH} chars`,
        );
      }
      artifact_type = v.artifact_type;
    }
    let tags: string[] | undefined;
    if (v.tags !== undefined) {
      if (!Array.isArray(v.tags)) {
        return validationProblem(requestId, 'create_artifact: tags must be an array');
      }
      if (v.tags.length > TAGS_MAX_COUNT) {
        return validationProblem(
          requestId,
          `create_artifact: tags exceeds ${TAGS_MAX_COUNT} entries`,
        );
      }
      for (const t of v.tags) {
        if (typeof t !== 'string' || t.length === 0 || t.length > TAG_MAX_LENGTH) {
          return validationProblem(
            requestId,
            `create_artifact: each tag must be a non-empty string ≤${TAG_MAX_LENGTH} chars`,
          );
        }
      }
      tags = v.tags;
    }
    let visibility: Visibility | undefined;
    if (v.visibility !== undefined) {
      if (typeof v.visibility !== 'string' || !(VISIBILITY_VALUES as readonly string[]).includes(v.visibility)) {
        return validationProblem(
          requestId,
          `create_artifact: visibility must be one of ${VISIBILITY_VALUES.join(', ')}`,
        );
      }
      visibility = v.visibility as Visibility;
    }
    let artifact_id: string | undefined;
    if (v.artifact_id !== undefined) {
      if (typeof v.artifact_id !== 'string' || !ARTIFACT_ID_PATTERN.test(v.artifact_id)) {
        return validationProblem(
          requestId,
          'create_artifact: artifact_id must match AR-<ULID> (or the older A-<ULID>)',
        );
      }
      artifact_id = v.artifact_id;
    }
    return {
      description: v.description,
      current_custodian_id: v.current_custodian_id,
      ...(display_name !== undefined ? { display_name } : {}),
      ...(artifact_type !== undefined ? { artifact_type } : {}),
      ...(tags !== undefined ? { tags } : {}),
      ...(visibility !== undefined ? { visibility } : {}),
      ...(artifact_id !== undefined ? { artifact_id } : {}),
    };
  },
  async validateAsync(args, ectx: OperationExecutionCtx): Promise<ProblemDetails | null> {
    if (args.artifact_id === undefined) return null;
    const twin = twinArtifactIds(args.artifact_id).find((t) => getEntityRow(ectx.ctx.index, t));
    return twin
      ? validationProblem(ectx.requestId, `create_artifact: artifact ${twin} already has this id's ULID; ids are never renamed, so refer to it by that id`)
      : null;
  },
  async existing(args, ectx: OperationExecutionCtx) {
    const id = args.artifact_id;
    if (id === undefined || !getEntityRow(ectx.ctx.index, id)) return null;
    return { status: 'exists', detail: `artifact ${id} already exists`, target_entity: id, ids: { artifact_id: id } };
  },
  buildPayload(args, ectx: OperationExecutionCtx): CreateArtifactPayload {
    return {
      artifact_id: args.artifact_id ?? newArtifactId(),
      description: args.description,
      current_custodian_id: args.current_custodian_id,
      display_name: args.display_name ?? 'Untitled artifact',
      ...(args.artifact_type !== undefined ? { artifact_type: args.artifact_type } : {}),
      ...(args.tags !== undefined ? { tags: args.tags } : {}),
      visibility: args.visibility ?? 'private',
      created_by: ectx.provenance,
      created_at: ectx.ctx.now(),
    };
  },
  targetEntity(): string | null {
    return null;
  },
  apply(tx: TransactionContext, payload: CreateArtifactPayload, ctx: ServerContext): void {
    // Story 35.5 review: approval may come later (or twice); never overwrite an
    // existing artifact or make a twin of one.
    const taken = takenBy(ctx.index, payload.artifact_id);
    if (taken) throw new Error(`create_artifact.apply: artifact ${taken} already exists`);
    const fm = newFrontmatterBase({
      id: payload.artifact_id,
      type: 'artifact',
      schemaVersion: 1,
      now: ctx.now(),
      by: payload.created_by,
    });
    tx.writeEntity('artifact', {
      frontmatter: {
        ...fm,
        display_name: payload.display_name,
        description: payload.description,
        current_custodian_id: payload.current_custodian_id,
        ...(payload.artifact_type !== undefined ? { artifact_type: payload.artifact_type } : {}),
        ...(payload.tags !== undefined ? { tags: payload.tags } : {}),
        visibility: payload.visibility,
      },
      body: `# ${payload.display_name}\n\n${payload.description}\n`,
    });
  },
};
