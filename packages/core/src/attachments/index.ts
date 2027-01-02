/**
 * Public API for the attachments module.
 *
 * Subsequent stories add more under this directory:
 *   - `validate.ts` — magic-byte sniff + per-kind validation
 *   - `create.ts` — `create_attachment` operation
 *   - `batch-chain.ts` — `_batch_id` chaining helpers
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

// The only way to reach an attachment's binary bytes.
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

// Blob audit and garbage collection (absorbs 15-4 and 15-5).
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
// The remote's branch and tag tips, read before a blob delete.
export { remoteTipsForGc, remoteTipsUnreadMessage, type RemoteTips } from './remote-tips.js';
export { recordBlobUpload, recentBlobUploads, pruneBlobUploads } from './upload-ledger.js';
// Names and last use of unused stored files, from git history.
export { describeBlobsFromHistory, type BlobLastKnown } from './blob-history.js';
