/**
 * Public API for the attachments module (Story 13.1).
 *
 * Subsequent stories add more under this directory:
 *   - Story 13.3: `validate.ts` — magic-byte sniff + per-kind validation
 *   - Story 13.4: `create.ts` — `create_attachment` operation
 *   - Story 13.6: `batch-chain.ts` — `_batch_id` chaining helpers
 *   - Epic 14: `extract-text.ts` (unpdf integration), `probe-media.ts` (ffprobe)
 *   - Epic 15: `find-unreferenced.ts`, `find-duplicates.ts`
 */

export {
  KIND_RULES,
  ATTACHMENT_KINDS,
  isAttachmentKind,
  isAllowedMime,
  isAllowedExt,
  maxSizeFor,
  kindForMime,
  type AttachmentKind,
  type KindRule,
} from './rules.js';
