import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { DeleteSmartGroupConfirm } from './DeleteSmartGroupConfirm';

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

function renderDialog(onClose = vi.fn(), onDeleted = vi.fn()) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ThemeProvider theme={theme}>
          <DeleteSmartGroupConfirm
            open
            id={SG_ID}
            name="Cologne Reppots"
            onClose={onClose}
            onDeleted={onDeleted}
          />
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onClose, onDeleted };
}

describe('DeleteSmartGroupConfirm (Story 8.2 AC20)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the group name and the git-history acknowledgement copy', () => {
    renderDialog();
    expect(screen.getByText(/Cologne Reppots/)).toBeDefined();
    expect(screen.getByText(/commits the deletion to the data repo/)).toBeDefined();
  });

  it('Cancel closes the dialog without calling onDeleted', () => {
    const { onClose, onDeleted } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onClose).toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Delete fires the DELETE mutation and calls onDeleted on success', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        deleted: true,
        smart_group_id: SG_ID,
        commit_sha: 'abc',
        replayed: false,
      }),
    );
    const { onDeleted } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalled();
    });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('DELETE');
  });

  it('shows ProblemDetailsDisplay on server error', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/not-found',
          title: 'Not found',
          status: 404,
          detail: 'delete_smart_group: no Smart Group with id ' + SG_ID,
          instance: 'request:01HX73TESTREQUEST00000000AA',
        }),
        {
          status: 404,
          headers: {
            'content-type': 'application/problem+json',
            'x-request-id': '01HX73TESTREQUEST00000000AA',
          },
        },
      ),
    );
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Not found/)).toBeDefined();
    });
  });
});
