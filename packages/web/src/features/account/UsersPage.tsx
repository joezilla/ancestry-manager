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
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  Stack,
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
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createUser, deleteUser, listAudit, listUsers, resetPassword, unlockUser, updateUser, type AuditRow, type PublicUser, type Role } from '../../api/auth';
import { AUTH_ERROR_TYPES } from '../../api/auth-hooks';
import { ApiError } from '../../api/types';
import { useCan } from '../../auth/use-can';
import { NoAccess } from '../../auth/NoAccess';
import { useSession } from '../../auth/session-store';
import { OneTimeSecret } from './OneTimeSecret';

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
    return err.problem.detail;
  }
  return 'Something went wrong. Try again.';
}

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
  const refresh = () => qc.invalidateQueries({ queryKey: USERS_KEY });
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(message(err));
    }
  };

  if (q.isError) return <Alert severity="error">{message(q.error)}</Alert>;
  return (
    <Stack spacing={2}>
      {error ? <Alert severity="error" role="alert" onClose={() => setError(null)}>{error}</Alert> : null}
      <Box>
        <Button variant="contained" onClick={() => setAdding(true)}>
          Add user
        </Button>
      </Box>
      <Table size="small" aria-label="Users">
        <TableHead>
          <TableRow>
            <TableCell>User</TableCell>
            <TableCell>Role</TableCell>
            <TableCell>Status</TableCell>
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
              </TableCell>
              <TableCell>
                <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap' }}>
                  <Chip size="small" label={u.status} color={u.status === 'active' ? 'success' : 'default'} />
                  {u.locked ? <Chip size="small" label="locked" color="warning" /> : null}
                  {u.must_change_password ? <Chip size="small" label="temporary password" /> : null}
                </Stack>
              </TableCell>
              <TableCell>{u.last_login_at ? new Date(u.last_login_at).toLocaleString() : 'never'}</TableCell>
              <TableCell align="right">
                <Stack direction="row" spacing={0.5} sx={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  {u.locked ? <Button size="small" onClick={() => void run(() => unlockUser(u.id))}>Unlock</Button> : null}
                  <Button size="small" onClick={() => void run(() => updateUser(u.id, { status: u.status === 'active' ? 'disabled' : 'active' }))}>
                    {u.status === 'active' ? 'Disable' : 'Enable'}
                  </Button>
                  <Button size="small" onClick={() => setPending({ kind: 'reset', user: u })}>Reset password</Button>
                  <Button size="small" color="error" onClick={() => setPending({ kind: 'delete', user: u })}>Delete</Button>
                </Stack>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <AddUserDialog
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={async (u, temp) => {
          setAdding(false);
          setSecret({ title: `${u.display_name} can log in`, value: temp, note: 'Share it privately. It won’t be shown again; they must change it at first login.' });
          await refresh();
        }}
      />

      <Dialog open={pending !== null} onClose={() => setPending(null)} aria-labelledby="confirm-user-title">
        <DialogTitle id="confirm-user-title">{pending?.kind === 'delete' ? `Delete ${pending.user.username}?` : `Reset ${pending?.user.username}’s password?`}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {pending?.kind === 'delete'
              ? 'Their account, logins and tokens are removed. Their past changes stay in history.'
              : 'They get a temporary password and must choose a new one. Their logins end and all their tokens are revoked.'}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPending(null)}>Cancel</Button>
          <Button
            color={pending?.kind === 'delete' ? 'error' : 'primary'}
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
            {pending?.kind === 'delete' ? 'Delete' : 'Reset password'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={secret !== null} onClose={() => setSecret(null)} aria-labelledby="secret-title" fullWidth maxWidth="sm">
        <DialogTitle id="secret-title">{secret?.title}</DialogTitle>
        <DialogContent>{secret ? <OneTimeSecret label="Temporary password" value={secret.value} warning={secret.note} /> : null}</DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={() => setSecret(null)}>Done</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}

function AddUserDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (u: PublicUser, temp: string) => void }) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => createUser({ username, display_name: displayName, role }),
    onSuccess: ({ data }) => {
      setUsername('');
      setDisplayName('');
      setRole('viewer');
      setError(null);
      onCreated(data.user, data.temporary_password);
    },
    onError: (err) => setError(message(err)),
  });
  return (
    <Dialog open={open} onClose={onClose} aria-labelledby="add-user-title" fullWidth maxWidth="xs">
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
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!username || !displayName || m.isPending} onClick={() => m.mutate()}>
          Add
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function ActivityLog() {
  const users = useQuery({ queryKey: USERS_KEY, queryFn: async () => (await listUsers()).data.users });
  const names = new Map((users.data ?? []).map((u) => [u.id, u.username]));
  const who = (id: string | null) => (id === null ? 'someone' : id === 'cli' ? 'the command line' : id === 'system' ? 'the server' : (names.get(id) ?? 'a removed user'));
  const q = useInfiniteQuery({
    queryKey: ['auth', 'audit'],
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam }) => (await listAudit(pageParam, 50)).data.rows,
    getNextPageParam: (last: AuditRow[]) => (last.length === 50 ? last[last.length - 1]!.id : undefined),
  });
  const rows = (q.data?.pages ?? []).flat();
  if (q.isError) return <Alert severity="error">{message(q.error)}</Alert>;
  return (
    <Stack spacing={1}>
      <Table size="small" aria-label="Activity">
        <TableHead>
          <TableRow>
            <TableCell>When</TableCell>
            <TableCell>Who</TableCell>
            <TableCell>What</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell>{new Date(r.at).toLocaleString()}</TableCell>
              <TableCell>{who(r.actor)}</TableCell>
              <TableCell>
                {ACTION_WORDS[r.action] ?? r.action}
                {r.target && r.target !== r.actor && names.has(r.target) ? ` (${names.get(r.target)})` : ''}
              </TableCell>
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
