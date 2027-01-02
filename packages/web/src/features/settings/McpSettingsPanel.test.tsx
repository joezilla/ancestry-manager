import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { mockFetch, reply, type FetchStub } from '../../test-utils/fetch';
import { renderWithProviders } from '../../test-utils/render';
import { claudeCodeCommand, claudeDesktopConfig, mcpClientUrl, McpSettingsPanel } from './McpSettingsPanel';
import { isLoopbackHost, PLUGIN_INSTALL_LINE, PLUGIN_MARKETPLACE_LINE, pluginServerAddress } from './ClaudePluginLines';
import type { McpHttpStatus } from '../../api/settings';

const TOKEN = 'tok_0123456789abcdefghijklmnopqrstuvwxyzABCDE';
function status(over: Partial<{ http: Partial<McpHttpStatus['http']>; token: Partial<McpHttpStatus['token']> }> = {}): McpHttpStatus {
  return {
    http: { enabled: false, locked_by_environment: false, path: '/mcp', host: '127.0.0.1', port: 3000, network_exposed: false, ...over.http },
    token: { configured: false, source: null, hint: null, created_at: null, ...over.token },
    stdio: { enabled: true },
  };
}
type TokenCreated = { token: string; status: McpHttpStatus };

let current: McpHttpStatus;
let api: FetchStub;
// The real settings client runs against typed route handlers (test-utils/fetch).
beforeEach(() => {
  current = status();
  api = mockFetch({
    'GET /api/settings/mcp': () => reply<McpHttpStatus>(current),
    'PUT /api/settings/mcp': ({ body }) => {
      current = { ...current, http: { ...current.http, enabled: (body as { enabled: boolean }).enabled } };
      return reply<McpHttpStatus>(current);
    },
    'POST /api/settings/mcp/token': () => {
      current = { ...current, token: { configured: true, source: 'settings', hint: TOKEN.slice(-4), created_at: '2026-12-19T12:00:00.000Z' } };
      return reply<TokenCreated>({ token: TOKEN, status: current });
    },
    'DELETE /api/settings/mcp/token': () => {
      current = { ...current, token: { configured: false, source: null, hint: null, created_at: null } };
      return reply<McpHttpStatus>(current);
    },
  });
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  expect(api.unhandled).toEqual([]);
});

const renderPanel = () => renderWithProviders(<McpSettingsPanel />);

