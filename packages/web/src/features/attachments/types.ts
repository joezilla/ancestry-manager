/**
 * Attachment entity types for the web SPA.
 *
 * Mirrors `packages/core/src/types/attachment.ts` (the canonical
 * `AttachmentFrontmatter`). Duplicated here because the web bundle cannot
 * import from `@ancestry-manager/core` at runtime (architecture rule
 * documented in `features/backlinks/types.ts`).
 *
 * Wire shape uses snake_case (Rule 4 — snake_case at every data boundary).
 * Don't add fields here without matching the server response; `apiGet` does
 * not validate, so a client-only field silently becomes `undefined`.
 */

export type AttachmentKind = 'img' | 'doc' | 'audio' | 'video' | 'text' | 'gedcom' | 'bin';

export interface AttachmentFrontmatter {
  /** Language of the transcription kept in the record's body, if any. */
  transcription_language?: string;
  /** Translations of the document, one Markdown file per language code. */
  translations?: Array<{ language: string; path: string; updated?: string }>;
  id: string;
  type: 'attachment';
  schema_version: number;
  visibility: 'private' | 'family_only' | 'public';
  created: string;
  updated: string;
  created_by_kind: 'human' | 'agent';
  created_by_agent: string | null;

  /** Detected AttachmentKind classification (magic-byte sniff). */
  kind: AttachmentKind;
  /** Detected MIME (post RFC 6838 parameter strip). */
  mime: string;
  /**
   * Where the bytes live: `blob` (the blob store, keyed by
   * sha256; no `local_path`) or `git`. Absent on schema_version 1 (git).
   */
  storage?: 'blob' | 'git' | undefined;
  /** `attachments/<kind>/<basename>` — relative path from data-repo root. Absent for blob records. */
  local_path?: string | undefined;
  /** 64-char hex SHA-256 of the binary's full content. */
  sha256: string;
  /** Exact byte count of the binary (≥ 1). */
  size_bytes: number;

  /** Original filename as uploaded (before sanitization for local_path). */
  original_filename?: string;
  /** Number of pages — kind: 'doc' only. */
  page_count?: number;
  /** Duration in seconds — kind: 'audio' | 'video' only. */
  duration_seconds?: number;
  /** Pixel width — kind: 'img' | 'video' only. */
  width_px?: number;
  /** Pixel height — kind: 'img' | 'video' only. */
  height_px?: number;
  /** SHA-256 of extracted text (unpdf / transcripts). */
  extracted_text_sha256?: string;
}

export interface AttachmentResponse {
  frontmatter: AttachmentFrontmatter;
  body: string;
}
