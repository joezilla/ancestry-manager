import { readEntity, type TransactionContext } from '@ancestry-manager/core';
import { isProblemDetails, validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';

const SOURCE_ID_PATTERN = /^S-[0-9A-HJKMNP-TV-Z]{26}$/;
const TITLE_MAX_LENGTH = 1_000;
const FREE_TEXT_MAX_LENGTH = 2_000;
const TAGS_MAX_COUNT = 200;
const TAG_MAX_LENGTH = 200;

/**
 * Story 3.4 — fields the SPA's metadata editor is allowed to touch.
 *
 * Whitelisted at the op boundary so callers can't sneak `id`, `created`,
 * `created_by`, `regions`, `evidence`, or any other system-owned field
 * through `frontmatter` (Story 2.6 review patch P14 lesson — reject extra
 * properties at parseArgs, not in stage()).
 */
const EDITABLE_FIELDS = [
  'title',
  'source_type',
  'author',
  'date_published',
  'repository',
  'tags',
  'external_image_url',
  'visibility',
  'retained_without_transcription',
] as const;
type EditableField = (typeof EDITABLE_FIELDS)[number];
const EDITABLE_FIELD_SET: ReadonlySet<string> = new Set<string>(EDITABLE_FIELDS);

const VISIBILITY_VALUES = ['private', 'family_only', 'public'] as const;
type Visibility = (typeof VISIBILITY_VALUES)[number];

type Partial2<K extends string, V> = { [P in K]?: V };
export type SourceMetadataPatch = Partial2<EditableField, unknown>;

export interface UpdateSourceMetadataArgs {
  source_id: string;
  frontmatter: SourceMetadataPatch;
}

export interface UpdateSourceMetadataPayload {
  source_id: string;
  frontmatter: SourceMetadataPatch;
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    source_id: { type: 'string', pattern: SOURCE_ID_PATTERN.source },
    frontmatter: {
      type: 'object',
      // Note: server-side full validation lives in parseArgs (we don't
      // re-derive the date-value schema here). The shape constraints below
      // are advisory.
      additionalProperties: true,
    },
  },
  required: ['source_id', 'frontmatter'],
  additionalProperties: false,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Code review P6 (2026-05-12) — DateValue boundary validator.
 *
 * Mirrors `date-value.schema.json` (`oneOf` of exact/circa/before/after/
 * between). Returns a human-readable error message string, or null when
 * the value is well-shaped. Inline rather than importing from the web
 * package — server has no runtime dep on web. The full Ajv validator runs
 * at apply-time via `tx.writeEntity`; this is the fast-fail at the API
 * boundary so reviewers don't see "approved → apply failed" trails.
 */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_OR_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
function validateDateValueAtBoundary(v: Record<string, unknown>): string | null {
  const precision = v.precision;
  if (typeof precision !== 'string') return 'precision is required';
  switch (precision) {
    case 'exact': {
      if (typeof v.value !== 'string' || !ISO_DATE.test(v.value)) {
        return 'exact dates must be ISO 8601 YYYY-MM-DD';
      }
      return null;
    }
    case 'circa': {
      if (typeof v.value !== 'string' || !YEAR_OR_DATE.test(v.value)) {
        return 'circa value must be YYYY (or YYYY-MM / YYYY-MM-DD)';
      }
      if (v.tolerance_years !== undefined) {
        if (
          typeof v.tolerance_years !== 'number' ||
          !Number.isInteger(v.tolerance_years) ||
          v.tolerance_years < 1
        ) {
          return 'tolerance_years must be a positive integer';
        }
      }
      return null;
    }
    case 'before':
    case 'after': {
      if (typeof v.value !== 'string' || !YEAR_OR_DATE.test(v.value)) {
        return `${precision}-date must be YYYY (or YYYY-MM / YYYY-MM-DD)`;
      }
      return null;
    }
    case 'between': {
      if (typeof v.from !== 'string' || !YEAR_OR_DATE.test(v.from)) {
        return 'between.from must be YYYY (or YYYY-MM / YYYY-MM-DD)';
      }
      if (typeof v.to !== 'string' || !YEAR_OR_DATE.test(v.to)) {
        return 'between.to must be YYYY (or YYYY-MM / YYYY-MM-DD)';
      }
      if (v.from > v.to) {
        return 'between.from must be ≤ between.to';
      }
      return null;
    }
    default:
      return `unknown precision '${precision}'`;
  }
}

/**
 * Validate a `frontmatter` patch — only EDITABLE_FIELDS allowed; each one's
 * shape is checked at the boundary.
 */
function validatePatch(
  patch: unknown,
  requestId: string,
): SourceMetadataPatch | ProblemDetails {
  if (!isPlainObject(patch)) {
    return validationProblem(
      requestId,
      'update_source_metadata: frontmatter must be an object',
    );
  }
  for (const k of Object.keys(patch)) {
    if (!EDITABLE_FIELD_SET.has(k)) {
      return validationProblem(
        requestId,
        `update_source_metadata: field '${k}' is not editable through this op (allowed: ${EDITABLE_FIELDS.join(', ')})`,
      );
    }
  }
  const out: SourceMetadataPatch = {};
  if ('title' in patch) {
    const v = patch.title;
    if (typeof v !== 'string' || v.length > TITLE_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `update_source_metadata: title must be a non-empty string ≤${TITLE_MAX_LENGTH} chars`,
      );
    }
    // Code review P7 (2026-05-12) — reject whitespace-only titles. The SPA's
    // buildPatch trims, so SPA users are fine; raw API / MCP callers were
    // previously able to persist `'   '` which would later surface as an
    // "untitled" Source with phantom whitespace.
    if (v.trim().length === 0) {
      return validationProblem(
        requestId,
        'update_source_metadata: title must contain non-whitespace characters',
      );
    }
    out.title = v;
  }
  if ('source_type' in patch) {
    const v = patch.source_type;
    if (typeof v !== 'string' || v.length > TITLE_MAX_LENGTH) {
      return validationProblem(
        requestId,
        'update_source_metadata: source_type must be a string',
      );
    }
    out.source_type = v;
  }
  if ('author' in patch) {
    const v = patch.author;
    if (typeof v !== 'string' || v.length > FREE_TEXT_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `update_source_metadata: author must be a string ≤${FREE_TEXT_MAX_LENGTH} chars`,
      );
    }
    out.author = v;
  }
  if ('repository' in patch) {
    const v = patch.repository;
    if (typeof v !== 'string' || v.length > FREE_TEXT_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `update_source_metadata: repository must be a string ≤${FREE_TEXT_MAX_LENGTH} chars`,
      );
    }
    out.repository = v;
  }
  if ('external_image_url' in patch) {
    const v = patch.external_image_url;
    if (typeof v !== 'string' || v.length > FREE_TEXT_MAX_LENGTH) {
      return validationProblem(
        requestId,
        'update_source_metadata: external_image_url must be a string URL',
      );
    }
    // Code review P4 (2026-05-12) — protocol allowlist. `format: 'uri'` on
    // the schema is informational; the server is the authoritative trust
    // boundary. Reject `javascript:`, `data:`, `file:`, etc. so the
    // persisted value is safe to render anywhere (the SPA's
    // `isSafeExternalImageUrl` is a defense-in-depth check on render-side;
    // this is the canonical-store check).
    if (v.length > 0) {
      try {
        const parsed = new URL(v);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return validationProblem(
            requestId,
            'update_source_metadata: external_image_url must use http: or https:',
          );
        }
      } catch {
        return validationProblem(
          requestId,
          'update_source_metadata: external_image_url must be a valid URL',
        );
      }
    }
    out.external_image_url = v;
  }
  if ('tags' in patch) {
    const v = patch.tags;
    if (!Array.isArray(v)) {
      return validationProblem(requestId, 'update_source_metadata: tags must be an array');
    }
    if (v.length > TAGS_MAX_COUNT) {
      return validationProblem(
        requestId,
        `update_source_metadata: tags array exceeds ${TAGS_MAX_COUNT} entries`,
      );
    }
    for (const t of v) {
      if (typeof t !== 'string' || t.length === 0 || t.length > TAG_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `update_source_metadata: each tag must be a non-empty string ≤${TAG_MAX_LENGTH} chars`,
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
        `update_source_metadata: visibility must be one of ${VISIBILITY_VALUES.join(', ')}`,
      );
    }
    out.visibility = v as Visibility;
  }
  if ('retained_without_transcription' in patch) {
    const v = patch.retained_without_transcription;
    if (typeof v !== 'boolean') {
      return validationProblem(
        requestId,
        'update_source_metadata: retained_without_transcription must be a boolean',
      );
    }
    out.retained_without_transcription = v;
  }
  if ('date_published' in patch) {
    const v = patch.date_published;
    if (!isPlainObject(v)) {
      return validationProblem(
        requestId,
        'update_source_metadata: date_published must be an object (DateValue)',
      );
    }
    // Code review P6 (2026-05-12) — DateValue shape validation at the
    // boundary, not just at apply-time. Without this, an inverted-range
    // Between (`from > to`) or a YYYY-only Exact passes parseArgs, gets
    // staged, the human approves, and then `tx.writeEntity`'s schema check
    // throws — leaving the user staring at a confusing "approved → apply
    // failed" trail. Validate at the boundary so the error surfaces before
    // anyone approves.
    const dvErr = validateDateValueAtBoundary(v as Record<string, unknown>);
    if (dvErr) {
      return validationProblem(requestId, `update_source_metadata: date_published — ${dvErr}`);
    }
    out.date_published = v;
  }
  if (Object.keys(out).length === 0) {
    return validationProblem(
      requestId,
      'update_source_metadata: frontmatter patch is empty (no editable fields supplied)',
    );
  }
  return out;
}

