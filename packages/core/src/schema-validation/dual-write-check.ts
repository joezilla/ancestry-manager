/**
 * Dual-write detector for legacy image fields vs. the new `attachments[]` array (Story 13.1, D3).
 *
 * Schemas mark `image_local_path`, `external_image_url`, `attachment_id`, and
 * `portrait_attachment_id` as `deprecated: true` but still accept them — Story 13.2's
 * migration is what clears them. During the migration window (and for any
 * future writes that bypass the migration), an entity can theoretically carry
 * BOTH a legacy field AND an `attachments[]` entry, which creates a
 * contradiction (which is the canonical attachment?).
 *
 * JSON Schema can't express this cleanly without `not`/`oneOf` gymnastics that
 * would obscure the deprecation intent. Instead we surface it as a validator
 * pass that runs alongside Ajv: it returns structured warnings (not errors —
 * the entity is technically valid; the contradiction is data hygiene).
 *
 * Per project-context Critical Rule 7 (no silent autocorrect): this function
 * REPORTS the contradiction; callers decide what to do (log, surface in
 * review queue, fail the write, etc.).
 */

import type { FrontmatterBase } from '../types/frontmatter.js';

export interface DualWriteWarning {
  /** Path of the deprecated field that contradicts attachments[]. */
  legacy_field: string;
  /** Brief explanation of the contradiction. */
  message: string;
}

/**
 * Check a parent-entity frontmatter for dual-population of legacy attachment
 * fields and the new `attachments[]` array.
 *
 * Returns an array of warnings (empty array if no contradiction). Detects:
 *
 * - Source with `image_local_path` AND `attachments[]` non-empty
 * - Source with `external_image_url` AND `attachments[]` non-empty
 * - Artifact with `attachment_id` AND `attachments[]` non-empty
 * - Person with `portrait_attachment_id` AND `attachments[]` non-empty
 *
 * For other entity types (Event, Place, SmartGroup), returns [] — they have
 * no legacy attachment fields to contradict.
 */
export function checkDualAttachmentWrite(fm: FrontmatterBase): DualWriteWarning[] {
  const warnings: DualWriteWarning[] = [];

  const attachments = fm['attachments'];
  const hasAttachmentsArray = Array.isArray(attachments) && attachments.length > 0;
  if (!hasAttachmentsArray) return warnings;

  if (fm.type === 'source') {
    if (typeof fm['image_local_path'] === 'string' && fm['image_local_path'].length > 0) {
      warnings.push({
        legacy_field: 'image_local_path',
        message:
          "Source has both deprecated 'image_local_path' and non-empty 'attachments[]'. The 'attachments[]' array is the canonical reference; 'image_local_path' should be cleared by Story 13.2's migration.",
      });
    }
    if (typeof fm['external_image_url'] === 'string' && fm['external_image_url'].length > 0) {
      warnings.push({
        legacy_field: 'external_image_url',
        message:
          "Source has both deprecated 'external_image_url' and non-empty 'attachments[]'. Either the external URL has been pulled local (then clear the URL) or it's still external (then attachments[] should not duplicate the same content).",
      });
    }
  } else if (fm.type === 'artifact') {
    if (typeof fm['attachment_id'] === 'string' && fm['attachment_id'].length > 0) {
      warnings.push({
        legacy_field: 'attachment_id',
        message:
          "Artifact has both deprecated 'attachment_id' and non-empty 'attachments[]'. The 'attachments[]' array is the canonical reference; 'attachment_id' should be cleared by Story 13.2's migration.",
      });
    }
  } else if (fm.type === 'person') {
    if (typeof fm['portrait_attachment_id'] === 'string' && fm['portrait_attachment_id'].length > 0) {
      warnings.push({
        legacy_field: 'portrait_attachment_id',
        message:
          "Person has both deprecated 'portrait_attachment_id' and non-empty 'attachments[]'. The 'attachments[]' array (with role: 'portrait') is the canonical reference; 'portrait_attachment_id' should be cleared by Story 13.2's migration.",
      });
    }
  }

  return warnings;
}
