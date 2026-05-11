import { useLocation } from 'react-router';
import { Typography } from '@mui/material';

/**
 * 404 fallback for any path React Router doesn't match.
 */
export default function NotFound() {
  const location = useLocation();
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Page not found
      </Typography>
      <Typography variant="body2" color="text.secondary">
        No route matches <code>{location.pathname}</code>.
      </Typography>
    </>
  );
}
