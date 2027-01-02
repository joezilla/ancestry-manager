/**
 * Story 14.1 — shared attachments surface for any entity that has
 * `attachments[]` in its frontmatter (Source, Artifact, Person, Event).
 *
 * - `<PDFViewer file>` — pure renderer; accepts URL / File / Blob / ArrayBuffer.
 * - `<AttachmentPDFViewer attachment_id>` — entity-resolving wrapper.
 * - `<AttachmentSlot attachment_id>` — kind-dispatching renderer used by
 *    entity detail views to iterate `attachments[]` without per-view kind
 *    routing logic.
 * - `useAttachmentDetail(id)` — TanStack hook for the Attachment entity.
 *
 * Story 14.2 will add `<AudioPlayer>`, `<VideoPlayer>`, `<TranscriptViewer>`
 * here; `AttachmentSlot` extends to route them.
 */

// Story 35.14 — the barrel exports the lazy viewer under the old name: a static
// re-export of './PDFViewer' would put react-pdf into every screen using it.
export { LazyPDFViewer as PDFViewer } from './LazyPDFViewer';
export type { PDFViewerProps } from './PDFViewer';
export { AttachmentPDFViewer } from './AttachmentPDFViewer';
export type { AttachmentPDFViewerProps } from './AttachmentPDFViewer';
export { AttachmentSlot } from './AttachmentSlot';
export { MediaViewerDialog } from './MediaViewerDialog';
export type { MediaViewerDialogProps } from './MediaViewerDialog';
export type { AttachmentSlotProps } from './AttachmentSlot';
export { useAttachmentDetail } from './use-attachment-detail';
export { UploadPendingBadge, useQueuedBlobs } from './UploadPendingBadge';
export type { AttachmentFrontmatter, AttachmentResponse, AttachmentKind } from './types';
// Story 14.2 — audio / video / transcript renderers + helpers.
export { AudioPlayer } from './AudioPlayer';
export type { AudioPlayerProps } from './AudioPlayer';
export { VideoPlayer } from './VideoPlayer';
export type { VideoPlayerProps } from './VideoPlayer';
export { TranscriptViewer } from './TranscriptViewer';
export type { TranscriptViewerProps } from './TranscriptViewer';
export { useTranscriptText } from './use-transcript-text';
export { sortByRolePriority, ROLE_PRIORITY } from './attachment-role-priority';
export type { AttachmentRole } from './attachment-role-priority';
