import { useParams } from 'react-router';
import { Typography } from '@mui/material';

/**
 * Story 2.1 placeholder. Full Artifact detail ships in Story 4.1.
 */
export default function ArtifactsDetail() {
  const { id } = useParams<{ id: string }>();
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Artifact — {id}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Placeholder for Story 4.1 — Artifact detail with provenance chain
        (Story 4.2) and acquisition records (Story 4.3).
      </Typography>
    </>
  );
}
