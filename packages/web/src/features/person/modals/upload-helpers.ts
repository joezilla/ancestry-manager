/**
 * Story 14.5 — shared upload helpers extracted from SourceUploadModal so
 * ArtifactUploadModal can reuse the kind-aware upload pattern without
 * duplicating the per-MIME / per-extension lookup tables.
 *
 * Originally introduced in Story 13.7 inside SourceUploadModal. Story 14.5
 * lifts these into a per-modal-shared module — both modals now import from
 * here; no per-file behavior change for SourceUploadModal.
 */

import { KIND_RULES, kindForMime, type AttachmentKind } from './attachment-rules';

/**
 * `<input accept>` value derived from `KIND_RULES` so the modal advertises
 * every supported MIME without a hardcoded duplicate list. Server validates
 * the actual content via magic-byte sniff (Story 13.3).
 */
export const ACCEPT_ATTR = Object.values(KIND_RULES)
  .flatMap((r) => r.mimes)
  .join(',');

/** Kind-specific icon for the non-image filename preview. */
export const ICON_FOR_KIND: Record<AttachmentKind, string> = {
  img: 'photo', // unused (img uses dataUrl preview), kept for completeness
  doc: 'picture_as_pdf',
  audio: 'audiotrack',
  video: 'videocam',
  text: 'description',
  gedcom: 'style',
  bin: 'insert_drive_file',
};

/** Human-readable kind label for error messages and captions. */
export const KIND_LABEL: Record<AttachmentKind, string> = {
  img: 'image',
  doc: 'PDF / document',
  audio: 'audio',
  video: 'video',
  text: 'text / transcript',
  gedcom: 'GEDCOM',
  bin: 'binary',
};

/**
 * Drag-dropped `.ged` / `.txt` / `.md` files often arrive with
 * `file.type === ''` because browsers don't register vendor-specific MIMEs
 * by default. Derive an extension → kind map from KIND_RULES.exts so the
 * fallback chain is MIME → extension → 'bin' instead of MIME → 'bin'.
 */
const KIND_FOR_EXT: Record<string, AttachmentKind> = Object.fromEntries(
  (Object.entries(KIND_RULES) as Array<[AttachmentKind, (typeof KIND_RULES)[AttachmentKind]]>)
    .flatMap(([kind, rule]) => rule.exts.map((ext) => [ext.toLowerCase(), kind])),
);

function kindForExt(name: string): AttachmentKind | null {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = name.slice(dot).toLowerCase();
  return KIND_FOR_EXT[ext] ?? null;
}

/** Detect AttachmentKind from a browser File (Story 13.7 AC #4). */
export function kindForFile(file: File): AttachmentKind {
  if (file.type) {
    const k = kindForMime(file.type);
    if (k) return k;
  }
  // Browser couldn't (or didn't bother to) determine a type — fall back to
  // extension-based detection so drag-dropped .ged / .txt / .md / .pdf
  // files get the correct kind, cap, and preview label. Server's
  // magic-byte sniff still has final say.
  const fromExt = kindForExt(file.name);
  if (fromExt) return fromExt;
  return 'bin';
}
