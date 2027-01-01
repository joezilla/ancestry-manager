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

// Story 26.4 — the only way to reach an attachment's binary bytes.
export {
  attachmentContent,
  openAttachment,
  readAttachmentBuffer,
  withAttachmentFile,
  withAttachmentSource,
  type AttachmentSource,
  resolveGitAttachmentPath,
  sweepAttachmentTemp,
  UPLOAD_TMP_DIR,
  uploadTmpDir,
  AttachmentContentError,
  type AttachmentLocation,
  type AttachmentContentContext,
  type AttachmentContentErrorCode,
} from './content.js';

// Story 26.4 — blob audit and garbage collection (absorbs 15-4 and 15-5).
export {
  auditBlobs,
  verifyStoredBlob,
  findUnreferencedBlobs,
  deleteUnreferencedBlobs,
  type AuditContext,
  type BlobAuditReport,
  type UnreferencedBlob,
  type UnreferencedReport,
  type DeleteUnreferencedResult,
} from './audit.js';
// Review 29.10 — the remote's branch and tag tips, read before a blob delete.
export { remoteTipsForGc, remoteTipsUnreadMessage, type RemoteTips } from './remote-tips.js';
export { recordBlobUpload, recentBlobUploads, pruneBlobUploads } from './upload-ledger.js';
// Story 32.7 — names and last use of unused stored files, from git history.
export { describeBlobsFromHistory, type BlobLastKnown } from './blob-history.js';
