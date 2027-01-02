import { InboxView } from '../features/inbox/InboxView';

/**
 * Inbox drag-drop ingest surface. The full implementation
 * (drop zone, upload pipeline, per-file status, PendingReviewChips) lives
 * under `features/inbox/`. This route file is a thin shim so the lazy
 * router import remains stable.
 */
export default function Inbox() {
  return <InboxView />;
}
