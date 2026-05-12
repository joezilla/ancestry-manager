import { Typography } from '@mui/material';

/**
 * Story 3.5.5 placeholder. Backup status panel + push button + encrypted
 * snapshot UI ships in Stories 10.1–10.3 (v1.0).
 */
export default function Backup() {
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Backup
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Placeholder for the backup status panel — push to private GitHub remote,
        AES-256-GCM encrypted local snapshots, restore-tested verification.
        Full implementation arrives in Stories 10.1–10.3 (v1.0).
      </Typography>
    </>
  );
}
