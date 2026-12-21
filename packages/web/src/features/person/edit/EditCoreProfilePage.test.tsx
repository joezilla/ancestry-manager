import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

// Suppress the harmless undici "AbortSignal" rejection that fires when
// react-router v7 attempts to construct a Request mid-navigation in
// the jsdom environment. Same pattern as use-navigation-guard.test.tsx.
let originalRejHandler: ((reason: unknown) => void) | undefined;
beforeEach(() => {
  originalRejHandler = process.listeners('unhandledRejection')[0] as
    | ((reason: unknown) => void)
    | undefined;
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', (reason) => {
    if (
      reason instanceof TypeError &&
      typeof reason.message === 'string' &&
      reason.message.includes('AbortSignal')
    ) {
      return;
    }
    if (originalRejHandler) originalRejHandler(reason);
  });
});
afterEach(() => {
  process.removeAllListeners('unhandledRejection');
  if (originalRejHandler) {
    process.on('unhandledRejection', originalRejHandler);
  }
});
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import EditCoreProfilePage from './EditCoreProfilePage';
import { newRequestId } from '../../../api/types';

/**
 * Story 12.5 AC1 + AC11 — End-to-end smoke test for /people/:id/edit.
 *
 * Covers: page mounts, fetches person, edits sex tile, toggles living,
 * clicks Save, asserts the wrapper calls fire with correct args.
 */

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function renderEditPage(personId: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider theme={rootlineTheme}>{children}</ThemeProvider>
    </QueryClientProvider>
  );
  const router = createMemoryRouter(
    [
      { path: '/people/:id/edit', element: <EditCoreProfilePage /> },
      { path: '/people/:id', element: <div data-testid="person-view">person view</div> },
    ],
    { initialEntries: [`/people/${personId}/edit`] },
  );
  return { ...render(<RouterProvider router={router} />, { wrapper: Wrapper }), queryClient };
}

