import { useParams } from 'react-router';
import { StagedWriteDetailView } from '../features/review-queue/StagedWriteDetailView';

/**
 * Single-staged-write detail page. The real composition lives in `<StagedWriteDetailView>`
 * (provenance panel + diff + Approve / Edit-then-approve / Reject buttons).
 */
export default function ReviewQueueDetail() {
  const { id } = useParams<{ id: string }>();
  return <StagedWriteDetailView id={id} />;
}
