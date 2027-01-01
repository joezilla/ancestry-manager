import { Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import { useLocation } from 'react-router';
import { Navigate } from '../ui/Link';
import { RootlineShell } from '../shell/RootlineShell';
import { useQuery } from '@tanstack/react-query';
import { getHealth } from '../api/health';
import { useSession } from './session-store';

/**
 * Story 27.7 — wraps the app shell. In local mode it renders the shell
 * exactly as before. In auth mode it sends the browser to setup, login or
 * the forced password change as needed.
 *
 * Review 4-1: nothing renders (and no data is fetched) until the session
 * probe answers, so a viewer never sees owner controls flash, and a server
 * that can't be reached says so instead of falling back to local mode.
 */
export function AuthGate() {
  const mode = useSession((s) => s.mode);
  const user = useSession((s) => s.user);
  const setupRequired = useSession((s) => s.setupRequired);
  const loggedOut = useSession((s) => s.loggedOut);
  const byUser = useSession((s) => s.loggedOutByUser);
  const location = useLocation();
  if (mode === 'unknown') {
    return (
      <Box role="status" aria-label="Loading" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}>
        <CircularProgress size={28} />
      </Box>
    );
  }
  if (mode === 'unreachable') return <Unreachable />;
  if (mode === 'auth') {
    if (setupRequired) return <Navigate to="/setup" replace />;
    // After choosing Log out, start fresh; after an expired session, come back here.
    const here = location.pathname + location.search + location.hash;
    if (!user || loggedOut) return <Navigate to={byUser ? '/login' : `/login?next=${encodeURIComponent(here)}`} replace />;
    if (user.must_change_password) return <Navigate to={`/account/password?next=${encodeURIComponent(here)}`} replace />;
    return <ServerSetupGuard />;
  }
  return <RootlineShell />;
}

/** Story 28.6 — in server mode, until the owner finishes the server setup, the app is the setup wizard. */
function ServerSetupGuard() {
  const health = useQuery({ queryKey: ['health'], queryFn: async ({ signal }) => (await getHealth({ signal })).data, staleTime: 30_000 });
  if (health.isPending) {
    return (
      <Box role="status" aria-label="Loading" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}>
        <CircularProgress size={28} />
      </Box>
    );
  }
  if (health.data?.status === 'setup-required') return <Navigate to="/setup/server" replace />;
  return <RootlineShell />;
}

function Unreachable() {
  return (
    <Box component="main" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Stack spacing={2} sx={{ alignItems: 'center', maxWidth: 420, textAlign: 'center' }}>
        <Typography variant="h5" component="h1">
          Can’t reach the server
        </Typography>
        <Typography variant="body2" color="text.secondary">
          The app couldn’t check whether you’re logged in. Check that the server is running and your connection works, then try again.
        </Typography>
        <Button
          variant="contained"
          onClick={() => {
            useSession.setState({ mode: 'unknown' });
            void useSession.getState().load();
          }}
        >
          Retry
        </Button>
      </Stack>
    </Box>
  );
}
