import { Navigate, useLocation } from 'react-router';
import { RootlineShell } from '../shell/RootlineShell';
import { useSession } from './session-store';

/**
 * Story 27.7 — wraps the app shell. In local mode (and while the mode is still
 * being probed) it renders the shell exactly as before. In auth mode it sends
 * the browser to setup, login or the forced password change as needed.
 */
export function AuthGate() {
  const mode = useSession((s) => s.mode);
  const user = useSession((s) => s.user);
  const setupRequired = useSession((s) => s.setupRequired);
  const loggedOut = useSession((s) => s.loggedOut);
  const byUser = useSession((s) => s.loggedOutByUser);
  const location = useLocation();
  if (mode === 'auth') {
    if (setupRequired) return <Navigate to="/setup" replace />;
    // After choosing Log out, start fresh; after an expired session, come back here.
    if (!user || loggedOut) return <Navigate to={byUser ? '/login' : `/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
    if (user.must_change_password) return <Navigate to="/account/password" replace />;
  }
  return <RootlineShell />;
}
