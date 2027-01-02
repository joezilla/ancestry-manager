import { ReviewQueueView } from '../features/review-queue/ReviewQueueView';

/**
 * Wraps the review queue feature view. Per-row detail lives
 * at `/review-queue/:id` (placeholder for now).
 */
export default function ReviewQueue() {
  return <ReviewQueueView />;
}
