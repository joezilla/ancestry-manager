import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { rootlineTheme } from '../../theme/rootlineTheme';
import { claudeCodeCommand, claudeDesktopConfig, McpSettingsPanel } from './McpSettingsPanel';
import type { McpHttpStatus } from '../../api/settings';

const TOKEN = 'tok_0123456789abcdefghijklmnopqrstuvwxyzABCDE';
function status(over: Partial<{ http: Partial<McpHttpStatus['http']>; token: Partial<McpHttpStatus['token']> }> = {}): McpHttpStatus {
  return {
    http: { enabled: false, locked_by_environment: false, path: '/mcp', host: '127.0.0.1', port: 3000, network_exposed: false, ...over.http },
    token: { configured: false, source: null, hint: null, created_at: null, ...over.token },
    stdio: { enabled: true },
  };
}
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json', 'x-request-id': '01HXSETTINGS00000000000000' } });

let current: McpHttpStatus;
let calls: Array<{ method: string; url: string }>;
beforeEach(() => {
  current = status();
  calls = [];
  globalThis.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ method, url });
    if (url === '/api/settings/mcp' && method === 'GET') return Promise.resolve(json(current));
    if (url === '/api/settings/mcp' && method === 'PUT') {
      current = { ...current, http: { ...current.http, enabled: JSON.parse(init!.body as string).enabled } };
      return Promise.resolve(json(current));
    }
    if (url === '/api/settings/mcp/token' && method === 'POST') {
      current = { ...current, token: { configured: true, source: 'settings', hint: TOKEN.slice(-4), created_at: '2026-12-19T12:00:00.000Z' } };
      return Promise.resolve(json({ token: TOKEN, status: current }));
    }
    if (url === '/api/settings/mcp/token' && method === 'DELETE') {
      current = { ...current, token: { configured: false, source: null, hint: null, created_at: null } };
      return Promise.resolve(json(current));
    }
    return Promise.resolve(json({}, 404));
  });
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(() => vi.restoreAllMocks());

const renderPanel = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThemeProvider theme={rootlineTheme}>
        <McpSettingsPanel />
      </ThemeProvider>
    </QueryClientProvider>,
  );

describe('McpSettingsPanel', () => {
  it('switches MCP over HTTP on', async () => {
    renderPanel();
    const sw = await screen.findByRole('switch', { name: 'Enable MCP over HTTP' });
    expect((sw as HTMLInputElement).checked).toBe(false);
    fireEvent.click(sw);
    await waitFor(() => expect((screen.getByRole('switch') as HTMLInputElement).checked).toBe(true));
    expect(calls.some((c) => c.method === 'PUT')).toBe(true);
    expect(screen.getByText('On: http://127.0.0.1:3000/mcp')).toBeDefined();
  });

  it('generates a token, shows it once with copy, and fills it into the client configs', async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Generate token' }));
    expect(await screen.findByText(/Copy this token now/)).toBeDefined();
    expect(screen.getAllByText(new RegExp(TOKEN)).length).toBeGreaterThanOrEqual(3); // token + both snippets
    fireEvent.click(screen.getByRole('button', { name: 'Copy Token' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(TOKEN);
    expect(screen.getByText(new RegExp(`…${TOKEN.slice(-4)}`))).toBeDefined();
  });

  it('rotating asks for confirmation first', async () => {
    current = status({ token: { configured: true, source: 'settings', hint: 'abcd', created_at: '2026-12-01T00:00:00Z' } });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Rotate token' }));
    const dialog = screen.getByRole('dialog', { name: 'Rotate the token?' });
    expect(within(dialog).getByText(/ending in …abcd will stop working/)).toBeDefined();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rotate' }));
    expect(await screen.findByText(/Copy this token now/)).toBeDefined();
  });

  it('shows environment settings as locked', async () => {
    current = status({ http: { enabled: true, locked_by_environment: true }, token: { configured: true, source: 'environment', hint: 'wxyz' } });
    renderPanel();
    expect(((await screen.findByRole('switch')) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText('Set by MCP_TRANSPORT')).toBeDefined();
    expect(screen.getByText(/set by MCP_HTTP_TOKEN/)).toBeDefined();
    expect(screen.queryByRole('button', { name: /Rotate token|Generate token/ })).toBeNull();
  });

  it('warns when reachable from the network, and won\'t remove the token then', async () => {
    current = status({ http: { network_exposed: true, host: '0.0.0.0' }, token: { configured: true, source: 'settings', hint: 'abcd' } });
    renderPanel();
    expect(await screen.findByText(/Reachable from other machines \(HOST=0.0.0.0\)/)).toBeDefined();
    expect((screen.getByRole('button', { name: 'Remove token' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('builds client configs with and without a token', () => {
    expect(claudeCodeCommand('http://127.0.0.1:3000/mcp', null)).toBe('claude mcp add --transport http ancestry http://127.0.0.1:3000/mcp');
    expect(claudeCodeCommand('http://h:3000/mcp', 'T')).toContain('--header "Authorization: Bearer T"');
    const withToken = JSON.parse(claudeDesktopConfig('http://h:3000/mcp', 'T'));
    expect(withToken.mcpServers.ancestry).toEqual({
      command: 'npx',
      args: ['-y', 'mcp-remote', 'http://h:3000/mcp', '--header', 'Authorization:${AUTH_HEADER}'],
      env: { AUTH_HEADER: 'Bearer T' },
    });
    expect(JSON.parse(claudeDesktopConfig('http://h/mcp', null)).mcpServers.ancestry.env).toBeUndefined();
  });
});
