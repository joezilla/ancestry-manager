/**
 * The Claude Code plugin's install lines and the server address it asks for,
 * each with a copy button. Shown in Settings → MCP over HTTP (owner) and on
 * Personal tokens (every signed-in user). It never shows a token: the plugin
 * asks for it itself and keeps it in the keychain, so a token on screen next
 * to these lines would only invite pasting it into a chat or a shell.
 */
import { useState, type ReactNode } from 'react';
import { Box, IconButton, Link, Stack, Tooltip, Typography } from '@mui/material';
import { Icon, copyText } from '../../ui';

/** Typed one at a time in Claude Code: a copy button per line, so a paste never carries both. */
export const PLUGIN_MARKETPLACE_LINE = '/plugin marketplace add joezilla/otlet';
export const PLUGIN_INSTALL_LINE = '/plugin install otlet@otlet';
/** The MCP path the plugin appends to the address (`plugins/otlet/.mcp.json`). */
export const PLUGIN_MCP_PATH = '/mcp';

/** The plugin's address option: the server's root, without the /mcp path the plugin adds. */
export function pluginServerAddress(mcpUrl: string): string {
  return mcpUrl.endsWith(PLUGIN_MCP_PATH) ? mcpUrl.slice(0, mcpUrl.length - PLUGIN_MCP_PATH.length) : mcpUrl;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
/** A loopback name, as `location.hostname` gives it (IPv6 in brackets). */
export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK.has(hostname) || /^127\.\d+\.\d+\.\d+$/.test(hostname);
}

export function CopyBlock({ label, text, testId }: { label: string; text: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Box data-testid={testId}>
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

/**
 * The plugin block: intro, the two lines, the address, then `tokenHint`
 * (where the token comes from differs by screen and mode) and what happens
 * after install.
 */
export function ClaudePluginLines({ address, tokenHint, before }: { address: string; tokenHint: ReactNode; before?: ReactNode }) {
  return (
    <Stack spacing={1.5} data-testid="claude-plugin-lines">
      <Typography variant="body2" color="text.secondary">
        The Otlet plugin for Claude Code (and Claude Desktop&apos;s Code tab) connects to this archive and adds the
        research skills. Type these two lines in Claude Code, one at a time:
      </Typography>
      {before}
      <CopyBlock label="Add the marketplace" text={PLUGIN_MARKETPLACE_LINE} testId="plugin-line-marketplace" />
      <CopyBlock label="Install the plugin" text={PLUGIN_INSTALL_LINE} testId="plugin-line-install" />
      <Box>
        <CopyBlock label="Server address" text={address} testId="plugin-server-address" />
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
          The plugin asks for it first: where you open Otlet, without /mcp.
        </Typography>
      </Box>
      <Typography variant="body2" color="text.secondary" data-testid="plugin-token-hint">
        {tokenHint}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Claude Code keeps the token in the macOS keychain, otherwise in its credentials file. After installing, run{' '}
        <code>/reload-plugins</code> or restart Claude Code. To change the address or token later: <code>/plugin</code>, Installed, otlet, Configure options.{' '}
        <Link href="https://getotlet.com/docs/ai/claude-plugin/" target="_blank" rel="noopener noreferrer">
          More about the plugin
        </Link>
      </Typography>
    </Stack>
  );
}
