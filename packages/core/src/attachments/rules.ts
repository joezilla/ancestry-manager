/**
 * Per-kind validation rules for Attachment entities (Story 13.1).
 *
 * Single authoritative table — imported by:
 *   - Server upload route (`packages/server/src/routes/upload-attachment.ts`)
 *     for content-type sniff + size cap enforcement (Story 13.3).
 *   - Server `create_attachment` operation (Story 13.4) for entity-shape
 *     validation cross-checks.
 *   - Web modals (`packages/web/src/features/person/modals/*`) for
 *     client-side `<input accept>` + size pre-check (Story 13.7 + 14.5).
 *   - Data migration (Story 13.2) for legacy-field-to-Attachment translation.
 *
 * Values mirror the table in
 * `_bmad-output/planning-artifacts/architecture.md` § "Attachment entity &
 *  multi-format file storage." If that table changes, both must update.
 */

const MB = 1024 * 1024;

export type AttachmentKind = 'img' | 'doc' | 'audio' | 'video' | 'text' | 'gedcom' | 'bin';

export interface KindRule {
  /** MIME types accepted by this kind (lowercase). */
  readonly mimes: readonly string[];
  /** Soft warning threshold in bytes — UI shows "large file" notice. */
  readonly practical_max: number;
  /** Hard rejection threshold in bytes — upload route returns 415/413. */
  readonly hard_max: number;
  /** Filename extensions accepted by this kind (lowercase, leading dot). Empty for 'bin' (any extension). */
  readonly exts: readonly string[];
}

export const KIND_RULES: { readonly [K in AttachmentKind]: KindRule } = {
  img: {
    mimes: [
      'image/jpeg',
      'image/png',
      'image/heic',
      'image/heif',
      'image/tiff',
      'image/webp',
    ],
    practical_max: 25 * MB,
    hard_max: 50 * MB,
    exts: ['.jpg', '.jpeg', '.png', '.heic', '.heif', '.tif', '.tiff', '.webp'],
  },
  doc: {
    mimes: ['application/pdf'],
    practical_max: 25 * MB,
    hard_max: 100 * MB,
    exts: ['.pdf'],
  },
  audio: {
    mimes: ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/ogg'],
    practical_max: 50 * MB,
    hard_max: 200 * MB,
    exts: ['.mp3', '.wav', '.m4a', '.ogg'],
  },
  video: {
    mimes: ['video/mp4', 'video/webm', 'video/quicktime'],
    practical_max: 200 * MB,
    hard_max: 500 * MB,
    exts: ['.mp4', '.webm', '.mov'],
  },
  text: {
    mimes: ['text/plain', 'text/markdown', 'application/x-subrip'],
    practical_max: 5 * MB,
    hard_max: 25 * MB,
    exts: ['.txt', '.md', '.srt'],
  },
  gedcom: {
    mimes: [
      'text/vnd.familysearch.gedcom',
      'application/gedcom+zip',
      'application/zip',
    ],
    practical_max: 25 * MB,
    hard_max: 100 * MB,
    exts: ['.ged', '.gedcom', '.gdz'],
  },
  bin: {
    mimes: ['application/octet-stream'],
    practical_max: 25 * MB,
    hard_max: 100 * MB,
    exts: [],
  },
} as const;

/** All recognized AttachmentKind values, in canonical order. */
export const ATTACHMENT_KINDS = ['img', 'doc', 'audio', 'video', 'text', 'gedcom', 'bin'] as const satisfies readonly AttachmentKind[];

/** True if `kind` is a valid AttachmentKind. */
export function isAttachmentKind(value: string): value is AttachmentKind {
  return (ATTACHMENT_KINDS as readonly string[]).includes(value);
}

/**
 * True if `mime` is in the allowlist for `kind`. Case-insensitive.
 * RFC 6838 MIME parameters (e.g., `text/plain; charset=utf-8`) are stripped
 * before the allowlist lookup — real-world `Content-Type` headers and
 * `file-type` outputs may include them.
 */
export function isAllowedMime(kind: AttachmentKind, mime: string): boolean {
  // Strip any parameters (everything after the first ';') and trim whitespace.
  const normalized = mime.split(';', 1)[0]!.trim().toLowerCase();
  return KIND_RULES[kind].mimes.includes(normalized);
}

/**
 * True if `ext` is in the allowlist for `kind`. Case-insensitive; leading dot required.
 *
 * **`bin` is the generic-binary fallback kind: this function returns `true` for ANY input
 * (including empty string, paths, garbage) when `kind === 'bin'`.** Callers MUST sanitize
 * the extension input separately before treating it as a filename suffix; this function
 * does not validate `ext` as a safe filesystem token. The convention exists because
 * `bin` files are operationally "untyped" — we don't know what extensions they should
 * carry, so we allow any. The upload route's path-traversal defense and `local_path`
 * regex enforce the security boundary, not this function.
 */
export function isAllowedExt(kind: AttachmentKind, ext: string): boolean {
  if (kind === 'bin') return true;
  const normalized = ext.toLowerCase();
  return KIND_RULES[kind].exts.includes(normalized);
}

/** Returns `{practical, hard}` size-cap thresholds in bytes. */
export function maxSizeFor(kind: AttachmentKind): { practical: number; hard: number } {
  return {
    practical: KIND_RULES[kind].practical_max,
    hard: KIND_RULES[kind].hard_max,
  };
}

/**
 * Reverse lookup: find the AttachmentKind whose MIME allowlist contains `mime`,
 * or `null` if the MIME is not in any kind's allowlist. Used by the upload route
 * to classify a detected MIME into its destination subdirectory (Story 13.3).
 *
 * If a MIME appears in multiple kinds' allowlists (shouldn't happen with the
 * current table, but defensively), returns the first match by canonical kind
 * order: img → doc → audio → video → text → gedcom → bin.
 */
export function kindForMime(mime: string): AttachmentKind | null {
  // Mirror isAllowedMime's normalization: strip RFC 6838 parameters + trim.
  const normalized = mime.split(';', 1)[0]!.trim().toLowerCase();
  for (const kind of ATTACHMENT_KINDS) {
    if (KIND_RULES[kind].mimes.includes(normalized)) {
      return kind;
    }
  }
  return null;
}
