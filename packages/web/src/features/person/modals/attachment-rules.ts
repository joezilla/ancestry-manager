/**
 * Story 13.7 — web-side mirror of `@ancestry-manager/core`'s
 * `attachments/rules.ts` table.
 *
 * The web package's runtime dependency graph is `schema ← web` only; we
 * deliberately do NOT import from `@ancestry-manager/core` at runtime
 * (see `packages/web/src/api/sse.ts` and
 * `packages/web/src/features/export/format-fidelity-summary.ts` for prior
 * art on this pattern). A first attempt at Story 13.7 added `core` as a
 * workspace dep just for `KIND_RULES`, which broke the Vite build because
 * `core`'s package barrel re-exports `canonical-store/read.ts` (Node-only
 * `fs/promises`).
 *
 * Instead, we mirror only the fields the modal actually consumes:
 * `mimes`, `exts`, and `hard_max` per kind. `practical_max` is server-side
 * (upload-route soft warning) and not needed in the SPA.
 *
 * Structural parity is enforced by `attachment-rules.test.ts`, which imports
 * from `@ancestry-manager/core` at TEST TIME ONLY (test files are excluded
 * from the production bundle via `tsconfig.app.json`'s exclude). Any drift
 * in field values, ordering, or kind set fails the test.
 */

const MB = 1024 * 1024;

export type AttachmentKind = 'img' | 'doc' | 'audio' | 'video' | 'text' | 'gedcom' | 'bin';

export interface KindRule {
  /** MIME types accepted by this kind (lowercase). */
  readonly mimes: readonly string[];
  /** Hard rejection threshold in bytes — upload route returns 415/413. */
  readonly hard_max: number;
  /** Filename extensions accepted by this kind (lowercase, leading dot). Empty for 'bin'. */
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
    hard_max: 50 * MB,
    exts: ['.jpg', '.jpeg', '.png', '.heic', '.heif', '.tif', '.tiff', '.webp'],
  },
  doc: {
    mimes: ['application/pdf'],
    hard_max: 100 * MB,
    exts: ['.pdf'],
  },
  audio: {
    mimes: ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/ogg'],
    hard_max: 200 * MB,
    exts: ['.mp3', '.wav', '.m4a', '.ogg'],
  },
  video: {
    mimes: ['video/mp4', 'video/webm', 'video/quicktime'],
    hard_max: 500 * MB,
    exts: ['.mp4', '.webm', '.mov'],
  },
  text: {
    mimes: ['text/plain', 'text/markdown', 'application/x-subrip'],
    hard_max: 25 * MB,
    exts: ['.txt', '.md', '.srt'],
  },
  gedcom: {
    mimes: [
      'text/vnd.familysearch.gedcom',
      'application/gedcom+zip',
      'application/zip',
    ],
    hard_max: 100 * MB,
    exts: ['.ged', '.gedcom', '.gdz'],
  },
  bin: {
    mimes: ['application/octet-stream'],
    hard_max: 100 * MB,
    exts: [],
  },
} as const;

/** Canonical kind order — drives MIME → kind reverse-lookup tie-breaking. */
const ATTACHMENT_KINDS = ['img', 'doc', 'audio', 'video', 'text', 'gedcom', 'bin'] as const satisfies readonly AttachmentKind[];

/**
 * Reverse lookup: find the AttachmentKind whose MIME allowlist contains `mime`,
 * or `null` if no kind matches. Mirrors `core/attachments/rules.ts:kindForMime`.
 *
 * Strips RFC 6838 parameters (`text/plain; charset=utf-8` → `text/plain`) before
 * the allowlist lookup; case-insensitive. First-match-wins by `ATTACHMENT_KINDS`
 * order (no overlaps in the current table).
 */
export function kindForMime(mime: string): AttachmentKind | null {
  const normalized = mime.split(';', 1)[0]!.trim().toLowerCase();
  for (const kind of ATTACHMENT_KINDS) {
    if (KIND_RULES[kind].mimes.includes(normalized)) return kind;
  }
  return null;
}
