/**
 * `/settings/tokens`: personal tokens for MCP and the API.
 * A new token is shown once and held only in this component's state; it is
 * never written to the react-query cache, logs or storage.
 */
import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  FormLabel,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableContainer,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createToken, listTokens, revokeToken, type Role, type Scope, type TokenRecord } from '../../api/auth';
import { ApiError } from '../../api/types';
import { useSession } from '../../auth/session-store';
import { effectiveWorkspace, useCan } from '../../auth/use-can';
import { OneTimeSecret, secretDialogClose } from './OneTimeSecret';
import { AUTH_ERROR_TYPES } from '../../api/auth-hooks';
import { NoAccess } from '../../auth/NoAccess';
import { ClaudePluginLines } from '../settings/ClaudePluginLines';

const SCOPE_LABEL: Record<Scope, string> = { read: 'Read', write: 'Write (propose and edit)', approve: 'Approve and reject' };

/** What a role may grant (spec §6.3; ADR-P4: viewer read only). */
export function grantableScopes(role: Role | undefined): Scope[] {
  return role === 'owner' || role === 'editor' ? ['read', 'write', 'approve'] : ['read'];
}

const msg = (err: unknown) =>
  err instanceof ApiError && err.problem.detail?.trim() ? err.problem.detail : 'Something went wrong. Try again.';
const forbidden = (err: unknown) => err instanceof ApiError && err.problem.type === AUTH_ERROR_TYPES.forbidden;

/**
 * A token's `approve` is the switch for direct writes: an active
 * token that can write but not approve has its direct writes staged for review.
 * Marked once per token in the list.
 */
export function writesGoToReview(t: TokenRecord): boolean {
  return state(t).label === 'active' && t.effective_scopes.includes('write') && !t.effective_scopes.includes('approve');
}

const WRITES_GO_TO_REVIEW_WHY = 'This token can’t approve, so its changes to main wait in the review queue, also when a script asks to write directly, and it can’t delete records.';

function state(t: TokenRecord): { label: string; color: 'success' | 'default' | 'warning' } {
  if (t.revoked_at) return { label: 'revoked', color: 'default' };
  if (t.expires_at && Date.parse(t.expires_at) <= Date.now()) return { label: 'expired', color: 'default' };
  return { label: 'active', color: 'success' };
}

/** Which scopes to give the plugin's token, within what the role may grant. */
function pluginTokenHint(grantable: Scope[]): string {
  const scopes = grantable.includes('write')
    ? 'the read and write scopes (add approve only if Claude should approve when you ask)'
    : 'the read scope (your role can read only)';
  return `It then asks for the token: create one here with ${scopes}, and paste it alone, without "Bearer". MCP over HTTP must be switched on (Settings, by the owner).`;
}

