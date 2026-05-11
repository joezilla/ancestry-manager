import { Typography } from '@mui/material';

/**
 * Story 2.1 placeholder. Full Inbox ships in Story 6.1 (drag-drop ingest),
 * 6.2 (EXIF capture), 6.3 (bulk tagging), 6.4 (tag-match backlinks).
 */
export default function Inbox() {
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Inbox
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Placeholder for Story 6.1 — universal capture-without-classification
        surface for Sources awaiting triage.
      </Typography>
    </>
  );
}
