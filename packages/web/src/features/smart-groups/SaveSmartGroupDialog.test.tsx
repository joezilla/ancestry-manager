import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { SaveSmartGroupDialog } from './SaveSmartGroupDialog';

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useNavigate: () => mockNavigate };
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73TESTREQUEST00000000AA',
    },
  });
}

function renderDialog(initialQuery: string, onClose = vi.fn()): { onClose: ReturnType<typeof vi.fn> } {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ThemeProvider theme={theme}>
          <SaveSmartGroupDialog open initialQuery={initialQuery} onClose={onClose} />
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onClose };
}

describe('SaveSmartGroupDialog (Story 8.2 AC15)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    mockNavigate.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('disables Save until a name is entered', () => {
    renderDialog('Reppot AND Cologne');
    const saveBtn = screen.getByRole('button', { name: /^save$/i }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
  });

  it('navigates to /smart-groups/<new-id> on successful create', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        smart_group_id: 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
        name: 'Cologne Reppots',
        query: { text: 'Reppot AND Cologne' },
        commit_sha: 'abc',
        replayed: false,
      }),
    );
    const { onClose } = renderDialog('Reppot AND Cologne');
    const nameField = screen.getByRole('textbox', { name: /name/i }) as HTMLInputElement;
    fireEvent.change(nameField, { target: { value: 'Cologne Reppots' } });

    const saveBtn = screen.getByRole('button', { name: /^save$/i });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        '/smart-groups/SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
      );
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('renders ProblemDetailsDisplay on server error', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/validation',
          title: 'Validation failed',
          status: 400,
          detail: 'create_smart_group: name exceeds 200 chars',
          instance: 'request:01HX73TESTREQUEST00000000AA',
        }),
        {
          status: 400,
          headers: {
            'content-type': 'application/problem+json',
            'x-request-id': '01HX73TESTREQUEST00000000AA',
          },
        },
      ),
    );
    renderDialog('Reppot');
    const nameField = screen.getByRole('textbox', { name: /name/i }) as HTMLInputElement;
    fireEvent.change(nameField, { target: { value: 'x'.repeat(201) } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Validation failed/)).toBeDefined();
    });
  });
});
