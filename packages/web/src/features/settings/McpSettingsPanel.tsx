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
  Skeleton,
  Stack,
  Switch,
  Typography,
} from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink } from '../../ui/Link';
import { generateMcpToken, getMcpSettings, removeMcpToken, setMcpEnabled, type McpHttpStatus } from '../../api/settings';
import { Icon, ProblemDetailsDisplay } from '../../ui';
import { ClaudePluginLines, CopyBlock, isLoopbackHost, pluginServerAddress } from './ClaudePluginLines';

/**
 * The MCP address to hand to clients. On a network bind, the address this
 * browser used; on a loopback bind opened through a loopback name (a tunnel's
 * port, localhost, ::1), also that; otherwise 127.0.0.1 and the server port.
 */
export function mcpClientUrl(http: { network_exposed: boolean; port: number; path: string }, location: { origin: string; hostname: string }): string {
  if (http.network_exposed || isLoopbackHost(location.hostname)) return `${location.origin}${http.path}`;
  return `http://127.0.0.1:${http.port}${http.path}`;
}

const KEY = ['settings', 'mcp'] as const;

export function claudeCodeCommand(url: string, token: string | null): string {
  return `claude mcp add --transport http otlet ${url}` + (token ? ` \\\n  --header "Authorization: Bearer ${token}"` : '');
}
/**
 * The local bridge for Claude Desktop's chat. `--allow-http` only for a plain
 * http address on this computer: elsewhere it would send the token across the
 * network unencrypted. `--no-oauth` turns a refused token into an error
 * instead of a browser sign-in Otlet doesn't offer (`@latest`: older
 * mcp-remote versions lack the flag).
 */
export function claudeDesktopConfig(url: string, token: string | null): string {
  let loopbackHttp = false;
  try {
    const u = new URL(url);
    loopbackHttp = u.protocol === 'http:' && isLoopbackHost(u.hostname);
  } catch {
    loopbackHttp = false;
  }
  const args = [
    '-y',
    'mcp-remote@latest',
    url,
    ...(token ? ['--header', 'Authorization:${AUTH_HEADER}'] : []),
    ...(loopbackHttp ? ['--allow-http'] : []),
    '--no-oauth',
  ];
  const server: Record<string, unknown> = { command: 'npx', args };
  if (token) server.env = { AUTH_HEADER: `Bearer ${token}` };
  return JSON.stringify({ mcpServers: { otlet: server } }, null, 2);
}

/** Where the plugin's token comes from, by mode and by how the token is set. */
function pluginTokenHint(s: McpHttpStatus): string {
  const paste = 'Paste it alone, without "Bearer".';
  if (s.auth_mode) {
    return `It then asks for the token: create a personal token under Personal tokens with the read and write scopes (add approve only if Claude should approve when you ask). ${paste}`;
  }
  if (s.token.source === 'environment') return `It then asks for the token: the one set in MCP_HTTP_TOKEN on the server. ${paste}`;
  if (s.token.configured) {
    return `It then asks for the token: the one you copied when it was generated. Lost it? Rotate token above (clients using the old one stop working). ${paste}`;
  }
  return `It then asks for the token: Generate token above and copy it. ${paste}`;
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
  const url = mcpClientUrl(s.http, window.location);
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
              <ClaudePluginLines
                address={pluginServerAddress(url)}
                before={
                  s.http.enabled ? null : (
                    <Alert severity="info" data-testid="mcp-plugin-http-off">
                      Switch MCP over HTTP on first (the switch above); the plugin connects through it.
                    </Alert>
                  )
                }
                tokenHint={pluginTokenHint(s)}
              />
              <Typography variant="subtitle2" component="h4" sx={{ pt: 1 }}>
                Or add the server by hand
              </Typography>
              <CopyBlock label="Claude Code" text={claudeCodeCommand(url, tokenForSnippet)} />
              <CopyBlock label="Claude Desktop chat (claude_desktop_config.json)" text={claudeDesktopConfig(url, tokenForSnippet)} />
              <Typography variant="caption" color="text.secondary" data-testid="mcp-desktop-caption">
                Desktop&apos;s Code tab uses the plugin above; if it shows Connect, don&apos;t press it (Otlet has no OAuth
                sign-in): set the plugin&apos;s address and token and restart Desktop. This config is for Desktop&apos;s chat
                on this computer: it launches the <code>mcp-remote</code> bridge (a community package); if Desktop can&apos;t
                find <code>npx</code>, use its full path (for example from nvm). For a server on another machine use an
                https address or a tunnel, never plain http across the network. Details, and claude.ai, in the{' '}
                <Link href="https://getotlet.com/docs/ai/claude-plugin/" target="_blank" rel="noopener noreferrer">
                  plugin guide
                </Link>
                .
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
