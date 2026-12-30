import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../../api/health', () => ({
  getHealth: vi.fn(() =>
    Promise.resolve({
      data: { ok: true, version: 'v1.5.0-12-gabc1234', build: { revision: 'abc1234', built_at: '2026-12-30T09:00:00.000Z', started_at: '2026-12-30T09:05:00.000Z' }, status: 'ready', server_mode: false, blob_store: { configured: true } },
      request_id: 'x',
    }),
  ),
}));

import { AboutDialog, formatStamp } from './AboutDialog';
import { resolveMode, useColorMode } from '../../theme/color-mode';
import { buildRootlineTheme } from '../../theme/rootlineTheme';

describe('About dialog', () => {
  it("shows this web app's build (stamped at build time) and the server's", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AboutDialog open onClose={() => {}} />
      </QueryClientProvider>,
    );
    const web = screen.getByTestId('about-web');
    expect(within(web).getByText('test')).toBeInTheDocument(); // vitest.config.ts __BUILD_INFO__
    expect(within(web).getByText('abc1234')).toBeInTheDocument();
    expect(within(web).getByText(formatStamp('2026-12-30T10:00:00.000Z'))).toBeInTheDocument();
    const server = await screen.findByText('v1.5.0-12-gabc1234');
    expect(within(screen.getByTestId('about-server')).getByText(formatStamp('2026-12-30T09:00:00.000Z'))).toBeInTheDocument();
    expect(server).toBeInTheDocument();
    expect(within(screen.getByTestId('about-server')).getByText('local')).toBeInTheDocument();
  });

  it('formats missing or odd stamps plainly', () => {
    expect(formatStamp(null)).toBe('unknown');
    expect(formatStamp('soon')).toBe('soon');
  });
});

describe('colour mode', () => {
  beforeEach(() => {
    localStorage.clear();
    useColorMode.getState().set('light');
  });
  afterEach(() => document.documentElement.classList.remove('dark'));

  it('toggles html.dark and remembers the choice', () => {
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    useColorMode.getState().toggle();
    expect(useColorMode.getState().mode).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('rootline.colorMode')).toBe('dark');
    useColorMode.getState().toggle();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('"system" follows the system preference', () => {
    expect(resolveMode('system', true)).toBe('dark');
    expect(resolveMode('system', false)).toBe('light');
    expect(resolveMode('dark', false)).toBe('dark');
  });

  it('the dark theme has dark surfaces and light text', () => {
    const t = buildRootlineTheme('dark');
    expect(t.palette.mode).toBe('dark');
    expect(t.palette.background.default).toBe('#0e0e0c');
    expect(t.palette.text.primary).toBe('#f3f1ea');
    expect(buildRootlineTheme('light').palette.mode).toBe('light');
  });
});
