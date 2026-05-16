import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { EditSmartGroupDialog } from './EditSmartGroupDialog';
import type { SmartGroupDetail } from '../../api/smart-groups';

const DETAIL: SmartGroupDetail = {
  id: 'SG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
  name: 'Cologne Reppots',
  description: 'Born in Cologne',
  query: { text: 'Reppot AND Cologne' },
  created: '2026-05-15T00:00:00.000Z',
  updated: '2026-05-15T00:00:00.000Z',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX73TESTREQUEST00000000AA',
    },
  });
}

function renderDialog(onClose = vi.fn()): { onClose: ReturnType<typeof vi.fn> } {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ThemeProvider theme={theme}>
          <EditSmartGroupDialog open detail={DETAIL} onClose={onClose} />
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onClose };
}

describe('EditSmartGroupDialog (Story 8.2 AC20)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Save is disabled when nothing is dirty', () => {
    renderDialog();
    const save = screen.getByRole('button', { name: /^save$/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });

  it('Save fires the PATCH mutation with only the changed fields', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        smart_group_id: DETAIL.id,
        name: 'New name',
        description: DETAIL.description,
        query: DETAIL.query,
        fields_changed: ['name'],
        commit_sha: 'abc',
        replayed: false,
      }),
    );
    const { onClose } = renderDialog();
    const nameField = screen.getByRole('textbox', { name: /^name$/i }) as HTMLInputElement;
    fireEvent.change(nameField, { target: { value: 'New name' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    const body = JSON.parse(fetchSpy.mock.calls[0]?.[1].body as string);
    expect(body).toEqual({ name: 'New name' });
  });

  it('renders ProblemDetailsDisplay on server error', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/validation',
          title: 'Validation failed',
          status: 400,
          detail: 'update_smart_group: name must not be empty',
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
    renderDialog();
    const nameField = screen.getByRole('textbox', { name: /^name$/i }) as HTMLInputElement;
    fireEvent.change(nameField, { target: { value: 'New name' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Validation failed/)).toBeDefined();
    });
  });
});
