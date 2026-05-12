import exifr from 'exifr';
import type { Logger } from 'pino';

/**
 * Story 6.2 — EXIF reader.
 *
 * Reads a small set of allow-listed EXIF tags from a file on disk and
 * returns them in the snake_case shape that `source.schema.json` defines
 * on its `exif:` sub-object.
 *
 * Best-effort: any parse error, malformed segment, or unsupported format
 * returns `null` (the caller then omits the `exif` field from the upload
 * response). Per AC7: EXIF parse must never fail the upload.
 *
 * Conditional-spread pattern: missing fields are absent, not undefined-
 * valued. Required so that JSON.stringify of the payload doesn't drop keys
 * silently and the wire shape matches the in-memory shape (Story 4.x +
 * 6.1 lesson).
 */

export interface ExifPayload {
  datetime_original?: string;
  gps_latitude?: number;
  gps_longitude?: number;
  make?: string;
  model?: string;
  iso_speed?: number;
  focal_length_mm?: number;
}

/** MIME types that never carry EXIF — skip the parse entirely. */
const NO_EXIF_MIME: ReadonlySet<string> = new Set(['application/pdf', 'image/gif']);

/**
 * Cap on the JSON-serialized length of the assembled `exif` object. Our
 * own emitter (this file) can never exceed ~150 bytes for the allow-listed
 * fields, but downstream `create_source` validation re-uses the same cap as
 * a defense against an adversarial AI peer or HTTP client trying to land a
 * large payload in the frontmatter. Documented in story open-question 3.
 */
export const EXIF_MAX_JSON_BYTES = 4096;

const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

const TAG_PICK = [
  'DateTimeOriginal',
  'GPSLatitude',
  'GPSLongitude',
  'Make',
  'Model',
  'ISO',
  'ISOSpeedRatings',
  'FocalLength',
] as const;

const STRING_MAX_LENGTH = 200;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function asNonEmptyString(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  if (trimmed.length === 0 || trimmed.length > STRING_MAX_LENGTH) return null;
  return trimmed;
}

function asPositiveInteger(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return Math.trunc(v);
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) return Math.trunc(n);
  }
  return null;
}

function asPositiveNumber(v: unknown): number | null {
  if (isFiniteNumber(v) && v >= 0) return v;
  return null;
}

/**
 * Convert an exifr `DateTimeOriginal` to a strict ISO 8601 UTC string.
 *
 * exifr usually returns a JS `Date` for this tag. If the camera's clock had
 * a UTC offset, that's already folded in. If exifr couldn't disambiguate
 * the timezone it returns a string in EXIF's native "YYYY:MM:DD HH:MM:SS"
 * format — in that case we treat it as local time (cannot do better) and
 * convert to ISO.
 */
function asIsoDateTime(v: unknown): string | null {
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return v.toISOString();
  }
  if (typeof v === 'string') {
    // EXIF native format: YYYY:MM:DD HH:MM:SS
    const m = v.match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
    if (m) {
      const [, y, mo, d, h, mi, s] = m;
      const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
      if (Number.isNaN(date.getTime())) return null;
      return date.toISOString();
    }
    // Already ISO-shaped? Trust it if the strict regex passes.
    if (ISO_DATE_TIME_PATTERN.test(v)) return v;
  }
  return null;
}

function asLatitude(v: unknown): number | null {
  if (isFiniteNumber(v) && v >= -90 && v <= 90) return v;
  return null;
}

function asLongitude(v: unknown): number | null {
  if (isFiniteNumber(v) && v >= -180 && v <= 180) return v;
  return null;
}

/**
 * Read EXIF tags from an image on disk. Returns `null` if the file format
 * doesn't carry EXIF, if parsing fails, or if every tag was missing /
 * out of range. Never throws.
 */
export async function readExifSafe(
  absolutePath: string,
  contentType: string,
  logger: Pick<Logger, 'warn'>,
): Promise<ExifPayload | null> {
  if (NO_EXIF_MIME.has(contentType)) return null;

  let raw: Record<string, unknown> | undefined;
  try {
    // exifr returns `undefined` when no EXIF segment is present. `pick`
    // narrows what gets allocated even if more tags exist in the file.
    raw = (await exifr.parse(absolutePath, {
      pick: TAG_PICK as unknown as string[],
    })) as Record<string, unknown> | undefined;
  } catch (err) {
    logger.warn(
      { err, path: absolutePath },
      'exif: parse failed (best-effort, ignoring)',
    );
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;

  const out: ExifPayload = {};

  const dt = asIsoDateTime(raw.DateTimeOriginal);
  if (dt !== null) out.datetime_original = dt;

  // GPS: only include the pair when BOTH coords are valid — a half-pair is
  // useless and would mislead a downstream Place inference.
  const lat = asLatitude(raw.GPSLatitude);
  const lon = asLongitude(raw.GPSLongitude);
  if (lat !== null && lon !== null) {
    out.gps_latitude = lat;
    out.gps_longitude = lon;
  }

  const make = asNonEmptyString(raw.Make);
  if (make !== null) out.make = make;
  const model = asNonEmptyString(raw.Model);
  if (model !== null) out.model = model;

  // exifr surfaces ISO under either `ISO` (newer EXIF) or `ISOSpeedRatings`
  // (older). Prefer ISO; fall back.
  const iso = asPositiveInteger(raw.ISO ?? raw.ISOSpeedRatings);
  if (iso !== null) out.iso_speed = iso;

  const focal = asPositiveNumber(raw.FocalLength);
  if (focal !== null) out.focal_length_mm = focal;

  if (Object.keys(out).length === 0) return null;
  return out;
}
