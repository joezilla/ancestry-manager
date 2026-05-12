import { useParams } from 'react-router';
import { Typography } from '@mui/material';
import { DisambiguationView } from '../features/disambiguation/DisambiguationView';

/**
 * Story 5.3 — Disambiguation route.
 *
 * Replaces the Story 3.5.5 placeholder. Renders `<DisambiguationView>` for
 * the URL `slug` (deterministic normalization of a display name —
 * `slugifyDisplayName` in core).
 */
export default function Disambiguation() {
  const { slug } = useParams<{ slug: string }>();
  if (!slug) {
    return (
      <Typography variant="body2" color="text.secondary">
        Missing disambiguation slug in the URL.
      </Typography>
    );
  }
  return <DisambiguationView slug={slug} />;
}
