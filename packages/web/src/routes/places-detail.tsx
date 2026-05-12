import { useParams } from 'react-router';
import { Typography } from '@mui/material';
import { PlaceView } from '../features/place/PlaceView';

/**
 * Story 5.1 — Place detail route. Replaces the Story 2.1 placeholder.
 */
export default function PlacesDetail() {
  const { id } = useParams<{ id: string }>();
  if (!id) {
    return (
      <Typography variant="body2" color="text.secondary">
        Missing Place id in the URL.
      </Typography>
    );
  }
  return <PlaceView id={id} />;
}
