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

/** MIME types that never carry EXIF — skip the parse entirely.
 *  Compare against the bare type (strip `; charset=…` style parameters
 *  before lookup, P10 review patch). */
const NO_EXIF_MIME: ReadonlySet<string> = new Set(['application/pdf', 'image/gif']);

/** Reject NUL bytes + ASCII control chars in string fields — these would
 *  break the YAML frontmatter writer or become a stored-XSS vector when the
 *  field is rendered downstream. P1 review patch. */
const CONTROL_CHARS_PATTERN = /[\x00-\x1f]/;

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
  // P1 review patch: reject NUL/control chars to prevent YAML-frontmatter
  // injection and downstream stored-XSS via attacker-controlled camera
  // metadata (`Make` / `Model` flow into the Source markdown verbatim).
  if (CONTROL_CHARS_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function asPositiveInteger(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return Math.trunc(v);
  // P9 review patch: only accept strict decimal digits in the string path.
  // `Number(' 400 ')`, `Number('0x10')`, `Number('1e3')` all coerce to valid
  // numbers but aren't legitimate EXIF ISO values — reject before coercion.
  if (typeof v === 'string' && /^\d+$/.test(v)) {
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
 * exifr returns a JS `Date` when it can disambiguate the timezone (and when
 * it can, the offset is already folded into the Date's epoch time). When it
 * can't disambiguate (EXIF doesn't always carry an explicit offset), it
 * returns the native `"YYYY:MM:DD HH:MM:SS"` string with NO timezone info.
 *
 * P2 review patch: a previous version stamped that bare string with `Z`,
 * silently claiming UTC for what was actually unknown-tz data. Photos shot
 * anywhere except UTC ended up with up-to-±14h skew in the staged frontmatter.
 *
 * The honest choice in the unknown-tz case is to DROP the field rather than
 * lie about its zone. EXIF datetimes that exifr CAN disambiguate (returns
 * Date) still flow through; ISO-shaped strings still flow through. Only the
 * "EXIF native bare string" case is now treated as ambiguous → null.
 */
function asIsoDateTime(v: unknown): string | null {
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return v.toISOString();
  }
  if (typeof v === 'string') {
    // Already ISO-shaped? Trust it if the strict regex passes — exifr
    // delivers this for well-tagged files (e.g. with a SubSec or offset).
    if (ISO_DATE_TIME_PATTERN.test(v)) return v;
    // Bare EXIF-native "YYYY:MM:DD HH:MM:SS" carries no timezone info. We
    // intentionally drop it rather than fabricate a UTC stamp. The user
    // can still set datetime_original explicitly via update_source_metadata
    // if they know the timezone.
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
  // P10 review patch: strip MIME parameters before allow-list comparison.
  // `'image/gif; charset=binary'` would otherwise sneak past the skip list
  // and force a redundant exifr.parse on a GIF.
  const baseType = contentType.split(';')[0]!.trim().toLowerCase();
  if (NO_EXIF_MIME.has(baseType)) return null;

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
