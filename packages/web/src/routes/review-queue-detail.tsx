import { Alert, Box, Typography } from '@mui/material';
import { useParams } from 'react-router';

/**
 * Story 7.3 — placeholder for the per-row detail page (`/review-queue/:id`).
 * Story 7.4 will render the approve / edit / reject UI for a single
 * staged write. Keeping the route shape stable now so 7.3's table can
 * link here without 404ing.
 */
export default function ReviewQueueDetail() {
  const { id } = useParams<{ id: string }>();
  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        Staged write
      </Typography>
      <Typography
        component="code"
        variant="caption"
        sx={{ display: 'block', fontFamily: 'monospace', color: 'text.secondary', mb: 2 }}
      >
        {id ?? '(missing id)'}
      </Typography>
      <Alert severity="info">
        Story 7.4 will render the single-item approve / edit / reject UI here.
      </Alert>
    </Box>
  );
}
