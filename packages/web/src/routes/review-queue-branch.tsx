import { BranchReviewView } from '../features/review-queue/BranchReviewView';

/**
 * Story 29.7 — a branch waiting for review, decided record by record
 * (`/review-queue/branch?name=<branch>&record=<id>`). A static segment, so it
 * wins over `review-queue/:id`.
 */
export default function ReviewQueueBranch() {
  return <BranchReviewView />;
}
