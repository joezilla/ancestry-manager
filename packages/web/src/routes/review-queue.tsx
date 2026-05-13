import { ReviewQueueView } from '../features/review-queue/ReviewQueueView';

/**
 * Story 7.3 — wraps the review queue feature view. Per-row detail lives
 * at `/review-queue/:id` (Story 7.4 placeholder for now).
 */
export default function ReviewQueue() {
  return <ReviewQueueView />;
}
