import { useParams } from 'react-router';
import { Typography } from '@mui/material';

/**
 * Story 2.1 placeholder. Full Source detail ships in Story 3.1 + 3.2.
 */
export default function SourcesDetail() {
  const { id } = useParams<{ id: string }>();
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Source — {id}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Placeholder for Story 3.1 — Source detail page with Annotorious region
        annotator (Story 3.2) and manual transcription editor (Story 3.3).
      </Typography>
    </>
  );
}
