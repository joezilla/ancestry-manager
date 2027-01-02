import { useParams } from 'react-router';
import { Typography } from '@mui/material';
import { PlaceView } from '../features/place/PlaceView';

/**
 * Place detail route.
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
