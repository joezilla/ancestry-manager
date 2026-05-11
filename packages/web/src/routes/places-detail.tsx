import { useParams } from 'react-router';
import { Typography } from '@mui/material';

/**
 * Story 2.1 placeholder. Full Place detail ships in Story 5.1.
 */
export default function PlacesDetail() {
  const { id } = useParams<{ id: string }>();
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Place — {id}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Placeholder for Story 5.1 — Place entity with temporal validity and
        name history.
      </Typography>
    </>
  );
}
