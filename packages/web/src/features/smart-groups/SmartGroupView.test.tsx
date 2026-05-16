import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { SmartGroupView } from './SmartGroupView';

const SG_ID = 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73TESTREQUEST00000000AA',
    },
  });
}

function urlAwareFetchMock(spy: ReturnType<typeof vi.fn>) {
  return (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    spy(url);
    if (url.startsWith(`/api/smart_groups/${SG_ID}`)) {
      return Promise.resolve(
        jsonResponse({
          id: SG_ID,
          name: 'Cologne Reppots',
          description: 'Born in Cologne',
          query: { text: 'Reppot AND Cologne' },
          created: '2026-05-15T00:00:00.000Z',
          updated: '2026-05-15T12:34:56.000Z',
        }),
      );
    }
    if (url.startsWith('/api/search')) {
      return Promise.resolve(
        jsonResponse({
          hits: [
            {
              id: 'P-01HX73PERSONA0000000000AAA',
              type: 'person',
              displayName: 'Otto Reppot',
              snippet: 'Otto <mark>Reppot</mark>',
              rank: -1,
            },
          ],
        }),
      );
    }
    return Promise.resolve(jsonResponse({}, 404));
  };
}

function renderView() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/smart-groups/${SG_ID}`]}>
        <ThemeProvider theme={theme}>
          <Routes>
            <Route path="/smart-groups/:id" element={<SmartGroupView />} />
          </Routes>
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SmartGroupView (Story 8.2 AC18)', () => {
  let urlSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    urlSpy = vi.fn();
    vi.stubGlobal('fetch', urlAwareFetchMock(urlSpy));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the Smart Group name and description', async () => {
    renderView();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Cologne Reppots/i, level: 1 })).toBeDefined();
    });
    expect(screen.getByText(/Born in Cologne/)).toBeDefined();
  });

  it('runs the saved query and renders one result row per hit', async () => {
    renderView();
    await waitFor(() => {
      expect(screen.getByText('Otto Reppot')).toBeDefined();
    });
    // Both /api/smart_groups/:id AND /api/search were called.
    const calls = urlSpy.mock.calls.map((c) => c[0] as string);
    expect(calls.some((u) => u.startsWith(`/api/smart_groups/${SG_ID}`))).toBe(true);
    expect(calls.some((u) => u.startsWith('/api/search'))).toBe(true);
  });

  it('Edit button opens the EditSmartGroupDialog', async () => {
    renderView();
    await waitFor(() => {
      expect(screen.getByText('Cologne Reppots')).toBeDefined();
    });
    const editBtn = screen.getByRole('button', { name: /edit smart group/i });
    fireEvent.click(editBtn);
    expect(screen.getByRole('heading', { name: /edit smart group/i })).toBeDefined();
  });

  it('Delete button opens the DeleteSmartGroupConfirm dialog', async () => {
    renderView();
    await waitFor(() => {
      expect(screen.getByText('Cologne Reppots')).toBeDefined();
    });
    const delBtn = screen.getByRole('button', { name: /delete smart group/i });
    fireEvent.click(delBtn);
    expect(screen.getByRole('heading', { name: /delete smart group\?/i })).toBeDefined();
  });
});
