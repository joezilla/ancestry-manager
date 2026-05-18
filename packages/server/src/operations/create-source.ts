import {
  newFrontmatterBase,
  newSourceId,
  type TransactionContext,
} from '@ancestry-manager/core';
import { validationProblem, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type {
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
import { EXIF_MAX_JSON_BYTES, type ExifPayload } from '../routes/exif.js';

export interface CreateSourceArgs {
  title?: string;
  source_type?: string;
  author?: string;
  external_image_url?: string;
  image_local_path?: string;
  ancestry_source_id?: string;
  /** Story 6.2 — EXIF block extracted server-side at inbox ingest time. */
  exif?: ExifPayload;
  /** Story 6.3 — tags applied at create time (set by the bulk-tag flow). */
  tags?: string[];
  /**
   * Story 12.7 review patch — client-minted `S-<ULID>` for post-save
   * navigation + cross-op linkage (e.g., SourceUploadModal's chained
   * createEvidence references this id as `target_source_id`). When
   * omitted, the server mints one. Matches Story 4.1's `artifact_id`
   * pattern on createArtifact.
   */
  source_id?: string;
}

export interface CreateSourcePayload {
  source_id: string;
  title?: string;
  source_type?: string;
  author?: string;
  external_image_url?: string;
  image_local_path?: string;
  ancestry_source_id?: string;
  exif?: ExifPayload;
  tags?: string[];
  created_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  created_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1 },
    source_type: { type: 'string', minLength: 1 },
    author: { type: 'string', minLength: 1 },
    external_image_url: { type: 'string', format: 'uri' },
    image_local_path: { type: 'string', minLength: 1 },
    ancestry_source_id: { type: 'string', minLength: 1 },
    source_id: { type: 'string', pattern: '^S-[0-9A-HJKMNP-TV-Z]{26}$' },
    // Story 6.2 — EXIF sub-object. additionalProperties: true mirrors
    // source.schema.json's `exif:` sub-object for forward compatibility.
    exif: { type: 'object', additionalProperties: true },
    // Story 6.3 — tags applied at create time. Validated for shape +
    // size at parseArgs; persisted to frontmatter on apply.
    tags: {
      type: 'array',
      items: { type: 'string', minLength: 1, maxLength: 200 },
      maxItems: 200,
    },
  },
  additionalProperties: false,
};

const TAG_MAX_LENGTH = 200;
const TAGS_MAX_COUNT = 200;

/**
 * Story 6.3 — shared tags-array validator used by both `create_source` and
 * `update_staged_payload`. Reject empty/oversized strings, control chars
 * (P1 lesson from Story 6.2 review — YAML injection surface), and duplicates.
 * Returns null on success, an error message string on failure.
 */
export function validateTagsArray(input: unknown): string | null {
  if (!Array.isArray(input)) return 'tags must be an array';
  if (input.length > TAGS_MAX_COUNT) {
    return `tags exceeds ${TAGS_MAX_COUNT} entries`;
  }
  const seen = new Set<string>();
  for (let i = 0; i < input.length; i += 1) {
    const t = input[i];
    if (typeof t !== 'string' || t.length === 0 || t.length > TAG_MAX_LENGTH) {
      return `tags[${i}] must be a non-empty string ≤${TAG_MAX_LENGTH} chars`;
    }
    if (CONTROL_CHARS_PATTERN.test(t)) {
      return `tags[${i}] must not contain NUL or control characters`;
    }
    if (seen.has(t)) {
      return `tags[${i}] '${t}' is duplicated within the array`;
    }
    seen.add(t);
  }
  return null;
}

const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const STRING_FIELD_MAX = 200;
const CONTROL_CHARS_PATTERN = /[\x00-\x1f]/;
const RESERVED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Validate the `exif` block at the create_source boundary. Mirrors the
 * shape produced by `routes/exif.ts:readExifSafe` but treats input as
 * untrusted (the caller MAY be an AI peer or external client, not our
 * server-side extractor).
 *
 * Returns null on success, a problem-detail message string on failure.
 */
