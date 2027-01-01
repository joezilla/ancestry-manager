/**
 * Story 27.7 — full-page auth screens (outside the app shell): login, first
 * owner setup, and password change. Shown only in auth mode; in local mode
 * these routes send you to the tree.
 */
import { useState, type FormEvent, type ReactNode } from 'react';
import { Alert, Box, Button, Card, CardContent, Stack, TextField, Typography } from '@mui/material';
import { useLocation } from 'react-router';
import { Navigate } from '../ui/Link';
import { useNavigate } from '../ui/useAppNavigate';
import { useQueryClient } from '@tanstack/react-query';
import { changePassword, login, logout, setupOwner, type PublicUser } from '../api/auth';
import { AUTH_ERROR_TYPES } from '../api/auth-hooks';
import { ApiError } from '../api/types';
import { safeNext } from './safe-next';
import { useSession } from './session-store';
import { useUrlParams } from '../ui/useUrlState';

const POLICY = 'At least 12 characters; not your username; not a common password.';

export function toSessionUser(u: PublicUser) {
  // Review 29.9 — the workspace comes along (effective for editors only, as the session endpoint says).
  return {
    id: u.id,
    username: u.username,
    display_name: u.display_name,
    role: u.role,
    must_change_password: u.must_change_password,
    default_branch: u.role === 'editor' ? (u.default_branch ?? null) : null,
  };
}

