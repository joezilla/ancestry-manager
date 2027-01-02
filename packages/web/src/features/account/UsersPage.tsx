/**
 * Story 27.7 — `/settings/users` (owner): users and the activity log.
 * Temporary passwords are shown once, in component state only.
 */
import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { Link as RouterLink } from '../../ui/Link';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { createUser, deleteUser, listAudit, listTokens, listUsers, resetPassword, unlockUser, updateUser, type AuditRow, type PublicUser, type Role } from '../../api/auth';
import { AUTH_ERROR_TYPES } from '../../api/auth-hooks';
import { ApiError } from '../../api/types';
import { useCan } from '../../auth/use-can';
import { NoAccess } from '../../auth/NoAccess';
import { useSession } from '../../auth/session-store';
import { OneTimeSecret, secretDialogClose } from './OneTimeSecret';

const USERS_KEY = ['auth', 'users'] as const;
const ROLES: Role[] = ['owner', 'editor', 'viewer'];
const ROLE_HELP: Record<Role, string> = {
  owner: 'everything, including users, settings and storage',
  editor: 'reads, proposes changes, approves and rejects',
  viewer: 'reads everything, changes nothing',
};

function message(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.problem.type === AUTH_ERROR_TYPES.last_owner) return 'There must always be at least one active owner.';
    if (err.problem.type === AUTH_ERROR_TYPES.forbidden) return 'You don’t have access to this. Ask an owner if you need it.';
    if (err.problem.detail?.trim()) return err.problem.detail;
  }
  return 'Something went wrong. Try again.';
}

const AUDIT_KEY = ['auth', 'audit'] as const;

const ACTION_WORDS: Record<string, string> = {
  'login.ok': 'logged in',
  'login.failed': 'failed to log in',
  'login.locked': 'was locked out',
  logout: 'logged out',
  'logout.all': 'logged out everywhere',
  'setup.done': 'set up the first owner',
  'setup.failed': 'entered a wrong setup code',
  'user.created': 'created a user',
  'user.updated': 'updated a user',
  'user.role_changed': 'changed a role',
  'user.disabled': 'disabled a user',
  'user.enabled': 'enabled a user',
  'user.deleted': 'deleted a user',
  'user.unlocked': 'unlocked a user',
  'password.changed': 'changed their password',
  'password.change_failed': 'entered a wrong current password',
  'password.reset': 'reset a password',
  'token.created': 'created a token',
  'token.revoked': 'revoked a token',
  'token.imported': 'imported the shared MCP token',
  'token.rejected': 'a token was refused',
  'token.create_failed': 'entered a wrong password creating a token',
  'access.denied': 'was refused access',
};

export function UsersPage() {
  const canManage = useCan('users');
  const [tab, setTab] = useState(0);
  if (!canManage) return <NoAccess what="user management" />;
  return (
    <Stack spacing={2} sx={{ maxWidth: 1000 }}>
      <Typography variant="h4" component="h1">
        Users and activity
      </Typography>
      <Tabs value={tab} onChange={(_e, v: number) => setTab(v)} aria-label="Users and activity">
        <Tab label="Users" id="users-tab" aria-controls="users-panel" />
        <Tab label="Activity" id="activity-tab" aria-controls="activity-panel" />
      </Tabs>
      <Box role="tabpanel" id={tab === 0 ? 'users-panel' : 'activity-panel'} aria-labelledby={tab === 0 ? 'users-tab' : 'activity-tab'}>
        {tab === 0 ? <UsersTable /> : <ActivityLog />}
      </Box>
    </Stack>
  );
}

type Pending = { kind: 'delete' | 'reset'; user: PublicUser } | null;