function validateExif(input: unknown): string | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return 'exif must be an object';
  }
  const v = input as Record<string, unknown>;
  // P4 review patch: reject prototype-pollution and reserved keys before
  // anything else. `additionalProperties: true` would otherwise let these
  // through (Object.keys returns enumerable own keys, including __proto__
  // when explicitly set with `{ '__proto__': … }`).
  for (const k of Object.keys(v)) {
    if (RESERVED_KEYS.has(k)) {
      return `exif must not contain reserved key '${k}'`;
    }
  }
  // P3 + P7 review patches: cap total size by BYTES (not UTF-16 code units),
  // and protect the validator against throwing getters / BigInt by wrapping
  // the serialize step in try/catch.
  let serialized: string;
  try {
    serialized = JSON.stringify(input);
  } catch {
    return 'exif is not JSON-serializable';
  }
  if (Buffer.byteLength(serialized, 'utf8') > EXIF_MAX_JSON_BYTES) {
    return `exif JSON-serialized size exceeds ${EXIF_MAX_JSON_BYTES} bytes`;
  }
  // P8 review patch: GPS coords must be paired-or-none. The server-side
  // extractor enforces this; the validator must too, or a malicious client
  // could persist a half-pair that the extractor would never produce.
  const hasLat = v.gps_latitude !== undefined;
  const hasLon = v.gps_longitude !== undefined;
  if (hasLat !== hasLon) {
    return 'exif.gps_latitude and gps_longitude must be supplied together (or neither)';
  }
  if (v.datetime_original !== undefined) {
    if (
      typeof v.datetime_original !== 'string' ||
      !ISO_DATE_TIME_PATTERN.test(v.datetime_original)
    ) {
      return 'exif.datetime_original must be an ISO 8601 UTC date-time';
    }
    // P5 review patch: regex shape isn't enough — '2024-02-30T...' and
    // '2024-13-01T...' both pass it but aren't real dates. Round-trip
    // through Date.parse + .toISOString() to confirm. Strip fractional
    // seconds from the comparison since toISOString always emits .000.
    const parsed = new Date(v.datetime_original);
    if (Number.isNaN(parsed.getTime())) {
      return 'exif.datetime_original is not a real calendar date-time';
    }
    // Normalize the input's fractional-second padding so the round-trip
    // compare doesn't trip on ".123" vs ".123000" formatting.
    const normalized = v.datetime_original.replace(/(\.\d{1,3})?Z$/, (m) => {
      if (!m || m === 'Z') return '.000Z';
      const fs = m.slice(1, -1).padEnd(3, '0');
      return `.${fs}Z`;
    });
    if (parsed.toISOString() !== normalized) {
      return 'exif.datetime_original is not a real calendar date-time';
    }
  }
  if (v.gps_latitude !== undefined) {
    if (
      typeof v.gps_latitude !== 'number' ||
      !Number.isFinite(v.gps_latitude) ||
      v.gps_latitude < -90 ||
      v.gps_latitude > 90
    ) {
      return 'exif.gps_latitude must be a finite number in [-90, 90]';
    }
  }
  if (v.gps_longitude !== undefined) {
    if (
      typeof v.gps_longitude !== 'number' ||
      !Number.isFinite(v.gps_longitude) ||
      v.gps_longitude < -180 ||
      v.gps_longitude > 180
    ) {
      return 'exif.gps_longitude must be a finite number in [-180, 180]';
    }
  }
  if (v.make !== undefined) {
    if (typeof v.make !== 'string' || v.make.length === 0 || v.make.length > STRING_FIELD_MAX) {
      return `exif.make must be a non-empty string ≤${STRING_FIELD_MAX} chars`;
    }
    // P1 review patch: reject control chars to prevent YAML-frontmatter
    // injection / stored XSS.
    if (CONTROL_CHARS_PATTERN.test(v.make)) {
      return 'exif.make must not contain NUL or control characters';
    }
  }
  if (v.model !== undefined) {
    if (typeof v.model !== 'string' || v.model.length === 0 || v.model.length > STRING_FIELD_MAX) {
      return `exif.model must be a non-empty string ≤${STRING_FIELD_MAX} chars`;
    }
    if (CONTROL_CHARS_PATTERN.test(v.model)) {
      return 'exif.model must not contain NUL or control characters';
    }
  }
  if (v.iso_speed !== undefined) {
    // P6 review patch: 0 is physically meaningless (ISO 0 = no sensitivity).
    if (
      typeof v.iso_speed !== 'number' ||
      !Number.isInteger(v.iso_speed) ||
      v.iso_speed <= 0
    ) {
      return 'exif.iso_speed must be a positive integer';
    }
  }
  if (v.focal_length_mm !== undefined) {
    // P6 review patch: 0 mm is a pinhole, not a real lens.
    if (
      typeof v.focal_length_mm !== 'number' ||
      !Number.isFinite(v.focal_length_mm) ||
      v.focal_length_mm <= 0
    ) {
      return 'exif.focal_length_mm must be a positive finite number';
    }
  }
  return null;
}

