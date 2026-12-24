/**
 * Attachment entity types (Story 13.1).
 *
 * Hand-written to mirror `packages/schema/spec/json-schema/attachment.schema.json`
 * (the canonical schema) and `attachment-ref.schema.json` (the parent-side ref shape).
 * If you change either schema, update these types in the same commit — the
 * monorepo does not auto-generate TS from JSON Schema.
 */

import type { AttachmentKind } from '../attachments/rules.js';
import type { AttachmentId } from './id.js';
import type { FrontmatterBase } from './frontmatter.js';

/** Roles an Attachment can play relative to its parent entity. */
export type AttachmentRole =
  | 'primary_scan'
  | 'supporting_scan'
  | 'transcript'
  | 'audio_clip'
  | 'video_clip'
  | 'gedcom_export'
  | 'portrait'
  | 'other';

/**
 * Reference object stored in a parent entity's `attachments[]` array.
 * Mirror of `attachment-ref.schema.json`.
 */
export interface AttachmentRef {
  attachment_id: AttachmentId;
  role?: AttachmentRole;
  caption?: string;
}

/**
 * Attachment entity frontmatter. Mirror of `attachment.schema.json` (allOf
 * composition: this extends FrontmatterBase + adds the Attachment-specific fields).
 */
export interface AttachmentFrontmatter extends FrontmatterBase {
  type: 'attachment';
  id: AttachmentId;
  kind: AttachmentKind;
  mime: string;
  /**
   * Story 26.4 — where the binary lives (schema_version 2): `blob` = in the
   * blob store at the key derived from `sha256`; `git` = at `local_path`.
   * Absent on schema_version 1 records (always `local_path`).
   * Read binaries only through `attachments/content.ts`, never via this field.
   */
  storage?: 'blob' | 'git';
  /** `attachments/<kind>/<basename>` — relative path from data-repo root. v1 and `storage: git` only. */
  local_path?: string;
  /** 64-char hex SHA-256 of the binary's full content. */
  sha256: string;
  /** Exact byte count of the binary (≥ 1). */
  size_bytes: number;

  /** Original filename as uploaded (before sanitization for local_path). */
  original_filename?: string;

  /** Number of pages — kind: 'doc' only. */
  page_count?: number;

  /** Duration in seconds — kind: 'audio' | 'video' only (populated by ffprobe when available). */
  duration_seconds?: number;

  /** Pixel width — kind: 'img' | 'video' only. */
  width_px?: number;

  /** Pixel height — kind: 'img' | 'video' only. */
  height_px?: number;

  /** SHA-256 of extracted text, joining to attachment_text FTS5 table (Epic 14). */
  extracted_text_sha256?: string;

  /** ffprobe primary stream codec (Story 14.4). */
  codec?: string;
  /** ffprobe overall bitrate in bits per second (Story 14.4). */
  bitrate?: number;
  /** Text-extraction pipeline status (Story 14.3). */
  extraction_status?: 'not_applicable' | 'pending' | 'succeeded' | 'failed';
  extraction_error?: string;
  /** Language of the transcription in the record body. */
  transcription_language?: string;
  /** Translations, one Markdown file each. */
  translations?: Array<{ language: string; path: string; updated?: string; updated_by?: Record<string, unknown> }>;
}

/** Convenience type-guard: is this an Attachment entity's frontmatter? */
export function isAttachment(fm: FrontmatterBase): fm is AttachmentFrontmatter {
  return fm.type === 'attachment';
}
