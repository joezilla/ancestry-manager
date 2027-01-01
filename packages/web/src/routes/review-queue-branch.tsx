import { BranchReviewView } from '../features/review-queue/BranchReviewView';
import { useUrlParams } from '../ui/useUrlState';

/**
 * Story 29.7 — a branch waiting for review, decided record by record
 * (`/review-queue/branch?name=<branch>&record=<id>`). A static segment, so it
 * wins over `review-queue/:id`.
 */
export default function ReviewQueueBranch() {
  // Review 29.7 — keyed by the branch: another branch never inherits this one's decisions.
  const name = useUrlParams().get('name') ?? '';
  return <BranchReviewView key={name} />;
}
