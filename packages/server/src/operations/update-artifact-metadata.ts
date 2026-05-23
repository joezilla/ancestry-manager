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
 *   - P3 / P5 / P7: reject empty patches and whitespace-only display_name / description.
 *   - P6: DateValue boundary validation on every entry-level `from` / `to` / `date`.
 *
 * Story 4.2 extends the whitelist with `custody_chain[]` (entries carry a
 * REL-<ULID> id + entry-level provenance). Story 4.3 extends it with
 * `acquisition_records[]` (ACQ-<ULID> id, optional link to a custody-chain
 * entry via `custody_chain_link`). Both use replace-semantics on the array.
 *
 * Out of scope: photo attachments (future polish).
 */

// Story 14.5 review patch — accept BOTH legacy `A-` and migrated `AR-`.
// Mirrors create-artifact.ts; see that file for the full rationale.
const ARTIFACT_ID_PATTERN = /^(A|AR)-[0-9A-HJKMNP-TV-Z]{26}$/;
const PERSON_ID_PATTERN = /^P-[0-9A-HJKMNP-TV-Z]{26}$/;
const RELATION_ID_PATTERN = /^REL-[0-9A-HJKMNP-TV-Z]{26}$/;
const ACQUISITION_RECORD_ID_PATTERN = /^ACQ-[0-9A-HJKMNP-TV-Z]{26}$/;
const SOURCE_ID_PATTERN = /^S-[0-9A-HJKMNP-TV-Z]{26}$/;
const EVIDENCE_REF_PATTERN = /^S-[0-9A-HJKMNP-TV-Z]{26}#EV-[0-9A-HJKMNP-TV-Z]{26}$/;
const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const DISPLAY_NAME_MAX_LENGTH = 1_000;
const DESCRIPTION_MAX_LENGTH = 10_000;
const ARTIFACT_TYPE_MAX_LENGTH = 200;
const TAGS_MAX_COUNT = 200;
const TAG_MAX_LENGTH = 200;
const CONDITION_NOTES_MAX_LENGTH = 10_000;
const CUSTODY_CHAIN_MAX_COUNT = 200;
const ACQUISITION_RECORDS_MAX_COUNT = 200;
const EVIDENCE_REFS_MAX_COUNT = 50;
const PHOTOS_MAX_COUNT = 50;
const FREEFORM_NAME_MAX_LENGTH = 200;
const BACKSTORY_MAX_LENGTH = 10_000;
const LOCATION_MAX_LENGTH = 500;
const PRICE_MAX_LENGTH = 200;

const CUSTODY_KIND_VALUES = [
  'made-by',
  'owned-by',
  'inherited-by',
  'currently-held-by',
  'loaned-to',
  'lost',
  'sold-to',
  'donated-to',
] as const;
const ACQUISITION_INNER_METHOD_VALUES = [
  'gift',
  'inheritance',
  'purchase',
  'found',
  'made',
  'loan',
  'unknown',
] as const;
const ACQUISITION_RECORD_METHOD_VALUES = [
  'gift',
  'inheritance',
  'purchase',
  'found',
  'loan',
  'commission',
  'unknown',
] as const;
const SURETY_VALUES = ['negligible', 'low', 'medium', 'high', 'certain'] as const;

