import { Box, Button, Typography } from '@mui/material';
import { useNavigate, useParams } from 'react-router';

/**
 * Story 12.1 placeholder for `/people/:id/edit`.
 *
 * The full edit-core-profile experience (name forms, sex, born, died with
 * conflict preservation, surety controls, citation chips) lands in Story
 * 12.5 once Story 12.4 ships the underlying `update_person_metadata` /
 * `create_conclusion` operations.
 *
 * This placeholder exists so the "Edit profile" button in the Identity
 * header can navigate to a real route (instead of falling through to the
 * NotFound surface) and so the route entry is visible in the test tree.
 */
export default function PersonEditPlaceholder() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'flex-start' }}>
      <Typography variant="h4" component="h2">
        Edit profile — {id ?? '(missing id)'}
      </Typography>
      <Typography variant="body1" color="text.secondary">
        The edit experience is coming in Story 12.5 once the backend operations from Story
        12.4 are in place. For now you can preview the read-only profile.
      </Typography>
      <Button variant="outlined" onClick={() => navigate(`/people/${id ?? ''}`)}>
        ← Back to profile
      </Button>
    </Box>
  );
}
