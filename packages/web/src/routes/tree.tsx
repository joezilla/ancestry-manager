import { Typography } from '@mui/material';

/**
 * Story 3.5.5 placeholder. The full pedigree tree canvas (pan / zoom,
 * focused-person amber halo, selected-branch primary-green selection) is a
 * future v0.5 / v1.0 story — likely a dedicated tree-canvas story branching
 * off Epic 6 (Inbox / capture) or a standalone story.
 */
export default function Tree() {
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Tree
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Placeholder for the pedigree tree canvas — pan / zoom, focused-person
        amber halo, selected-branch selection state. Full implementation arrives
        in a future v0.5 story.
      </Typography>
    </>
  );
}