export function UsersTable() {
  const qc = useQueryClient();
  const me = useSession((s) => s.user);
  const q = useQuery({ queryKey: USERS_KEY, queryFn: async () => (await listUsers()).data.users });
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<{ title: string; value: string; note: string } | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  // Keep the last target for the dialog's closing transition (no "undefined").
  const [shown, setShown] = useState<NonNullable<Pending> | null>(null);
  const ask = (p: NonNullable<Pending>) => {
    setShown(p);
    setPending(p);
  };
  // Review patch 17: the activity log reflects the owner's own actions too.
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: USERS_KEY }), qc.invalidateQueries({ queryKey: AUDIT_KEY })]);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(message(err));
    }
  };

  if (q.isError) return q.error instanceof ApiError && q.error.problem.type === AUTH_ERROR_TYPES.forbidden ? <NoAccess what="user management" /> : <Alert severity="error">{message(q.error)}</Alert>;
  return (
    <Stack spacing={2}>
      {error ? <Alert severity="error" role="alert" onClose={() => setError(null)}>{error}</Alert> : null}
      <Box>
        <Button variant="contained" onClick={() => setAdding(true)}>
          Add user
        </Button>
      </Box>
      {/* Story 29.9 — the wider table scrolls inside its frame on phones (ui-rules §4.1). */}
      <Box sx={{ overflowX: 'auto', maxWidth: '100%' }}>
      <Table size="small" aria-label="Users">
        <TableHead>
          <TableRow>
            <TableCell>User</TableCell>
            <TableCell>Role</TableCell>
            <TableCell>Status</TableCell>
            <TableCell>Workspace</TableCell>
            <TableCell>Last login</TableCell>
            <TableCell align="right">Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {(q.data ?? []).map((u) => (
            <TableRow key={u.id}>
              <TableCell>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{u.display_name}</Typography>
                <Typography variant="caption" color="text.secondary">{u.username}{u.id === me?.id ? ' (you)' : ''}</Typography>
              </TableCell>
              <TableCell>
                {u.id === me?.id ? (
                  <Typography variant="body2">{u.role}</Typography>
                ) : (
                <TextField
                  select
                  size="small"
                  value={u.role}
                  onChange={(e) => void run(() => updateUser(u.id, { role: e.target.value as Role }))}
                  slotProps={{ htmlInput: { 'aria-label': `Role of ${u.username}` } }}
                >
                  {ROLES.map((r) => (
                    <MenuItem key={r} value={r}>{r}</MenuItem>
                  ))}
                </TextField>
                )}
              </TableCell>
              <TableCell>
                <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap' }}>
                  <Chip size="small" label={u.status} color={u.status === 'active' ? 'success' : 'default'} />
                  {u.locked ? <Chip size="small" label="locked" color="warning" /> : null}
                  {u.must_change_password ? <Chip size="small" label="temporary password" /> : null}
                </Stack>
              </TableCell>
              <TableCell>
                {/* Story 29.9 — an editor's changes can go to their own workspace, reviewed before main. */}
                {u.role === 'editor' ? (
                  <Switch
                    checked={!!u.default_branch}
                    onChange={(e) => void run(() => updateUser(u.id, { default_branch: e.target.checked ? `work/${u.username}/main` : null }))}
                    slotProps={{ input: { 'aria-label': `Workspace for ${u.username}` } }}
                    // Review 29.9 — a 40 × 40 px touch target (ui-rules §4.5); the track keeps its size.
                    sx={{ width: 60, height: 40, p: '13px', '& .MuiSwitch-switchBase': { p: '10px' } }}
                    data-testid={`workspace-${u.username}`}
                  />
                ) : (
                  <Typography variant="body2" color="text.secondary">—</Typography>
                )}
              </TableCell>
              <TableCell>{u.last_login_at ? new Date(u.last_login_at).toLocaleString() : 'never'}</TableCell>
              <TableCell align="right">
                {u.id === me?.id ? (
                  // Review 3-1: no role change, disable, reset or delete on your own row.
                  <Button size="small" component={RouterLink} to="/account/password">
                    Change password
                  </Button>
                ) : (
                <Stack direction="row" spacing={0.5} sx={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  {u.locked ? <Button size="small" onClick={() => void run(() => unlockUser(u.id))}>Unlock</Button> : null}
                  <Button size="small" onClick={() => void run(() => updateUser(u.id, { status: u.status === 'active' ? 'disabled' : 'active' }))}>
                    {u.status === 'active' ? 'Disable' : 'Enable'}
                  </Button>
                  <Button size="small" onClick={() => ask({ kind: 'reset', user: u })}>Reset password</Button>
                  <Button size="small" color="error" onClick={() => ask({ kind: 'delete', user: u })}>Delete</Button>
                </Stack>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      </Box>
      <Typography variant="body2" color="text.secondary">
        With a workspace, an editor’s changes go to their own branch; you review and merge them into main.
      </Typography>

      <AddUserDialog
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={async (u, temp) => {
          setAdding(false);
          setSecret({ title: `${u.display_name} can log in`, value: temp, note: 'Share it privately. It won’t be shown again; they must change it at first login.' });
          await refresh();
        }}
      />

      <AppDialog open={pending !== null} onClose={() => setPending(null)} aria-labelledby="confirm-user-title">
        <DialogTitle id="confirm-user-title">{shown?.kind === 'delete' ? `Delete ${shown.user.username}?` : `Reset ${shown?.user.username ?? ''}’s password?`}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {shown?.kind === 'delete'
              ? 'Their account, logins and tokens are removed. Their past changes stay in history.'
              : 'They get a temporary password and must choose a new one. Their logins end and all their tokens are revoked.'}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPending(null)}>Cancel</Button>
          <Button
            color={shown?.kind === 'delete' ? 'error' : 'primary'}
            variant="contained"
            onClick={async () => {
              const p = pending!;
              setPending(null);
              if (p.kind === 'delete') return run(() => deleteUser(p.user.id));
              await run(async () => {
                const { data } = await resetPassword(p.user.id);
                setSecret({ title: `New temporary password for ${p.user.display_name}`, value: data.temporary_password, note: 'Share it privately. It won’t be shown again. Their tokens were revoked.' });
              });
            }}
          >
            {shown?.kind === 'delete' ? 'Delete' : 'Reset password'}
          </Button>
        </DialogActions>
      </AppDialog>

      <AppDialog open={secret !== null} onClose={secretDialogClose(() => setSecret(null))} aria-labelledby="secret-title" fullWidth maxWidth="sm">
        <DialogTitle id="secret-title">{secret?.title}</DialogTitle>
        <DialogContent>{secret ? <OneTimeSecret label="Temporary password" value={secret.value} warning={secret.note} /> : null}</DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={() => setSecret(null)}>Done</Button>
        </DialogActions>
      </AppDialog>
    </Stack>
  );
}

function AddUserDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (u: PublicUser, temp: string) => void }) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const [email, setEmail] = useState('');
  const [commitEmail, setCommitEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clear = () => {
    setUsername('');
    setDisplayName('');
    setRole('viewer');
    setEmail('');
    setCommitEmail('');
    setError(null);
  };
  const close = () => {
    clear();
    onClose();
  };
  // Review patch 4: a direct call, not useMutation — the temporary password
  // must not stay in the react-query mutation cache.
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const { data } = await createUser({
        username,
        display_name: displayName,
        role,
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(commitEmail.trim() ? { commit_email: commitEmail.trim() } : {}),
      });
      clear();
      onCreated(data.user, data.temporary_password);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AppDialog open={open} onClose={close} aria-labelledby="add-user-title" fullWidth maxWidth="xs">
      <DialogTitle id="add-user-title">Add user</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
          <TextField label="Username" value={username} onChange={(e) => setUsername(e.target.value)} helperText="2–32 characters: a–z, 0–9, dot, dash, underscore" autoFocus fullWidth />
          <TextField label="Display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} fullWidth />
          <TextField select label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)} helperText={ROLE_HELP[role]} fullWidth>
            {ROLES.map((r) => (
              <MenuItem key={r} value={r}>{r}</MenuItem>
            ))}
          </TextField>
          <TextField label="Email (optional)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} fullWidth />
          <TextField label="Commit email (optional)" type="email" value={commitEmail} onChange={(e) => setCommitEmail(e.target.value)} helperText="Used as the author email of their changes; defaults from the username" fullWidth />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Cancel</Button>
        <Button variant="contained" disabled={!username || !displayName || busy} onClick={() => void add()}>
          Add
        </Button>
      </DialogActions>
    </AppDialog>
  );
}