export function TokensPage() {
  const role = useSession((s) => s.user?.role);
  // A workspace user's token writes on main are staged.
  const hasWorkspace = useSession((s) => effectiveWorkspace(s.user) !== null);
  const isOwner = useCan('users');
  const [all, setAll] = useState(false);
  const qc = useQueryClient();
  const key = ['auth', 'tokens', all ? 'all' : 'mine'] as const;
  const q = useQuery({ queryKey: key, queryFn: async () => (await listTokens(all)).data.tokens });
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<TokenRecord | null>(null);
  const [revokeShown, setRevokeShown] = useState<TokenRecord | null>(null); // survives the closing transition
  const [error, setError] = useState<string | null>(null);

  return (
    <Stack spacing={2} sx={{ maxWidth: 1000 }}>
      <Typography variant="h4" component="h1">
        Personal tokens
      </Typography>
      <Typography variant="body2" color="text.secondary">
        A token lets an AI agent or a script use MCP or the API as you, within your role and the scopes you choose. Send it as <code>Authorization: Bearer amt_…</code>.
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Tokens that can approve may also change main directly. A token that can only write proposes its changes to main for review and can’t delete records; its to-dos and uploads still apply at once.
      </Typography>
      {hasWorkspace ? (
        <Typography variant="body2" color="text.secondary" data-testid="tokens-workspace-note">
          You work in your own workspace, so your tokens’ changes to main wait in the review queue too, also when a script asks to write directly.
        </Typography>
      ) : null}
      {error ? <Alert severity="error" role="alert" onClose={() => setError(null)}>{error}</Alert> : null}
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
        <Button variant="contained" onClick={() => setCreating(true)}>
          Create token
        </Button>
        {isOwner ? <FormControlLabel control={<Switch checked={all} onChange={(e) => setAll(e.target.checked)} />} label="All users" /> : null}
      </Stack>
      {q.isError ? forbidden(q.error) ? <NoAccess /> : <Alert severity="error">{msg(q.error)}</Alert> : null}
      {/* The table scrolls inside its own frame, never the page (ui-rules 4.1). */}
      <TableContainer sx={{ overflowX: 'auto' }}>
      <Table size="small" aria-label="Tokens">
        <TableHead>
          <TableRow>
            <TableCell>Name</TableCell>
            {all ? <TableCell>User</TableCell> : null}
            <TableCell>Scopes</TableCell>
            <TableCell>Created</TableCell>
            <TableCell>Last used</TableCell>
            <TableCell>Expires</TableCell>
            <TableCell>State</TableCell>
            <TableCell align="right" />
          </TableRow>
        </TableHead>
        <TableBody>
          {(q.data ?? []).map((t) => {
            const st = state(t);
            const narrowed = t.effective_scopes.length !== t.scopes.length;
            return (
              <TableRow key={t.id}>
                <TableCell>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{t.name}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>…{t.hint}</Typography>
                </TableCell>
                {all ? <TableCell>{t.username}</TableCell> : null}
                <TableCell>
                  {t.effective_scopes.join(', ') || 'none'}
                  {narrowed ? <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>granted: {t.scopes.join(', ')}</Typography> : null}
                  {writesGoToReview(t) ? (
                    // The reason also opens on tap and keyboard focus (ui-rules 4.5).
                    <Tooltip title={WRITES_GO_TO_REVIEW_WHY} describeChild enterTouchDelay={0} leaveTouchDelay={4000}>
                      <Chip size="small" variant="outlined" color="warning" label="Writes go to review" tabIndex={0} sx={{ display: 'flex', width: 'fit-content', mt: 0.5 }} />
                    </Tooltip>
                  ) : null}
                </TableCell>
                <TableCell>{new Date(t.created_at).toLocaleDateString()}</TableCell>
                <TableCell>{t.last_used_at ? new Date(t.last_used_at).toLocaleString() : 'never'}</TableCell>
                <TableCell>{t.expires_at ? new Date(t.expires_at).toLocaleDateString() : 'never'}</TableCell>
                <TableCell><Chip size="small" label={st.label} color={st.color} /></TableCell>
                <TableCell align="right">{st.label === 'active' ? <Button size="small" color="error" onClick={() => {
                  setRevokeShown(t);
                  setRevoking(t);
                }}>Revoke</Button> : null}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      </TableContainer>

      <Box component="section" aria-labelledby="tokens-plugin-title" sx={{ pt: 2 }}>
        <Typography id="tokens-plugin-title" variant="h6" component="h2" gutterBottom>
          Use a token with the Claude Code plugin
        </Typography>
        {/* The address is the one this browser used: Otlet sits at the root of its host. */}
        <ClaudePluginLines address={window.location.origin} tokenHint={pluginTokenHint(grantableScopes(role))} />
      </Box>

      <CreateTokenDialog
        open={creating}
        role={role}
        onClose={() => setCreating(false)}
        onCreated={async (plain) => {
          setCreating(false);
          setCreated(plain);
          await qc.invalidateQueries({ queryKey: ['auth', 'tokens'] });
        }}
      />

      <AppDialog open={created !== null} onClose={secretDialogClose(() => setCreated(null))} aria-labelledby="token-created-title" fullWidth maxWidth="sm">
        <DialogTitle id="token-created-title">Your new token</DialogTitle>
        <DialogContent>
          {created ? (
            <Stack spacing={2} sx={{ pt: 1 }}>
              <OneTimeSecret label="Token" value={created} warning="Copy it now: it won’t be shown again." />
              <Typography variant="body2">
                <strong>Use it in the Claude plugin</strong> (below) or another MCP client, such as a custom connector in Claude Desktop&apos;s chat or claude.ai (sign-in method API key): point it at <code>{`${window.location.origin}/mcp`}</code> and send the header <code>Authorization: Bearer {'<token>'}</code>.
              </Typography>
            </Stack>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={() => setCreated(null)}>Done</Button>
        </DialogActions>
      </AppDialog>

      <AppDialog open={revoking !== null} onClose={() => setRevoking(null)} aria-labelledby="revoke-title">
        <DialogTitle id="revoke-title">Revoke “{revokeShown?.name ?? ''}”?</DialogTitle>
        <DialogContent>
          <DialogContentText>Anything using it stops working at once. This can’t be undone.</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRevoking(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={async () => {
              const t = revoking!;
              setRevoking(null);
              try {
                await revokeToken(t.id);
                await qc.invalidateQueries({ queryKey: ['auth', 'tokens'] });
              } catch (err) {
                setError(msg(err));
              }
            }}
          >
            Revoke
          </Button>
        </DialogActions>
      </AppDialog>
    </Stack>
  );
}

function CreateTokenDialog({ open, role, onClose, onCreated }: { open: boolean; role: Role | undefined; onClose: () => void; onCreated: (plain: string) => void }) {
  const grantable = grantableScopes(role);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<Scope[]>(['read']);
  const [expires, setExpires] = useState<string>('90');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reset = () => {
    setName('');
    setScopes(['read']);
    setExpires('90');
    setPassword('');
    setError(null);
  };
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const { data } = await createToken({ name, scopes, expires_days: expires === 'none' ? 'none' : Number(expires), current_password: password });
      reset();
      onCreated(data.token);
    } catch (err) {
      setPassword('');
      setError(msg(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AppDialog
      open={open}
      onClose={() => {
        // Once sent, the token exists; it is shown, not lost.
        if (busy) return;
        reset();
        onClose();
      }}
      aria-labelledby="create-token-title"
      fullWidth
      maxWidth="xs"
    >
      <DialogTitle id="create-token-title">Create token</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} helperText="Where it’s used, e.g. “Claude Desktop on my laptop”" autoFocus fullWidth />
          <Box component="fieldset" sx={{ border: 0, p: 0, m: 0 }}>
            <FormLabel component="legend">Scopes</FormLabel>
            <FormGroup>
              {grantable.map((s) => (
                <FormControlLabel
                  key={s}
                  label={SCOPE_LABEL[s]}
                  control={<Checkbox checked={scopes.includes(s)} onChange={(e) => setScopes((prev) => (e.target.checked ? [...prev, s] : prev.filter((x) => x !== s)))} />}
                />
              ))}
            </FormGroup>
          </Box>
          <TextField select label="Expires" value={expires} onChange={(e) => setExpires(e.target.value)} fullWidth>
            <MenuItem value="30">in 30 days</MenuItem>
            <MenuItem value="90">in 90 days</MenuItem>
            <MenuItem value="365">in a year</MenuItem>
            {role === 'owner' ? <MenuItem value="none">never</MenuItem> : null}
          </TextField>
          <TextField label="Your password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" helperText="Asked again to protect your account" fullWidth />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button
          disabled={busy}
          onClick={() => {
            reset();
            onClose();
          }}
        >
          Cancel
        </Button>
        <Button variant="contained" disabled={busy || !name.trim() || scopes.length === 0 || !password} onClick={() => void submit()}>
          {busy ? 'Creating…' : 'Create'}
        </Button>
      </DialogActions>
    </AppDialog>
  );
}
