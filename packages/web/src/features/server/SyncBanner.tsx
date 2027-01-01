import { Alert, Button } from '@mui/material';
import { Link as RouterLink } from '../../ui/Link';
import { useQuery } from '@tanstack/react-query';
import { getHealth } from '../../api/health';
import { getSync } from '../../api/server-setup';
import { useCan } from '../../auth/use-can';
import { useSession } from '../../auth/session-store';

/**
 * Story 28.6 — for the owner in server mode: a banner on every page while
 * pushing to GitHub is paused (a conflict, or a server copy that needs attention).
 */
export function SyncBanner() {
  // Server mode always runs with auth on; local mode never asks.
  const canSettings = useCan('settings');
  const authMode = useSession((st) => st.mode === 'auth');
  const isOwner = canSettings && authMode;
  const health = useQuery({ queryKey: ['health'], queryFn: async ({ signal }) => (await getHealth({ signal })).data, staleTime: 60_000, enabled: isOwner });
  const serverMode = health.data?.server_mode === true;
  const sync = useQuery({ queryKey: ['server-sync'], queryFn: async ({ signal }) => (await getSync({ signal })).data, refetchInterval: 60_000, enabled: isOwner && serverMode });
  const s = sync.data;
  if (!s || (s.state !== 'conflict' && s.state !== 'blocked')) return null;
  return (
    <Alert
      severity="warning"
      sx={{ mb: 2 }}
      action={
        <Button color="inherit" size="small" component={RouterLink} to="/settings/server">
          Open
        </Button>
      }
    >
      {s.state === 'conflict'
        ? 'Pushing to GitHub is paused: GitHub has changes that conflict with this server. Nothing is lost. Resolve it, then press Resume in Settings → Server.'
        : `Pushing to GitHub is paused: ${s.last_error ?? 'the server copy needs attention'}.`}
    </Alert>
  );
}
