import { useParams } from 'react-router';
import { StagedWriteDetailView } from '../features/review-queue/StagedWriteDetailView';

/**
 * Story 7.4 — single-staged-write detail page. Replaces the Story 7.3
 * placeholder. The real composition lives in `<StagedWriteDetailView>`
 * (provenance panel + diff + Approve / Edit-then-approve / Reject buttons).
 */
export default function ReviewQueueDetail() {
  const { id } = useParams<{ id: string }>();
  return <StagedWriteDetailView id={id} />;
}