export function ActivityLog() {
  const users = useQuery({ queryKey: USERS_KEY, queryFn: async () => (await listUsers()).data.users });
  const tokens = useQuery({ queryKey: ['auth', 'tokens', 'all'], queryFn: async () => (await listTokens(true)).data.tokens });
  const names = new Map((users.data ?? []).map((u) => [u.id, u.username]));
  const tokenNames = new Map((tokens.data ?? []).map((tk) => [tk.id, tk.name]));
  const who = (id: string | null) => (id === null ? 'someone' : id === 'cli' ? 'the command line' : id === 'system' ? 'the server' : (names.get(id) ?? 'a removed user'));
  const target = (r: AuditRow) => {
    if (!r.target) return '';
    if (names.has(r.target)) return names.get(r.target)!;
    if (tokenNames.has(r.target)) return `token “${tokenNames.get(r.target)}”`;
    if (r.target.startsWith('TK')) return 'a revoked token';
    return 'a removed user';
  };
  const q = useInfiniteQuery({
    queryKey: AUDIT_KEY,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam }) => (await listAudit(pageParam, 50)).data.rows,
    getNextPageParam: (last: AuditRow[]) => (last.length === 50 ? last[last.length - 1]!.id : undefined),
  });
  const rows = (q.data?.pages ?? []).flat();
  if (q.isError) return <Alert severity="error">{message(q.error)}</Alert>;
  if (users.isError) return <Alert severity="error">{message(users.error)}</Alert>;
  // Names first, so no row is labelled "a removed user" while users load.
  if (users.isPending || q.isPending || tokens.isPending) return <Typography variant="body2" color="text.secondary">Loading…</Typography>;
  return (
    <Stack spacing={1}>
      <Table size="small" aria-label="Activity">
        <TableHead>
          <TableRow>
            <TableCell>When</TableCell>
            <TableCell>Who</TableCell>
            <TableCell>What</TableCell>
            <TableCell>Target</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell>{new Date(r.at).toLocaleString()}</TableCell>
              <TableCell>{who(r.actor)}</TableCell>
              <TableCell>{ACTION_WORDS[r.action] ?? r.action}</TableCell>
              <TableCell>{r.target && r.target !== r.actor ? target(r) : ''}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {q.hasNextPage ? (
        <Box>
          <Button onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>
            Load more
          </Button>
        </Box>
      ) : null}
    </Stack>
  );
}