export const createSourceOperation: OperationDefinition<CreateSourceArgs, CreateSourcePayload> = {
  name: 'create_source',
  description: 'Propose a new Source entity (image, document, citation).',
  argsSchema,
  parseArgs(input, requestId): CreateSourceArgs | ProblemDetails {
    if (!input || typeof input !== 'object') {
      return validationProblem(requestId, 'create_source: args must be an object');
    }
    const v = input as Record<string, unknown>;
    const out: CreateSourceArgs = {};
    if (v.title !== undefined) {
      if (typeof v.title !== 'string' || v.title.length === 0) {
        return validationProblem(requestId, 'create_source: title must be a non-empty string');
      }
      out.title = v.title;
    }
    if (v.source_type !== undefined) {
      if (typeof v.source_type !== 'string') {
        return validationProblem(requestId, 'create_source: source_type must be a string');
      }
      out.source_type = v.source_type;
    }
    if (v.author !== undefined) {
      if (typeof v.author !== 'string') {
        return validationProblem(requestId, 'create_source: author must be a string');
      }
      out.author = v.author;
    }
    if (v.external_image_url !== undefined) {
      if (typeof v.external_image_url !== 'string') {
        return validationProblem(requestId, 'create_source: external_image_url must be a string');
      }
      out.external_image_url = v.external_image_url;
    }
    if (v.image_local_path !== undefined) {
      if (typeof v.image_local_path !== 'string') {
        return validationProblem(requestId, 'create_source: image_local_path must be a string');
      }
      out.image_local_path = v.image_local_path;
    }
    if (v.ancestry_source_id !== undefined) {
      if (typeof v.ancestry_source_id !== 'string') {
        return validationProblem(requestId, 'create_source: ancestry_source_id must be a string');
      }
      out.ancestry_source_id = v.ancestry_source_id;
    }
    if (v.exif !== undefined) {
      const exifErr = validateExif(v.exif);
      if (exifErr !== null) {
        return validationProblem(requestId, `create_source: ${exifErr}`);
      }
      out.exif = v.exif as ExifPayload;
    }
    if (v.tags !== undefined) {
      const tagsErr = validateTagsArray(v.tags);
      if (tagsErr !== null) {
        return validationProblem(requestId, `create_source: ${tagsErr}`);
      }
      out.tags = v.tags as string[];
    }
    if (v.source_id !== undefined) {
      if (typeof v.source_id !== 'string' || !/^S-[0-9A-HJKMNP-TV-Z]{26}$/.test(v.source_id)) {
        return validationProblem(
          requestId,
          'create_source: source_id must match S-<ULID> when supplied',
        );
      }
      out.source_id = v.source_id;
    }
    return out;
  },
  buildPayload(args, ectx: OperationExecutionCtx): CreateSourcePayload {
    return {
      source_id: args.source_id ?? newSourceId(),
      ...(args.title !== undefined ? { title: args.title } : {}),
      ...(args.source_type !== undefined ? { source_type: args.source_type } : {}),
      ...(args.author !== undefined ? { author: args.author } : {}),
      ...(args.external_image_url !== undefined
        ? { external_image_url: args.external_image_url }
        : {}),
      ...(args.image_local_path !== undefined
        ? { image_local_path: args.image_local_path }
        : {}),
      ...(args.ancestry_source_id !== undefined
        ? { ancestry_source_id: args.ancestry_source_id }
        : {}),
      // P12 review patch: shallow-clone so a future caller-side mutation of
      // the args object can't alias the staged payload.
      ...(args.exif !== undefined ? { exif: { ...args.exif } } : {}),
      ...(args.tags !== undefined ? { tags: [...args.tags] } : {}),
      created_by: ectx.provenance,
      created_at: ectx.ctx.now(),
    };
  },
  targetEntity(): string | null {
    // create_source creates a new entity; no pre-existing target.
    return null;
  },
  apply(tx: TransactionContext, payload: CreateSourcePayload, ctx: ServerContext): void {
    const fm = newFrontmatterBase({
      id: payload.source_id,
      type: 'source',
      schemaVersion: 1,
      now: ctx.now(),
      by: payload.created_by,
    });
    tx.writeEntity('source', {
      frontmatter: {
        ...fm,
        ...(payload.title !== undefined ? { title: payload.title } : {}),
        ...(payload.source_type !== undefined ? { source_type: payload.source_type } : {}),
        ...(payload.author !== undefined ? { author: payload.author } : {}),
        ...(payload.external_image_url !== undefined
          ? { external_image_url: payload.external_image_url }
          : {}),
        ...(payload.image_local_path !== undefined
          ? { image_local_path: payload.image_local_path }
          : {}),
        ...(payload.ancestry_source_id !== undefined
          ? { ancestry_source_id: payload.ancestry_source_id }
          : {}),
        ...(payload.exif !== undefined ? { exif: payload.exif } : {}),
        ...(payload.tags !== undefined ? { tags: payload.tags } : {}),
      },
      body: payload.title ? `# ${payload.title}\n` : '',
    });
  },
};