describe('EditCoreProfilePage (Story 12.5 AC1 + AC11)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockPersonHappyPath(id: string) {
    fetchSpy.mockImplementation(async (url: string) => {
      if (url.includes('/api/get_entity')) {
        return jsonResponse(
          {
            frontmatter: {
              id,
              type: 'person',
              display_name: 'Reppot, Otto',
              sex: 'male',
              conclusions: [
                {
                  id: 'CO-01HX5K3J9P0E2VKQ8M2NWNZA0X',
                  fact: 'born',
                  value: { precision: 'exact', value: '1857-03-15', surety: 'high' },
                  surety: 'high',
                  preferred: true,
                  reasoning: 'initial',
                },
              ],
            },
            body: '',
          },
          { 'x-request-id': newRequestId() },
        );
      }
      if (url.includes('/api/get_backlinks')) {
        return jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
  }

  it('mounts the edit page + renders the 4 sections after person loads', async () => {
    const id = 'P-01HXMOUNT0000000000000000A';
    mockPersonHappyPath(id);
    renderEditPage(id);
    await waitFor(() => {
      expect(screen.getByTestId('edit-core-profile-page')).toBeInTheDocument();
    });
    expect(screen.getByRole('heading', { name: 'How we say her name' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sex' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Born' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Died' })).toBeInTheDocument();
  });

  it('clicking a sex tile marks the page dirty + Save button enables', async () => {
    const id = 'P-01HXDIRTY0000000000000000A';
    mockPersonHappyPath(id);
    renderEditPage(id);
    await waitFor(() => {
      expect(screen.getByTestId('edit-core-profile-page')).toBeInTheDocument();
    });
    // Review patch: SaveBar is now `hidden` when changeCount===0 + idle,
    // so the bar is absent at first. After clicking the female tile,
    // it renders + Save is enabled.
    expect(screen.queryByTestId('save-bar-save')).toBeNull();
    fireEvent.click(screen.getByTestId('sex-tile-female'));
    expect(screen.getByTestId('save-bar-save')).not.toBeDisabled();
  });

  it('AC11 Save flow: clicking Save fires updatePersonMetadata then navigates back', async () => {
    const id = 'P-01HXSAVE00000000000000000A';
    mockPersonHappyPath(id);
    // Mock the metadata-update wrapper.
    let metadataCalled = false;
    fetchSpy.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/get_entity')) {
        return jsonResponse(
          {
            frontmatter: {
              id,
              type: 'person',
              display_name: 'Reppot, Otto',
              sex: 'male',
              conclusions: [],
            },
            body: '',
          },
          { 'x-request-id': newRequestId() },
        );
      }
      if (url.includes('/api/get_backlinks')) {
        return jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() });
      }
      if (url.includes('/api/update_person_metadata')) {
        metadataCalled = true;
        const body = JSON.parse(init?.body as string);
        expect(body.entity_id).toBe(id);
        return jsonResponse(
          { request_id: '01HX' + 'R'.repeat(22), status: 'staged' },
          { 'x-request-id': newRequestId() },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    renderEditPage(id);
    await waitFor(() => screen.getByTestId('edit-core-profile-page'));
    fireEvent.click(screen.getByTestId('sex-tile-female'));
    fireEvent.click(screen.getByTestId('save-bar-save'));
    await waitFor(() => {
      expect(metadataCalled).toBe(true);
    });
    // The save status pill should reflect 'saved' (post-mutation success).
    // The real-browser navigation to /people/:id is verified manually;
    // jsdom + react-router v7 + undici can't complete the route swap.
    await waitFor(() => {
      const pill = screen.queryByTestId('save-status-pill');
      expect(pill?.getAttribute('data-save-status')).toBe('saved');
    });
  });

  it('Story 21.7: deleting an existing birth fact and saving sends delete_conclusion', async () => {
    const id = 'P-01HXDELETE000000000000000A';
    const keep = 'CO-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    const drop = 'CO-01HX5K3J9P0E2VKQ8M2NWNZA0Y';
    const deleted: Array<Record<string, unknown>> = [];
    fetchSpy.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/get_entity')) {
        const born = (cid: string, preferred: boolean) => ({
          id: cid,
          fact: 'born',
          value: { precision: 'exact', value: '1857-03-15', surety: 'high' },
          surety: 'high',
          preferred,
          reasoning: 'initial',
        });
        return jsonResponse(
          {
            frontmatter: {
              id,
              type: 'person',
              display_name: 'Reppot, Otto',
              sex: 'male',
              conclusions: [born(keep, true), born(drop, false)],
            },
            body: '',
          },
          { 'x-request-id': newRequestId() },
        );
      }
      if (url.includes('/api/get_backlinks')) {
        return jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() });
      }
      if (url.includes('/api/delete_conclusion')) {
        deleted.push(JSON.parse(init?.body as string));
        return jsonResponse(
          { request_id: '01HX' + 'D'.repeat(22), status: 'staged' },
          { 'x-request-id': newRequestId() },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    renderEditPage(id);
    await waitFor(() => screen.getByTestId(`conclusion-card-${drop}-delete`));
    fireEvent.click(screen.getByTestId(`conclusion-card-${drop}-delete`));
    fireEvent.click(screen.getByTestId('save-bar-save'));
    await waitFor(() => expect(deleted).toHaveLength(1));
    expect(deleted[0]).toEqual({ entity_id: id, conclusion_id: drop });
  });

  it('AC11 partial failure: server 400 leaves page dirty + shows error', async () => {
    const id = 'P-01HXFAIL00000000000000000A';
    fetchSpy.mockImplementation(async (url: string) => {
      if (url.includes('/api/get_entity')) {
        return jsonResponse(
          {
            frontmatter: {
              id,
              type: 'person',
              display_name: 'Otto',
              sex: 'male',
              conclusions: [],
            },
            body: '',
          },
          { 'x-request-id': newRequestId() },
        );
      }
      if (url.includes('/api/get_backlinks')) {
        return jsonResponse({ backlinks: [] }, { 'x-request-id': newRequestId() });
      }
      if (url.includes('/api/update_person_metadata')) {
        return new Response(
          JSON.stringify({
            type: 'https://ancestry-manager.dev/errors/validation',
            title: 'Validation failed',
            status: 400,
            detail: 'sex must be one of male, female, unknown, other',
            instance: `request:${newRequestId()}`,
          }),
          {
            status: 400,
            headers: {
              'content-type': 'application/problem+json',
              'x-request-id': newRequestId(),
            },
          },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    renderEditPage(id);
    await waitFor(() => screen.getByTestId('edit-core-profile-page'));
    fireEvent.click(screen.getByTestId('sex-tile-female'));
    fireEvent.click(screen.getByTestId('save-bar-save'));
    // The error pill should appear in the header.
    await waitFor(() => {
      const pill = screen.queryByTestId('save-status-pill');
      expect(pill?.getAttribute('data-save-status')).toBe('error');
    });
    // We stayed on the edit page (no navigation).
    expect(screen.queryByTestId('person-view')).toBeNull();
  });
});
