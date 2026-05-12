import { readEntity, type TransactionContext } from '@ancestry-manager/core';
import { isProblemDetails, validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';

/**
 * Story 5.1 — `update_place_metadata`.
 *
 * Mirrors `update_source_metadata` (Story 3.4) at the architectural level:
 * field whitelist + boundary parseArgs + apply()-time merge through
 * `withTransaction`. Carries forward the prior sprint's code-review
 * lessons (2026-05-12):
 *   - P3 / P5 / P7: reject empty patches and whitespace-only display_name
 *     at the boundary.
 *   - P6: DateValue boundary validation runs in parseArgs (not just apply)
 *     so an inverted-range Between doesn't surface as "approved → apply
 *     failed".
 *
 * Editable fields are scoped to safe metadata. System-owned fields
 * (`id`, `type`, `created*`, `updated*`) and the per-entry IDs inside
 * `names[]` / `hierarchy[]` arrays are NOT individually addressable —
 * the array is replaced wholesale (form-as-authoritative semantics,
 * matching Story 3.4 Open Question 3).
 */

const PLACE_ID_PATTERN = /^PL-[0-9A-HJKMNP-TV-Z]{26}$/;
const PARENT_PLACE_ID_PATTERN = /^PL-[0-9A-HJKMNP-TV-Z]{26}$/;
// Composite Source+Evidence reference per place.schema.json.
const EVIDENCE_REF_PATTERN =
  /^S-[0-9A-HJKMNP-TV-Z]{26}#EV-[0-9A-HJKMNP-TV-Z]{26}$/;

const DISPLAY_NAME_MAX_LENGTH = 1_000;
const PLACE_NAME_MAX_LENGTH = 1_000;
const LANGUAGE_MAX_LENGTH = 50;
const NAMES_MAX_COUNT = 200;
const HIERARCHY_MAX_COUNT = 50;
const EVIDENCE_REFS_MAX_COUNT = 100;
const TAGS_MAX_COUNT = 200;
const TAG_MAX_LENGTH = 200;

const EDITABLE_FIELDS = [
  'display_name',
  'names',
  'hierarchy',
  'coordinates',
  'tags',
  'visibility',
] as const;
type EditableField = (typeof EDITABLE_FIELDS)[number];
const EDITABLE_FIELD_SET: ReadonlySet<string> = new Set<string>(EDITABLE_FIELDS);

const VISIBILITY_VALUES = ['private', 'family_only', 'public'] as const;
type Visibility = (typeof VISIBILITY_VALUES)[number];

type Partial2<K extends string, V> = { [P in K]?: V };
export type PlaceMetadataPatch = Partial2<EditableField, unknown>;

export interface UpdatePlaceMetadataArgs {
  place_id: string;
  frontmatter: PlaceMetadataPatch;
}

export interface UpdatePlaceMetadataPayload {
  place_id: string;
  frontmatter: PlaceMetadataPatch;
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    place_id: { type: 'string', pattern: PLACE_ID_PATTERN.source },
    frontmatter: { type: 'object', additionalProperties: true },
  },
  required: ['place_id', 'frontmatter'],
  additionalProperties: false,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// ── DateValue boundary validator (P6 lesson, mirrored from update-source-metadata) ──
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

function validateEvidenceRefs(refs: unknown, ctx: string): string | null {
  if (!Array.isArray(refs)) return `${ctx}.evidence_refs must be an array`;
  if (refs.length > EVIDENCE_REFS_MAX_COUNT) {
    return `${ctx}.evidence_refs exceeds ${EVIDENCE_REFS_MAX_COUNT} entries`;
  }
  for (const r of refs) {
    if (typeof r !== 'string' || !EVIDENCE_REF_PATTERN.test(r)) {
      return `${ctx}.evidence_refs each entry must match S-<ULID>#EV-<ULID>`;
    }
  }
  return null;
}

function validateNamesEntry(entry: unknown, idx: number): string | null {
  if (!isPlainObject(entry)) return `names[${idx}] must be an object`;
  const allowed = new Set(['name', 'language', 'from', 'to', 'evidence_refs']);
  for (const k of Object.keys(entry)) {
    if (!allowed.has(k)) return `names[${idx}] has unexpected property '${k}'`;
  }
  if (typeof entry.name !== 'string' || entry.name.length === 0 || entry.name.length > PLACE_NAME_MAX_LENGTH) {
    return `names[${idx}].name must be a non-empty string ≤${PLACE_NAME_MAX_LENGTH} chars`;
  }
  if (entry.name.trim().length === 0) {
    return `names[${idx}].name must contain non-whitespace characters`;
  }
  if (entry.language !== undefined) {
    if (typeof entry.language !== 'string' || entry.language.length > LANGUAGE_MAX_LENGTH) {
      return `names[${idx}].language must be a string ≤${LANGUAGE_MAX_LENGTH} chars`;
    }
  }
  if (entry.from !== undefined) {
    if (!isPlainObject(entry.from)) return `names[${idx}].from must be a DateValue object`;
    const e = validateDateValueAtBoundary(entry.from);
    if (e) return `names[${idx}].from — ${e}`;
  }
  if (entry.to !== undefined) {
    if (!isPlainObject(entry.to)) return `names[${idx}].to must be a DateValue object`;
    const e = validateDateValueAtBoundary(entry.to);
    if (e) return `names[${idx}].to — ${e}`;
  }
  if (entry.evidence_refs !== undefined) {
    const e = validateEvidenceRefs(entry.evidence_refs, `names[${idx}]`);
    if (e) return e;
  }
  return null;
}

function validateHierarchyEntry(entry: unknown, idx: number): string | null {
  if (!isPlainObject(entry)) return `hierarchy[${idx}] must be an object`;
  const allowed = new Set(['parent_id', 'from', 'to', 'evidence_refs']);
  for (const k of Object.keys(entry)) {
    if (!allowed.has(k)) return `hierarchy[${idx}] has unexpected property '${k}'`;
  }
  if (typeof entry.parent_id !== 'string' || !PARENT_PLACE_ID_PATTERN.test(entry.parent_id)) {
    return `hierarchy[${idx}].parent_id must match PL-<ULID>`;
  }
  if (entry.from !== undefined) {
    if (!isPlainObject(entry.from)) return `hierarchy[${idx}].from must be a DateValue object`;
    const e = validateDateValueAtBoundary(entry.from);
    if (e) return `hierarchy[${idx}].from — ${e}`;
  }
  if (entry.to !== undefined) {
    if (!isPlainObject(entry.to)) return `hierarchy[${idx}].to must be a DateValue object`;
    const e = validateDateValueAtBoundary(entry.to);
    if (e) return `hierarchy[${idx}].to — ${e}`;
  }
  if (entry.evidence_refs !== undefined) {
    const e = validateEvidenceRefs(entry.evidence_refs, `hierarchy[${idx}]`);
    if (e) return e;
  }
  return null;
}

function validateCoordinates(c: unknown): string | null {
  if (!isPlainObject(c)) return 'coordinates must be an object';
  const allowed = new Set(['latitude', 'longitude', 'precision_meters']);
  for (const k of Object.keys(c)) {
    if (!allowed.has(k)) return `coordinates has unexpected property '${k}'`;
  }
  if (typeof c.latitude !== 'number' || c.latitude < -90 || c.latitude > 90) {
    return 'coordinates.latitude must be a number in [-90, 90]';
  }
  if (typeof c.longitude !== 'number' || c.longitude < -180 || c.longitude > 180) {
    return 'coordinates.longitude must be a number in [-180, 180]';
  }
  if (c.precision_meters !== undefined) {
    if (typeof c.precision_meters !== 'number' || c.precision_meters <= 0) {
      return 'coordinates.precision_meters must be a positive number';
    }
  }
  return null;
}

function validatePatch(patch: unknown, requestId: string): PlaceMetadataPatch | ProblemDetails {
  if (!isPlainObject(patch)) {
    return validationProblem(requestId, 'update_place_metadata: frontmatter must be an object');
  }
  for (const k of Object.keys(patch)) {
    if (!EDITABLE_FIELD_SET.has(k)) {
      return validationProblem(
        requestId,
        `update_place_metadata: field '${k}' is not editable through this op (allowed: ${EDITABLE_FIELDS.join(', ')})`,
      );
    }
  }
  const out: PlaceMetadataPatch = {};

  if ('display_name' in patch) {
    const v = patch.display_name;
    if (typeof v !== 'string' || v.length > DISPLAY_NAME_MAX_LENGTH) {
      return validationProblem(
        requestId,
        `update_place_metadata: display_name must be a string ≤${DISPLAY_NAME_MAX_LENGTH} chars`,
      );
    }
    // P7 lesson — reject whitespace-only display_name.
    if (v.trim().length === 0) {
      return validationProblem(
        requestId,
        'update_place_metadata: display_name must contain non-whitespace characters',
      );
    }
    out.display_name = v;
  }

  if ('names' in patch) {
    const v = patch.names;
    if (!Array.isArray(v)) {
      return validationProblem(requestId, 'update_place_metadata: names must be an array');
    }
    if (v.length > NAMES_MAX_COUNT) {
      return validationProblem(
        requestId,
        `update_place_metadata: names exceeds ${NAMES_MAX_COUNT} entries`,
      );
    }
    for (let i = 0; i < v.length; i += 1) {
      const e = validateNamesEntry(v[i], i);
      if (e) return validationProblem(requestId, `update_place_metadata: ${e}`);
    }
    out.names = v;
  }

  if ('hierarchy' in patch) {
    const v = patch.hierarchy;
    if (!Array.isArray(v)) {
      return validationProblem(requestId, 'update_place_metadata: hierarchy must be an array');
    }
    if (v.length > HIERARCHY_MAX_COUNT) {
      return validationProblem(
        requestId,
        `update_place_metadata: hierarchy exceeds ${HIERARCHY_MAX_COUNT} entries`,
      );
    }
    for (let i = 0; i < v.length; i += 1) {
      const e = validateHierarchyEntry(v[i], i);
      if (e) return validationProblem(requestId, `update_place_metadata: ${e}`);
    }
    out.hierarchy = v;
  }

  if ('coordinates' in patch) {
    const v = patch.coordinates;
    const e = validateCoordinates(v);
    if (e) return validationProblem(requestId, `update_place_metadata: ${e}`);
    out.coordinates = v;
  }

  if ('tags' in patch) {
    const v = patch.tags;
    if (!Array.isArray(v)) {
      return validationProblem(requestId, 'update_place_metadata: tags must be an array');
    }
    if (v.length > TAGS_MAX_COUNT) {
      return validationProblem(
        requestId,
        `update_place_metadata: tags exceeds ${TAGS_MAX_COUNT} entries`,
      );
    }
    for (const t of v) {
      if (typeof t !== 'string' || t.length === 0 || t.length > TAG_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `update_place_metadata: each tag must be a non-empty string ≤${TAG_MAX_LENGTH} chars`,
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
        `update_place_metadata: visibility must be one of ${VISIBILITY_VALUES.join(', ')}`,
      );
    }
    out.visibility = v as Visibility;
  }

  if (Object.keys(out).length === 0) {
    return validationProblem(
      requestId,
      'update_place_metadata: frontmatter patch is empty (no editable fields supplied)',
    );
  }
  return out;
}

export const updatePlaceMetadataOperation: OperationDefinition<
  UpdatePlaceMetadataArgs,
  UpdatePlaceMetadataPayload
> = {
  name: 'update_place_metadata',
  description:
    'Update a Place\'s editable metadata fields (display_name, names, hierarchy, coordinates, tags, visibility). Per FR60 the write is staged.',
  argsSchema,
  parseArgs(input, requestId): UpdatePlaceMetadataArgs | ProblemDetails {
    if (!isPlainObject(input)) {
      return validationProblem(requestId, 'update_place_metadata: args must be an object');
    }
    const v = input as Record<string, unknown>;
    const ALLOWED = new Set(['place_id', 'frontmatter']);
    for (const k of Object.keys(v)) {
      if (!ALLOWED.has(k)) {
        return validationProblem(
          requestId,
          `update_place_metadata: unexpected property '${k}' (allowed: place_id, frontmatter)`,
        );
      }
    }
    if (typeof v.place_id !== 'string' || !PLACE_ID_PATTERN.test(v.place_id)) {
      return validationProblem(
        requestId,
        'update_place_metadata: place_id must be a Place ID (PL-<ULID>)',
      );
    }
    const patch = validatePatch(v.frontmatter, requestId);
    if (isProblemDetails(patch)) return patch;
    return { place_id: v.place_id, frontmatter: patch };
  },
  buildPayload(args, ectx: OperationExecutionCtx): UpdatePlaceMetadataPayload {
    return {
      place_id: args.place_id,
      frontmatter: args.frontmatter,
      proposed_by: ectx.provenance,
      proposed_at: ectx.ctx.now(),
    };
  },
  targetEntity(args): string {
    return args.place_id;
  },
  async apply(
    tx: TransactionContext,
    payload: UpdatePlaceMetadataPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const place = await readEntity(ctx.dataRepoRoot, 'place', payload.place_id);
    // Replace-semantics for arrays (form-as-authoritative — Story 3.4 OQ3).
    tx.writeEntity('place', {
      frontmatter: {
        ...place.frontmatter,
        ...(payload.frontmatter as Record<string, unknown>),
        updated: ctx.now(),
        updated_by: { kind: 'human' },
      },
      body: place.body,
    });
  },
};