/** The server's message, or a friendly one for throttling and network errors. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.problem.status === 0) return 'Can’t reach the server. Check your connection and try again.';
    if (err.problem.type === AUTH_ERROR_TYPES.rate_limited) {
      // The wait comes from the Retry-After header (api/client.ts copies it).
      const s = typeof err.problem.retry_after === 'number' ? err.problem.retry_after : null;
      return s !== null ? `Too many attempts. Try again in ${s} s.` : 'Too many attempts. Wait a few minutes and try again.';
    }
    if (err.problem.detail?.trim()) return err.problem.detail;
    if (err.problem.title?.trim()) return err.problem.title;
  }
  return 'Something went wrong. Try again.';
}

function AuthCard({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <Box component="main" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2, bgcolor: 'background.default' }}>
      <Card sx={{ width: '100%', maxWidth: 420 }} variant="outlined">
        <CardContent>
          <Stack spacing={2}>
            <Typography variant="h5" component="h1">
              {title}
            </Typography>
            {intro ? <Typography variant="body2" color="text.secondary">{intro}</Typography> : null}
            {children}
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}

export function LoginPage() {
  const mode = useSession((s) => s.mode);
  const user = useSession((s) => s.user);
  const setupRequired = useSession((s) => s.setupRequired);
  const signedIn = useSession((s) => s.signedIn);
  const { params } = useUrlParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = safeNext(params.get('next'));

  if (mode === 'local') return <Navigate to="/tree" replace />;
  if (mode === 'auth' && setupRequired) return <Navigate to="/setup" replace />;
  if (mode === 'auth' && user && user.must_change_password) return <Navigate to={`/account/password?next=${encodeURIComponent(next)}`} replace />;
  if (mode === 'auth' && user) return <Navigate to={next} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { data } = await login(username, password);
      setPassword('');
      qc.clear();
      signedIn(toSessionUser(data.user), data.csrf_token);
      navigate(data.must_change_password ? `/account/password?next=${encodeURIComponent(next)}` : next, { replace: true });
    } catch (err) {
      setPassword('');
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Log in">
      <form onSubmit={submit} noValidate>
        <Stack spacing={2}>
          {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
          <TextField label="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required fullWidth />
          <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required fullWidth />
          <Button type="submit" variant="contained" disabled={busy || !username || !password}>
            {busy ? 'Logging in…' : 'Log in'}
          </Button>
        </Stack>
      </form>
    </AuthCard>
  );
}

export function SetupPage() {
  const mode = useSession((s) => s.mode);
  const setupRequired = useSession((s) => s.setupRequired);
  const signedIn = useSession((s) => s.signedIn);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (mode === 'local') return <Navigate to="/tree" replace />;
  if (mode === 'auth' && !setupRequired) return <Navigate to="/login" replace />;

  const mismatch = repeat.length > 0 && repeat !== password;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== repeat) return;
    setBusy(true);
    setError(null);
    try {
      const { data } = await setupOwner({ code, username, display_name: displayName, password });
      setPassword('');
      setRepeat('');
      qc.clear();
      signedIn(toSessionUser(data.user), data.csrf_token);
      navigate('/tree', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.problem.status === 409) {
        // "Already set up" or "username taken": ask the server which.
        await useSession.getState().load();
        if (!useSession.getState().setupRequired) {
          navigate('/login', { replace: true });
          return;
        }
      }
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Set up the first owner" intro="Auth mode is on and no owner exists yet. Enter the one-time setup code printed in the server’s terminal when it started, then choose the owner’s login.">
      <form onSubmit={submit} noValidate>
        <Stack spacing={2}>
          {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
          <TextField label="Setup code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX" autoComplete="one-time-code" autoFocus required fullWidth />
          <TextField label="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" helperText="2–32 characters: a–z, 0–9, dot, dash, underscore" required fullWidth />
          <TextField label="Display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoComplete="name" helperText="Shown in the app and as the author of your changes" required fullWidth />
          <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" helperText={POLICY} required fullWidth />
          <TextField label="Repeat password" type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" error={mismatch} helperText={mismatch ? 'The passwords differ' : ' '} required fullWidth />
          <Button type="submit" variant="contained" disabled={busy || !code || !username || !displayName || !password || password !== repeat}>
            {busy ? 'Setting up…' : 'Create owner and log in'}
          </Button>
        </Stack>
      </form>
    </AuthCard>
  );
}

export function PasswordPage() {
  const mode = useSession((s) => s.mode);
  const user = useSession((s) => s.user);
  const signedIn = useSession((s) => s.signedIn);
  const signedOut = useSession((s) => s.signedOut);
  const byUser = useSession((s) => s.loggedOutByUser);
  const navigate = useNavigate();
  const location = useLocation();
  const { params } = useUrlParams();
  const qc = useQueryClient();
  const goTo = safeNext(params.get('next'));
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (mode === 'local') return <Navigate to="/tree" replace />;
  if (mode === 'auth' && !user) return <Navigate to={byUser ? '/login' : `/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  const forced = user?.must_change_password === true;
  const mismatch = repeat.length > 0 && repeat !== next;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== repeat) return;
    setBusy(true);
    setError(null);
    try {
      const { data } = await changePassword(current, next);
      setCurrent('');
      setNext('');
      setRepeat('');
      signedIn(toSessionUser(data.user), data.csrf_token);
      navigate(goTo, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard
      title={forced ? 'Choose a new password' : 'Change password'}
      intro={forced ? 'You logged in with a temporary password. Choose your own before you continue.' : 'Changing your password logs out your other sessions.'}
    >
      <form onSubmit={submit} noValidate>
        <Stack spacing={2}>
          {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
          <TextField label={forced ? 'Temporary password' : 'Current password'} type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" autoFocus required fullWidth />
          <TextField label="New password" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" helperText={POLICY} required fullWidth />
          <TextField label="Repeat new password" type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" error={mismatch} helperText={mismatch ? 'The passwords differ' : ' '} required fullWidth />
          <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between' }}>
            {forced ? (
              <Button
                onClick={async () => {
                  try {
                    await logout();
                  } catch (err) {
                    setError(`Couldn’t log out: ${errorMessage(err)}`);
                    return;
                  }
                  qc.clear();
                  signedOut(true);
                }}
              >
                Log out
              </Button>
            ) : (
              <Button onClick={() => (location.key === 'default' ? navigate(goTo, { replace: true }) : navigate(-1))}>Cancel</Button>
            )}
            <Button type="submit" variant="contained" disabled={busy || !current || !next || next !== repeat}>
              {busy ? 'Saving…' : 'Save password'}
            </Button>
          </Stack>
        </Stack>
      </form>
    </AuthCard>
  );
}
