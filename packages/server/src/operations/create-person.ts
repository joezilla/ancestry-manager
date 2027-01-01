import {
  newFrontmatterBase,
  newPersonId,
  type Provenance,
  type TransactionContext,
} from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { validateTagsArray } from './create-source.js';

const SEX_VALUES = ['male', 'female', 'unknown', 'other'] as const;
const VISIBILITY_VALUES = ['private', 'family_only', 'public'] as const;
const DISPLAY_NAME_MAX = 200;
const ANCESTRY_RECORD_ID_MAX = 200;
const CONTROL_CHARS_PATTERN = /[\x00-\x1f]/;

export interface CreatePersonArgs {
  display_name: string;
  sex?: (typeof SEX_VALUES)[number];
  ancestry_record_id?: string;
  visibility?: (typeof VISIBILITY_VALUES)[number];
  tags?: string[];
  living?: boolean;
}

export interface CreatePersonPayload {
  person_id: string;
  display_name: string;
  sex?: (typeof SEX_VALUES)[number];
  ancestry_record_id?: string;
  visibility?: (typeof VISIBILITY_VALUES)[number];
  tags?: string[];
  living?: boolean;
  /**
   * Provenance discipline: see update-conclusion.ts. The staged path
   * (`buildPayload` from the operation registry) always receives
   * AgentProvenance — even for SPA-initiated writes, which send the
   * "human-shaped" agent provenance shim. A direct write (Story 12.4 Task 4,
   * one path since Story 35.10: `registerWriteRoute` with
   * `direct.provenanceField: 'created_by'`) and a person's write on a branch
   * replace it with the person's (or a token's) provenance, so this field is
   * widened to Provenance.
   */
  created_by: Provenance;
  created_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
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
  required: ['display_name'],
  additionalProperties: false,
};

const ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'display_name',
  'sex',
  'ancestry_record_id',
  'visibility',
  'tags',
  'living',
]);

/**
 * Story 12.4 — create_person.
 *
 * Mints a new Person entity with empty conclusions[] and relations[].
 * Used by AI peers building tree branches autonomously (MCP path) AND by
 * the SPA's AddRelativeModal in "Create new" mode (HTTP path, with the
 * optional `direct_execute` flag handled at the route layer — NOT in
 * this operation).
 */
export const createPersonOperation: OperationDefinition<
  CreatePersonArgs,
  CreatePersonPayload
> = {
  name: 'create_person',
  description:
    'Propose a new Person entity. Initial conclusions[] and relations[] are empty.',
  argsSchema,
  parseArgs(input, requestId): CreatePersonArgs | ProblemDetails {
    if (!input || typeof input !== 'object') {
      return validationProblem(requestId, 'create_person: args must be an object');
    }
    const v = input as Record<string, unknown>;
    for (const k of Object.keys(v)) {
      if (!ALLOWED_KEYS.has(k)) {
        return validationProblem(
          requestId,
          `create_person: unexpected property '${k}' (allowed: ${[...ALLOWED_KEYS].join(', ')})`,
        );
      }
    }
    if (typeof v.display_name !== 'string') {
      return validationProblem(requestId, 'create_person: display_name is required (string)');
    }
    if (v.display_name.trim().length === 0) {
      return validationProblem(
        requestId,
        'create_person: display_name must be a non-empty, non-whitespace string',
      );
    }
    if (v.display_name.length > DISPLAY_NAME_MAX) {
      return validationProblem(
        requestId,
        `create_person: display_name exceeds ${DISPLAY_NAME_MAX} chars`,
      );
    }
    if (CONTROL_CHARS_PATTERN.test(v.display_name)) {
      return validationProblem(
        requestId,
        'create_person: display_name must not contain NUL or control characters',
      );
    }
    const out: CreatePersonArgs = { display_name: v.display_name };
    if (v.sex !== undefined) {
      if (typeof v.sex !== 'string' || !(SEX_VALUES as readonly string[]).includes(v.sex)) {
        return validationProblem(
          requestId,
          `create_person: sex must be one of ${SEX_VALUES.join(', ')}`,
        );
      }
      out.sex = v.sex as (typeof SEX_VALUES)[number];
    }
    if (v.ancestry_record_id !== undefined) {
      if (typeof v.ancestry_record_id !== 'string' || v.ancestry_record_id.length === 0) {
        return validationProblem(
          requestId,
          'create_person: ancestry_record_id must be a non-empty string',
        );
      }
      if (v.ancestry_record_id.length > ANCESTRY_RECORD_ID_MAX) {
        return validationProblem(
          requestId,
          `create_person: ancestry_record_id exceeds ${ANCESTRY_RECORD_ID_MAX} chars`,
        );
      }
      if (CONTROL_CHARS_PATTERN.test(v.ancestry_record_id)) {
        return validationProblem(
          requestId,
          'create_person: ancestry_record_id must not contain NUL or control characters',
        );
      }
      out.ancestry_record_id = v.ancestry_record_id;
    }
    if (v.visibility !== undefined) {
      if (
        typeof v.visibility !== 'string' ||
        !(VISIBILITY_VALUES as readonly string[]).includes(v.visibility)
      ) {
        return validationProblem(
          requestId,
          `create_person: visibility must be one of ${VISIBILITY_VALUES.join(', ')}`,
        );
      }
      out.visibility = v.visibility as (typeof VISIBILITY_VALUES)[number];
    }
    if (v.tags !== undefined) {
      const tagsErr = validateTagsArray(v.tags);
      if (tagsErr !== null) {
        return validationProblem(requestId, `create_person: ${tagsErr}`);
      }
      out.tags = v.tags as string[];
    }
    if (v.living !== undefined) {
      if (typeof v.living !== 'boolean') {
        return validationProblem(requestId, 'create_person: living must be a boolean');
      }
      out.living = v.living;
    }
    return out;
  },
  buildPayload(args, ectx: OperationExecutionCtx): CreatePersonPayload {
    return {
      person_id: newPersonId(),
      display_name: args.display_name,
      ...(args.sex !== undefined ? { sex: args.sex } : {}),
      ...(args.ancestry_record_id !== undefined
        ? { ancestry_record_id: args.ancestry_record_id }
        : {}),
      ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
      ...(args.tags !== undefined ? { tags: [...args.tags] } : {}),
      ...(args.living !== undefined ? { living: args.living } : {}),
      created_by: ectx.provenance,
      created_at: ectx.ctx.now(),
    };
  },
  targetEntity(_args): string | null {
    // The new person_id isn't known at parseArgs time; the staged file's
    // `target_entity` index column will be populated from the payload after
    // buildPayload. For now, returning null mirrors create_source/create_artifact.
    return null;
  },
  apply(tx: TransactionContext, payload: CreatePersonPayload, ctx: ServerContext): void {
    const fm = newFrontmatterBase({
      id: payload.person_id,
      type: 'person',
      schemaVersion: 1,
      now: ctx.now(),
      by: payload.created_by,
    });
    tx.writeEntity('person', {
      frontmatter: {
        ...fm,
        display_name: payload.display_name,
        ...(payload.sex !== undefined ? { sex: payload.sex } : {}),
        ...(payload.ancestry_record_id !== undefined
          ? { ancestry_record_id: payload.ancestry_record_id }
          : {}),
        ...(payload.visibility !== undefined ? { visibility: payload.visibility } : {}),
        ...(payload.tags !== undefined ? { tags: payload.tags } : {}),
        ...(payload.living !== undefined ? { living: payload.living } : {}),
        conclusions: [],
        relations: [],
      },
      body: '',
    });
  },
};
