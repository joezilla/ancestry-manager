import type { ReactNode } from 'react';
import { Alert } from '@mui/material';
import { NoAccess } from './NoAccess';
import { useSession } from './session-store';
import { useCan, type Capability } from './use-can';

/** Story 27.7 — a whole page that needs a capability (always shown in local mode). */
export function RequireCap({ cap, what, children }: { cap: Capability; what: string; children: ReactNode }) {
  return <>{useCan(cap) ? children : <NoAccess what={what} />}</>;
}

/** Story 27.7 review patch 13 — pages that exist only in auth mode (users, tokens). */
export function AuthOnly({ what, children }: { what: string; children: ReactNode }) {
  const mode = useSession((s) => s.mode);
  if (mode === 'auth') return <>{children}</>;
  return (
    <Alert severity="info" role="status">
      {what} exist only in auth mode (ANCESTRY_AUTH=on). In local mode the app has a single user and needs no login.
    </Alert>
  );
}