const EDITABLE_FIELDS = [
  'display_name',
  'description',
  'current_custodian_id',
  'artifact_type',
  'tags',
  'visibility',
  'condition_notes',
  'custody_chain',
  'acquisition_records',
  // Story 12.7 review patch — link a primary photo to the artifact.
  // Mirrors Person.portrait_attachment_id (Story 12.4). The value is the
  // relative basename under `attachments/img/`.
  'attachment_id',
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

// ── DateValue boundary validator (P6 lesson, mirrored from update-place-metadata) ──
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

function validateProvenance(v: unknown, ctx: string): string | null {
  if (!isPlainObject(v)) return `${ctx} must be a Provenance object`;
  const kind = v.kind;
  if (kind === 'human') {
    const allowed = new Set(['kind']);
    for (const k of Object.keys(v)) {
      if (!allowed.has(k)) return `${ctx} unexpected property '${k}' for HumanProvenance`;
    }
    return null;
  }
  if (kind === 'agent') {
    const allowed = new Set(['kind', 'model', 'version', 'prompt_template_id']);
    for (const k of Object.keys(v)) {
      if (!allowed.has(k)) return `${ctx} unexpected property '${k}' for AgentProvenance`;
    }
    for (const f of ['model', 'version', 'prompt_template_id'] as const) {
      if (typeof v[f] !== 'string' || (v[f] as string).length === 0) {
        return `${ctx}.${f} is required for AgentProvenance`;
      }
    }
    return null;
  }
  return `${ctx}.kind must be 'human' or 'agent'`;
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

function validatePhotosRefs(refs: unknown, ctx: string): string | null {
  if (!Array.isArray(refs)) return `${ctx}.photos must be an array`;
  if (refs.length > PHOTOS_MAX_COUNT) {
    return `${ctx}.photos exceeds ${PHOTOS_MAX_COUNT} entries`;
  }
  for (const r of refs) {
    if (typeof r !== 'string' || !SOURCE_ID_PATTERN.test(r)) {
      return `${ctx}.photos each entry must match S-<ULID>`;
    }
  }
  return null;
}

function validateInnerAcquisition(v: unknown, ctx: string): string | null {
  if (!isPlainObject(v)) return `${ctx}.acquisition must be an object`;
  const allowed = new Set(['method', 'from_person_id', 'backstory']);
  for (const k of Object.keys(v)) {
    if (!allowed.has(k)) return `${ctx}.acquisition unexpected property '${k}'`;
  }
  if (v.method !== undefined) {
    if (
      typeof v.method !== 'string' ||
      !(ACQUISITION_INNER_METHOD_VALUES as readonly string[]).includes(v.method)
    ) {
      return `${ctx}.acquisition.method must be one of ${ACQUISITION_INNER_METHOD_VALUES.join(', ')}`;
    }
  }
  if (v.from_person_id !== undefined) {
    if (typeof v.from_person_id !== 'string' || !PERSON_ID_PATTERN.test(v.from_person_id)) {
      return `${ctx}.acquisition.from_person_id must match P-<ULID>`;
    }
  }
  if (v.backstory !== undefined) {
    if (typeof v.backstory !== 'string' || v.backstory.length > BACKSTORY_MAX_LENGTH) {
      return `${ctx}.acquisition.backstory must be a string ≤${BACKSTORY_MAX_LENGTH} chars`;
    }
  }
  return null;
}

function compareDateValuesAsc(a: Record<string, unknown>, b: Record<string, unknown>): number | null {
  // Returns -1 / 0 / 1 if both are comparable date-strings, null when at
  // least one precision can't yield a deterministic ordering (e.g. circa
  // vs exact at the same year). Conservative — only blocks the obvious
  // "from > to" misorderings.
  const av = a.precision === 'between' ? (a.from as string) : (a.value as string);
  const bv = b.precision === 'between' ? (b.from as string) : (b.value as string);
  if (typeof av !== 'string' || typeof bv !== 'string') return null;
  if (av < bv) return -1;
  if (av > bv) return 1;
  return 0;
}

function validateCustodyChainEntry(entry: unknown, idx: number): string | null {
  if (!isPlainObject(entry)) return `custody_chain[${idx}] must be an object`;
  const allowed = new Set([
    'id',
    'kind',
    'person_id',
    'person_name_freeform',
    'from',
    'to',
    'evidence_refs',
    'surety',
    'photos',
    'acquisition',
    'created',
    'created_by',
  ]);
  for (const k of Object.keys(entry)) {
    if (!allowed.has(k)) return `custody_chain[${idx}] unexpected property '${k}'`;
  }
  if (typeof entry.id !== 'string' || !RELATION_ID_PATTERN.test(entry.id)) {
    return `custody_chain[${idx}].id must match REL-<ULID>`;
  }
  if (typeof entry.kind !== 'string' || !(CUSTODY_KIND_VALUES as readonly string[]).includes(entry.kind)) {
    return `custody_chain[${idx}].kind must be one of ${CUSTODY_KIND_VALUES.join(', ')}`;
  }
  if (typeof entry.surety !== 'string' || !(SURETY_VALUES as readonly string[]).includes(entry.surety)) {
    return `custody_chain[${idx}].surety must be one of ${SURETY_VALUES.join(', ')}`;
  }
  if (entry.person_id !== undefined) {
    if (typeof entry.person_id !== 'string' || !PERSON_ID_PATTERN.test(entry.person_id)) {
      return `custody_chain[${idx}].person_id must match P-<ULID>`;
    }
  }
  if (entry.person_name_freeform !== undefined) {
    if (
      typeof entry.person_name_freeform !== 'string' ||
      entry.person_name_freeform.length === 0 ||
      entry.person_name_freeform.length > FREEFORM_NAME_MAX_LENGTH
    ) {
      return `custody_chain[${idx}].person_name_freeform must be a non-empty string ≤${FREEFORM_NAME_MAX_LENGTH} chars`;
    }
    // P7 lesson by analogy — reject whitespace-only freeform names.
    if (entry.person_name_freeform.trim().length === 0) {
      return `custody_chain[${idx}].person_name_freeform must contain non-whitespace characters`;
    }
  }
  if (entry.from !== undefined) {
    if (!isPlainObject(entry.from)) return `custody_chain[${idx}].from must be a DateValue object`;
    const e = validateDateValueAtBoundary(entry.from);
    if (e) return `custody_chain[${idx}].from — ${e}`;
  }
  if (entry.to !== undefined) {
    if (!isPlainObject(entry.to)) return `custody_chain[${idx}].to must be a DateValue object`;
    const e = validateDateValueAtBoundary(entry.to);
    if (e) return `custody_chain[${idx}].to — ${e}`;
  }
  // currently-held-by represents the ongoing custodian — schema description
  // forbids a `to` date here. Enforce at the boundary.
  if (entry.kind === 'currently-held-by' && entry.to !== undefined) {
    return `custody_chain[${idx}] currently-held-by entries must not have a 'to' date (use a different kind once the custody ends)`;
  }
  // Cross-field check: `from` must be ≤ `to` when both are present and
  // comparable. Conservative — only fires on obviously inverted pairs.
  if (isPlainObject(entry.from) && isPlainObject(entry.to)) {
    const cmp = compareDateValuesAsc(entry.from, entry.to);
    if (cmp === 1) {
      return `custody_chain[${idx}].from must be ≤ to`;
    }
  }
  if (entry.evidence_refs !== undefined) {
    const e = validateEvidenceRefs(entry.evidence_refs, `custody_chain[${idx}]`);
    if (e) return e;
  }
  if (entry.photos !== undefined) {
    const e = validatePhotosRefs(entry.photos, `custody_chain[${idx}]`);
    if (e) return e;
  }
  if (entry.acquisition !== undefined) {
    const e = validateInnerAcquisition(entry.acquisition, `custody_chain[${idx}]`);
    if (e) return e;
  }
  if (typeof entry.created !== 'string' || !ISO_DATE_TIME_PATTERN.test(entry.created)) {
    return `custody_chain[${idx}].created must be an ISO 8601 UTC date-time`;
  }
  const provErr = validateProvenance(entry.created_by, `custody_chain[${idx}].created_by`);
  if (provErr) return provErr;
  return null;
}

function validateAcquisitionRecordEntry(entry: unknown, idx: number): string | null {
  if (!isPlainObject(entry)) return `acquisition_records[${idx}] must be an object`;
  const allowed = new Set([
    'id',
    'method',
    'from_person_id',
    'date',
    'location',
    'price',
    'backstory',
    'custody_chain_link',
    'created',
    'created_by',
  ]);
  for (const k of Object.keys(entry)) {
    if (!allowed.has(k)) return `acquisition_records[${idx}] unexpected property '${k}'`;
  }
  if (typeof entry.id !== 'string' || !ACQUISITION_RECORD_ID_PATTERN.test(entry.id)) {
    return `acquisition_records[${idx}].id must match ACQ-<ULID>`;
  }
  if (
    typeof entry.method !== 'string' ||
    !(ACQUISITION_RECORD_METHOD_VALUES as readonly string[]).includes(entry.method)
  ) {
    return `acquisition_records[${idx}].method must be one of ${ACQUISITION_RECORD_METHOD_VALUES.join(', ')}`;
  }
  if (entry.from_person_id !== undefined) {
    if (typeof entry.from_person_id !== 'string' || !PERSON_ID_PATTERN.test(entry.from_person_id)) {
      return `acquisition_records[${idx}].from_person_id must match P-<ULID>`;
    }
  }
  if (entry.date !== undefined) {
    if (!isPlainObject(entry.date)) return `acquisition_records[${idx}].date must be a DateValue object`;
    const e = validateDateValueAtBoundary(entry.date);
    if (e) return `acquisition_records[${idx}].date — ${e}`;
  }
  if (entry.location !== undefined) {
    if (typeof entry.location !== 'string' || entry.location.length > LOCATION_MAX_LENGTH) {
      return `acquisition_records[${idx}].location must be a string ≤${LOCATION_MAX_LENGTH} chars`;
    }
  }
  if (entry.price !== undefined) {
    if (typeof entry.price !== 'string' || entry.price.length > PRICE_MAX_LENGTH) {
      return `acquisition_records[${idx}].price must be a string ≤${PRICE_MAX_LENGTH} chars`;
    }
  }
  if (entry.backstory !== undefined) {
    if (typeof entry.backstory !== 'string' || entry.backstory.length > BACKSTORY_MAX_LENGTH) {
      return `acquisition_records[${idx}].backstory must be a string ≤${BACKSTORY_MAX_LENGTH} chars`;
    }
  }
  if (entry.custody_chain_link !== undefined) {
    if (
      typeof entry.custody_chain_link !== 'string' ||
      !RELATION_ID_PATTERN.test(entry.custody_chain_link)
    ) {
      return `acquisition_records[${idx}].custody_chain_link must match REL-<ULID>`;
    }
  }
  if (typeof entry.created !== 'string' || !ISO_DATE_TIME_PATTERN.test(entry.created)) {
    return `acquisition_records[${idx}].created must be an ISO 8601 UTC date-time`;
  }
  const provErr = validateProvenance(entry.created_by, `acquisition_records[${idx}].created_by`);
  if (provErr) return provErr;
  return null;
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

  // Story 12.7 review patch — `attachment_id` is the relative basename
  // under `attachments/img/` (e.g., `01HX2YZ3AB04-photo.jpg`). Reject
  // anything with a slash so callers can't smuggle a path outside the
  // attachments dir. Length cap matches Person.portrait_attachment_id.
  if ('attachment_id' in patch) {
    const v = patch.attachment_id;
    if (typeof v !== 'string' || v.length === 0 || v.length > 255 || v.includes('/') || v.includes('\\')) {
      return validationProblem(
        requestId,
        'update_artifact_metadata: attachment_id must be a non-empty basename (no slashes) ≤255 chars',
      );
    }
    out.attachment_id = v;
  }

  if ('custody_chain' in patch) {
    const v = patch.custody_chain;
    if (!Array.isArray(v)) {
      return validationProblem(
        requestId,
        'update_artifact_metadata: custody_chain must be an array',
      );
    }
    if (v.length > CUSTODY_CHAIN_MAX_COUNT) {
      return validationProblem(
        requestId,
        `update_artifact_metadata: custody_chain exceeds ${CUSTODY_CHAIN_MAX_COUNT} entries`,
      );
    }
    const seenIds = new Set<string>();
    for (let i = 0; i < v.length; i += 1) {
      const e = validateCustodyChainEntry(v[i], i);
      if (e) return validationProblem(requestId, `update_artifact_metadata: ${e}`);
      const entryId = (v[i] as Record<string, unknown>).id as string;
      if (seenIds.has(entryId)) {
        return validationProblem(
          requestId,
          `update_artifact_metadata: custody_chain[${i}].id '${entryId}' is duplicated within the array`,
        );
      }
      seenIds.add(entryId);
    }
    out.custody_chain = v;
  }

  if ('acquisition_records' in patch) {
    const v = patch.acquisition_records;
    if (!Array.isArray(v)) {
      return validationProblem(
        requestId,
        'update_artifact_metadata: acquisition_records must be an array',
      );
    }
    if (v.length > ACQUISITION_RECORDS_MAX_COUNT) {
      return validationProblem(
        requestId,
        `update_artifact_metadata: acquisition_records exceeds ${ACQUISITION_RECORDS_MAX_COUNT} entries`,
      );
    }
    const seenIds = new Set<string>();
    for (let i = 0; i < v.length; i += 1) {
      const e = validateAcquisitionRecordEntry(v[i], i);
      if (e) return validationProblem(requestId, `update_artifact_metadata: ${e}`);
      const entryId = (v[i] as Record<string, unknown>).id as string;
      if (seenIds.has(entryId)) {
        return validationProblem(
          requestId,
          `update_artifact_metadata: acquisition_records[${i}].id '${entryId}' is duplicated within the array`,
        );
      }
      seenIds.add(entryId);
    }
    // Within-patch referential integrity for `custody_chain_link`. When the
    // same patch also supplies `custody_chain`, every link must resolve to a
    // REL id in that chain. We can't reach the existing artifact here (no
    // ctx in parseArgs), so cross-patch link integrity is checked at apply
    // time in a future iteration; today we catch the most common case where
    // the SPA sends both arrays together.
    if (Array.isArray(out.custody_chain)) {
      const chainIds = new Set<string>(
        (out.custody_chain as Record<string, unknown>[]).map((c) => c.id as string),
      );
      for (let i = 0; i < v.length; i += 1) {
        const link = (v[i] as Record<string, unknown>).custody_chain_link as
          | string
          | undefined;
        if (link && !chainIds.has(link)) {
          return validationProblem(
            requestId,
            `update_artifact_metadata: acquisition_records[${i}].custody_chain_link '${link}' does not resolve to any custody_chain entry in this patch`,
          );
        }
      }
    }
    out.acquisition_records = v;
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
    'Update an Artifact\'s editable metadata fields (display_name, description, current_custodian_id, artifact_type, tags, visibility, condition_notes, custody_chain, acquisition_records). Per FR60 the write is staged.',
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
