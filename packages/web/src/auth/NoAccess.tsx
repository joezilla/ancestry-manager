import { Alert } from '@mui/material';

/** Story 27.7 — shown when the signed-in role can't use a page or action (403). */
export function NoAccess({ what }: { what?: string }) {
  return (
    <Alert severity="info" role="status">
      You don’t have access to {what ?? 'this'}. Ask an owner if you need it.
    </Alert>
  );
}