describe('McpSettingsPanel', () => {
  it('switches MCP over HTTP on', async () => {
    renderPanel();
    const sw = await screen.findByRole('switch', { name: 'Enable MCP over HTTP' });
    expect((sw as HTMLInputElement).checked).toBe(false);
    fireEvent.click(sw);
    await waitFor(() => expect((screen.getByRole('switch') as HTMLInputElement).checked).toBe(true));
    expect(api.callsTo('PUT /api/settings/mcp').length > 0).toBe(true);
    expect(screen.getByText(`On: ${window.location.origin}/mcp`)).toBeDefined(); // jsdom's page is on a loopback name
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
    expect(api.callsTo('POST /api/settings/mcp/token').length > 0).toBe(false);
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
    expect(claudeCodeCommand('http://127.0.0.1:3000/mcp', null)).toBe('claude mcp add --transport http otlet http://127.0.0.1:3000/mcp');
    expect(claudeCodeCommand('http://h:3000/mcp', 'T')).toContain('--header "Authorization: Bearer T"');
    const withToken = JSON.parse(claudeDesktopConfig('http://h:3000/mcp', 'T'));
    expect(withToken.mcpServers.otlet).toEqual({
      command: 'npx',
      args: ['-y', 'mcp-remote@latest', 'http://h:3000/mcp', '--header', 'Authorization:${AUTH_HEADER}', '--no-oauth'],
      env: { AUTH_HEADER: 'Bearer T' },
    });
    expect(JSON.parse(claudeDesktopConfig('http://h/mcp', null)).mcpServers.otlet.env).toBeUndefined();
  });

  it('allows plain http in the Desktop bridge only for this computer', () => {
    const args = (url: string) => JSON.parse(claudeDesktopConfig(url, 'T')).mcpServers.otlet.args as string[];
    expect(args('http://127.0.0.1:3000/mcp')).toContain('--allow-http');
    expect(args('http://localhost:3000/mcp')).toContain('--allow-http');
    expect(args('http://192.0.2.10:3000/mcp')).not.toContain('--allow-http');
    expect(args('https://otlet.example.net/mcp')).not.toContain('--allow-http');
    expect(args('https://otlet.example.net/mcp')).toContain('--no-oauth');
  });

  const block = (id: string) => screen.getByTestId(id);
  const copyIn = (id: string) => within(block(id)).getByRole('button', { name: /^Copy / });

  it('offers each plugin line and the server address in its own copy block', async () => {
    current = status({ http: { enabled: true } });
    renderPanel();
    await screen.findByTestId('claude-plugin-lines');
    expect(within(block('plugin-line-marketplace')).getByText(PLUGIN_MARKETPLACE_LINE)).toBeDefined();
    expect(within(block('plugin-line-install')).getByText(PLUGIN_INSTALL_LINE)).toBeDefined();
    fireEvent.click(copyIn('plugin-line-marketplace'));
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(PLUGIN_MARKETPLACE_LINE);
    fireEvent.click(copyIn('plugin-line-install'));
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(PLUGIN_INSTALL_LINE);
    expect(within(block('plugin-server-address')).getByRole('button', { name: 'Copy Server address' })).toBeDefined();
    fireEvent.click(copyIn('plugin-server-address'));
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(window.location.origin);
    expect(within(block('plugin-server-address')).getByText(window.location.origin)).toBeDefined();
    expect(block('plugin-token-hint').textContent).toMatch(/Generate token above/);
    expect(screen.queryByTestId('mcp-plugin-http-off')).toBeNull();
  });

  it('asks to switch MCP over HTTP on first while it is off', async () => {
    renderPanel();
    expect((await screen.findByTestId('mcp-plugin-http-off')).textContent).toMatch(/Switch MCP over HTTP on first/);
  });

  it('never puts the token in the plugin block, even a fresh one', async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Generate token' }));
    expect(await screen.findByText(/Copy this token now/)).toBeDefined();
    expect(block('claude-plugin-lines').textContent).not.toContain(TOKEN);
    expect(block('plugin-token-hint').textContent).toMatch(/Rotate token above/);
  });

  it('points at MCP_HTTP_TOKEN when the token comes from the environment', async () => {
    current = status({ token: { configured: true, source: 'environment', hint: 'wxyz' } });
    renderPanel();
    const hint = (await screen.findByTestId('plugin-token-hint')).textContent;
    expect(hint).toMatch(/MCP_HTTP_TOKEN/);
    expect(hint).not.toMatch(/Generate token|Rotate token/);
  });

  it('in auth mode, points the plugin at a personal token with its scopes, and the address this browser used', async () => {
    current = { ...status({ http: { enabled: true, network_exposed: true, host: '0.0.0.0' } }), auth_mode: true };
    renderPanel();
    const hint = (await screen.findByTestId('plugin-token-hint')).textContent;
    expect(hint).toMatch(/personal token/);
    expect(hint).toMatch(/read and write/);
    fireEvent.click(copyIn('plugin-server-address'));
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(window.location.origin);
  });

  it('derives the plugin address and the client address', () => {
    expect(pluginServerAddress('http://127.0.0.1:3000/mcp')).toBe('http://127.0.0.1:3000');
    expect(pluginServerAddress('https://otlet.example.net/mcp')).toBe('https://otlet.example.net');
    const http = { network_exposed: false, port: 3000, path: '/mcp' };
    // A tunnel on another local port, or IPv6 loopback: keep the address the browser used.
    expect(mcpClientUrl(http, { origin: 'http://localhost:4000', hostname: 'localhost' })).toBe('http://localhost:4000/mcp');
    expect(mcpClientUrl(http, { origin: 'http://[::1]:3000', hostname: '[::1]' })).toBe('http://[::1]:3000/mcp');
    expect(mcpClientUrl(http, { origin: 'http://otlet.lan:3000', hostname: 'otlet.lan' })).toBe('http://127.0.0.1:3000/mcp');
    expect(mcpClientUrl({ ...http, network_exposed: true }, { origin: 'https://otlet.example.net', hostname: 'otlet.example.net' })).toBe('https://otlet.example.net/mcp');
    expect(isLoopbackHost('127.0.0.2')).toBe(true);
    expect(isLoopbackHost('192.168.1.5')).toBe(false);
  });
});