export const updateSourceMetadataOperation: OperationDefinition<
  UpdateSourceMetadataArgs,
  UpdateSourceMetadataPayload
> = {
  name: 'update_source_metadata',
  description:
    'Update a Source\'s editable metadata fields (title, author, date_published, repository, tags, visibility, source_type, external_image_url, retained_without_transcription). Per FR60 the write is staged.',
  argsSchema,
  parseArgs(input, requestId): UpdateSourceMetadataArgs | ProblemDetails {
    if (!isPlainObject(input)) {
      return validationProblem(requestId, 'update_source_metadata: args must be an object');
    }
    const v = input as Record<string, unknown>;
    const ALLOWED = new Set(['source_id', 'frontmatter']);
    for (const k of Object.keys(v)) {
      if (!ALLOWED.has(k)) {
        return validationProblem(
          requestId,
          `update_source_metadata: unexpected property '${k}' (allowed: source_id, frontmatter)`,
        );
      }
    }
    if (typeof v.source_id !== 'string' || !SOURCE_ID_PATTERN.test(v.source_id)) {
      return validationProblem(
        requestId,
        'update_source_metadata: source_id must be a Source ID (S-<ULID>)',
      );
    }
    const patch = validatePatch(v.frontmatter, requestId);
    if (isProblemDetails(patch)) return patch;
    return { source_id: v.source_id, frontmatter: patch };
  },
  buildPayload(args, ectx: OperationExecutionCtx): UpdateSourceMetadataPayload {
    return {
      source_id: args.source_id,
      frontmatter: args.frontmatter,
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  targetEntity(args): string {
    return args.source_id;
  },
  async apply(
    tx: TransactionContext,
    payload: UpdateSourceMetadataPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const source = await readEntity(ctx.dataRepoRoot, 'source', payload.source_id);
    // Merge semantics (Story 3.4):
    //   - scalar fields and the DateValue object: REPLACE
    //   - tags array: REPLACE (form is authoritative — Open Question 3 of
    //     the story explicitly chose replace over union)
    // We never *concat* arrays — the user removing a tag from the form is
    // an explicit deletion that union-merge would silently undo.
    tx.writeEntity('source', {
      frontmatter: {
        ...source.frontmatter,
        ...(payload.frontmatter as Record<string, unknown>),
        updated: ctx.now(),
        updated_by: { kind: 'human' },
      },
      body: source.body,
    });
  },
};
