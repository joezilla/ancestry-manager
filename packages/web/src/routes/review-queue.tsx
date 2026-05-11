import { Typography } from '@mui/material';

/**
 * Story 2.1 placeholder. Full Review Queue ships in Story 7.3 (with filters),
 * 7.4 (single-item approve/edit/reject UI), 7.5 (bulk operations).
 */
export default function ReviewQueue() {
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Review queue
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Placeholder for Story 7.3 — list view of AI-peer staged writes with
        filters by status / batch / target entity. The review queue uses
        core/staging.list() under the hood.
      </Typography>
    </>
  );
}
