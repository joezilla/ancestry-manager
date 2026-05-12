import { Typography } from '@mui/material';

/**
 * Story 3.5.5 placeholder. GEDCOM 5.5.1 import wizard ships in a future v0.5
 * story (likely paired with Story 7.7 GEDCOM 7 export). The v0.1 GEDCOM
 * import pipeline already exists (`core/gedcom`, Story 1.7) — this surface
 * just exposes the file-picker + progress + fidelity-report link.
 */
export default function Import() {
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Import
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Placeholder for GEDCOM 5.5.1 import — file picker, progress, fidelity
        report link. The import pipeline itself shipped with Story 1.7; this
        surface ships in a future v0.5 / v1.0 story.
      </Typography>
    </>
  );
}
