/**
 * Settings → MCP over HTTP: switch the /mcp endpoint on or off, generate /
 * rotate / remove its bearer token, and copy the Claude Code plugin install
 * lines and ready-made client configs.
 *
 * The server stores only a hash of the token, so a freshly generated token is
 * shown here once (kept in component state until you leave the page).
 * Settings that come from the environment (MCP_TRANSPORT, MCP_HTTP_TOKEN) are
 * shown as such and can't be changed here; the bind address (HOST) needs a
 * restart, so it is displayed only. See docs/operating/mcp-over-http.md.
 */
import { useState } from 'react';
import {
  Alert,
  Link,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Skeleton,
  Stack,
  Switch,
  Tooltip,
  Typography,
} from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink } from '../../ui/Link';
import { generateMcpToken, getMcpSettings, removeMcpToken, setMcpEnabled, type McpHttpStatus } from '../../api/settings';
import { Icon, ProblemDetailsDisplay, copyText } from '../../ui';

const KEY = ['settings', 'mcp'] as const;

export function claudeCodeCommand(url: string, token: string | null): string {
  return `claude mcp add --transport http otlet ${url}` + (token ? ` \\\n  --header "Authorization: Bearer ${token}"` : '');
}
/** The Otlet plugin for Claude Code asks for the address and token itself, so its lines never carry the token. */
export const PLUGIN_INSTALL_LINES = '/plugin marketplace add joezilla/otlet\n/plugin install otlet@otlet';
/** The plugin's address option: the server's root, without the /mcp path the plugin adds. */
export function pluginServerAddress(mcpUrl: string, mcpPath: string): string {
  return mcpUrl.endsWith(mcpPath) ? mcpUrl.slice(0, mcpUrl.length - mcpPath.length) : mcpUrl;
}
export function claudeDesktopConfig(url: string, token: string | null): string {
  const args = ['-y', 'mcp-remote', url, ...(token ? ['--header', 'Authorization:${AUTH_HEADER}'] : [])];
  const server: Record<string, unknown> = { command: 'npx', args };
  if (token) server.env = { AUTH_HEADER: `Bearer ${token}` };
  return JSON.stringify({ mcpServers: { otlet: server } }, null, 2);
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Box>
      <Typography variant="overline" component="div" sx={{ color: 'var(--fg-3)' }}>
        {label}
      </Typography>
      <Box sx={{ position: 'relative', bgcolor: 'var(--surface-variant)', borderRadius: 1, p: 1.5, pr: 6 }}>
        <Box component="pre" sx={{ m: 0, fontFamily: 'var(--font-mono)', fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
          {text}
        </Box>
        <Tooltip title={copied ? 'Copied' : 'Copy'}>
          <IconButton
            size="small"
            aria-label={`Copy ${label}`}
            sx={{ position: 'absolute', top: 6, right: 6 }}
            onClick={() => {
              void copyText(text).then((ok) => {
                if (!ok) return;
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            <Icon name={copied ? 'check' : 'content_copy'} />
          </IconButton>
        </Tooltip>
      </Box>
    </Box>
  );
}

export function McpSettingsPanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: async ({ signal }) => (await getMcpSettings({ signal })).data });
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'rotate' | 'remove' | null>(null);
  const put = (s: McpHttpStatus) => qc.setQueryData(KEY, s);
  const toggle = useMutation({ mutationFn: async (enabled: boolean) => (await setMcpEnabled(enabled)).data, onSuccess: put });
  const generate = useMutation({
    mutationFn: async () => (await generateMcpToken()).data,
    onSuccess: (r) => {
      put(r.status);
      setFreshToken(r.token);
      setConfirm(null);
    },
  });
  const remove = useMutation({
    mutationFn: async () => (await removeMcpToken()).data,
    onSuccess: (s) => {
      put(s);
      setFreshToken(null);
      setConfirm(null);
    },
  });
  const error = toggle.error ?? generate.error ?? remove.error;

  if (q.isLoading) return <Skeleton variant="rounded" height={240} />;
  if (q.error || !q.data) {
    return <Alert severity="error">Couldn&apos;t load the MCP settings. Is the server running?</Alert>;
  }
  const s = q.data;
  // On a network bind (server mode), the address this browser used is the one to share.
  const url = s.http.network_exposed ? `${window.location.origin}${s.http.path}` : `http://127.0.0.1:${s.http.port}${s.http.path}`;
  const tokenForSnippet = freshToken ?? (s.token.configured || s.auth_mode ? '<your token>' : null);
  const envToken = s.token.source === 'environment';

  return (
    <Card variant="outlined">
      <CardContent>
        <Stack spacing={2.5}>
          <Box>
            <Typography variant="h6" component="h2">
              MCP over HTTP
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Lets Claude Code, Claude Desktop and other MCP clients use this archive&apos;s tools over HTTP at{' '}
              <code>{s.http.path}</code>. Write tools still stage their changes for your review.
              {s.stdio.enabled ? ' MCP over stdio is also on.' : ''}
            </Typography>
          </Box>

          {error && <ProblemDetailsDisplay error={error} />}

          <Box>
            <FormControlLabel
              control={
                <Switch
                  checked={s.http.enabled}
                  disabled={s.http.locked_by_environment || toggle.isPending}
                  onChange={(e) => toggle.mutate(e.target.checked)}
                  slotProps={{ input: { 'aria-label': 'Enable MCP over HTTP' } }}
                />
              }
              label={s.http.enabled ? `On: ${url}` : 'Off'}
            />
            {s.http.locked_by_environment && <Chip size="small" label="Set by MCP_TRANSPORT" sx={{ ml: 1 }} />}
          </Box>

          <Alert severity={s.http.network_exposed ? 'warning' : 'info'} icon={<Icon name={s.http.network_exposed ? 'public' : 'computer'} />}>
            {s.http.network_exposed
              ? `Reachable from other machines (HOST=${s.http.host}). Only /mcp is exposed, and only with the token. Use an SSH tunnel, Tailscale or HTTPS: plain http sends the token unencrypted.`
              : 'Only this computer can connect (bound to 127.0.0.1). To allow other machines, start the server with HOST=0.0.0.0 and a token.'}
          </Alert>

          {s.auth_mode ? (
            <Alert severity="info">
              In auth mode, MCP clients use <b>personal tokens</b>: each one acts as its user, within their role.{' '}
              <Link component={RouterLink} to="/settings/tokens">
                Create one under Personal tokens
              </Link>
              , then use it as the token below.
            </Alert>
          ) : (
          <Box>
            <Typography variant="subtitle2" component="h3" gutterBottom>
              Access token
            </Typography>
            {s.token.configured ? (
              <Typography variant="body2" color="text.secondary">
                Token ending in <b className="mono">…{s.token.hint}</b>
                {s.token.created_at ? `, created ${new Date(s.token.created_at).toLocaleString()}` : ''}
                {envToken ? ' (set by MCP_HTTP_TOKEN).' : '. Clients must send it as a bearer token.'}
              </Typography>
            ) : (
              <Typography variant="body2" color="text.secondary">
                No token: only clients on this computer, addressing it as localhost or 127.0.0.1, can connect.
              </Typography>
            )}
            {!envToken && (
              <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                <Button
                  variant="contained"
                  startIcon={<Icon name="key" />}
                  disabled={generate.isPending}
                  onClick={() => (s.token.configured ? setConfirm('rotate') : generate.mutate())}
                >
                  {s.token.configured ? 'Rotate token' : 'Generate token'}
                </Button>
                {s.token.configured && (
                  <Button color="error" disabled={remove.isPending || s.http.network_exposed} onClick={() => setConfirm('remove')}>
                    Remove token
                  </Button>
                )}
              </Stack>
            )}
          </Box>
          )}

          {freshToken && (
            <Alert severity="success" icon={<Icon name="key" />}>
              <Typography variant="body2" sx={{ mb: 1 }}>
                <b>Copy this token now.</b> It isn&apos;t stored and won&apos;t be shown again; if you lose it, rotate it.
              </Typography>
              <CopyBlock label="Token" text={freshToken} />
            </Alert>
          )}

          <Box>
            <Typography variant="subtitle2" component="h3" gutterBottom>
              Connect a client
            </Typography>
            <Stack spacing={1.5}>
              <Typography variant="body2" color="text.secondary">
                The Otlet plugin for Claude Code connects to this archive and adds the research skills. Type these lines in
                Claude Code:
              </Typography>
              <CopyBlock label="Claude Code plugin" text={PLUGIN_INSTALL_LINES} />
              <CopyBlock label="Server address (the plugin asks for it)" text={pluginServerAddress(url, s.http.path)} />
              <Typography variant="body2" color="text.secondary" data-testid="mcp-plugin-token-hint">
                {s.auth_mode
                  ? 'It then asks for the token: paste a personal token alone, without "Bearer". '
                  : 'It then asks for the token: paste the one from Generate token above, alone, without "Bearer". '}
                Claude Code keeps it in the macOS keychain, otherwise in its credentials file. To change either later:{' '}
                <code>/plugin</code>, Installed, otlet, Configure options.{' '}
                <Link href="https://getotlet.com/docs/ai/claude-plugin/" target="_blank" rel="noopener noreferrer">
                  More about the plugin
                </Link>
              </Typography>
              <Typography variant="subtitle2" component="h4" sx={{ pt: 1 }}>
                Or add the server by hand
              </Typography>
              <CopyBlock label="Claude Code" text={claudeCodeCommand(url, tokenForSnippet)} />
              <CopyBlock label="Claude Desktop (claude_desktop_config.json)" text={claudeDesktopConfig(url, tokenForSnippet)} />
              <Typography variant="caption" color="text.secondary">
                Claude Desktop launches the <code>mcp-remote</code> bridge (a community package); if it can&apos;t find{' '}
                <code>npx</code>, use its full path (for example from nvm) and restart Desktop. Details in
                docs/operating/mcp-over-http.md.
              </Typography>
            </Stack>
          </Box>
        </Stack>
      </CardContent>

      <AppDialog open={confirm !== null} onClose={() => setConfirm(null)}>
        <DialogTitle>{confirm === 'rotate' ? 'Rotate the token?' : 'Remove the token?'}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {confirm === 'rotate'
              ? `Clients using the token ending in …${s.token.hint} will stop working until you give them the new one.`
              : 'Clients will then connect without a token, and only from this computer.'}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)}>Cancel</Button>
          <Button
            variant="contained"
            color={confirm === 'remove' ? 'error' : 'primary'}
            onClick={() => (confirm === 'rotate' ? generate.mutate() : remove.mutate())}
          >
            {confirm === 'rotate' ? 'Rotate' : 'Remove'}
          </Button>
        </DialogActions>
      </AppDialog>
    </Card>
  );
}
