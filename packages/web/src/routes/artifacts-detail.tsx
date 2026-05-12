import { useParams } from 'react-router';
import { Typography } from '@mui/material';
import { ArtifactView } from '../features/artifact/ArtifactView';

/**
 * Story 4.1 — Artifact detail route. Replaces the Story 2.1 placeholder.
 */
export default function ArtifactsDetail() {
  const { id } = useParams<{ id: string }>();
  if (!id) {
    return (
      <Typography variant="body2" color="text.secondary">
        Missing Artifact id in the URL.
      </Typography>
    );
  }
  return <ArtifactView id={id} />;
}
