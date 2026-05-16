import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { PlaceView } from './PlaceView';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-request-id': '01HXPLACETEST00000000000000' },
  });
}

function renderPlace(id: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={theme}>
        <PlaceView id={id} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe('PlaceView (Story 5.1)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the place display_name as h1', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        frontmatter: {
          id: 'PL-01HXPLACE00000000000000XY',
          type: 'place',
          schema_version: 1,
          display_name: 'Cologne',
          visibility: 'private',
          created: '2026-05-01T00:00:00.000Z',
          updated: '2026-05-01T00:00:00.000Z',
          created_by_kind: 'human',
          created_by_agent: null,
          names: [],
          hierarchy: [],
        },
        body: '',
      }),
    );
    renderPlace('PL-01HXPLACE00000000000000XY');
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'Cologne' })).toBeInTheDocument();
    });
  });

  it('renders name-history entries with their language and temporal bounds', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        frontmatter: {
          id: 'PL-01HXPLACE00000000000000XY',
          type: 'place',
          schema_version: 1,
          display_name: 'Kaliningrad',
          visibility: 'private',
          created: '2026-05-01T00:00:00.000Z',
          updated: '2026-05-01T00:00:00.000Z',
          created_by_kind: 'human',
          created_by_agent: null,
          names: [
            {
              name: 'Königsberg',
              language: 'de',
              to: { precision: 'exact', value: '1946-04-09', surety: 'high' },
            },
            {
              name: 'Kaliningrad',
              language: 'ru',
              from: { precision: 'exact', value: '1946-04-09', surety: 'high' },
            },
          ],
          hierarchy: [],
        },
        body: '',
      }),
    );
    renderPlace('PL-01HXPLACE00000000000000XY');
    await waitFor(() => {
      expect(screen.getByText('Königsberg')).toBeInTheDocument();
    });
    expect(screen.getAllByText('Kaliningrad').length).toBeGreaterThan(0);
    // Language chips
    expect(screen.getByLabelText('language: de')).toBeInTheDocument();
    expect(screen.getByLabelText('language: ru')).toBeInTheDocument();
    // Temporal bounds rendered
    expect(screen.getByText(/until 1946-04-09/i)).toBeInTheDocument();
    expect(screen.getByText(/from 1946-04-09/i)).toBeInTheDocument();
  });

  it('renders the empty-state when names[] is empty', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        frontmatter: {
          id: 'PL-01HXPLACE00000000000000XY',
          type: 'place',
          schema_version: 1,
          display_name: 'Cologne',
          visibility: 'private',
          created: '2026-05-01T00:00:00.000Z',
          updated: '2026-05-01T00:00:00.000Z',
          created_by_kind: 'human',
          created_by_agent: null,
          names: [],
          hierarchy: [],
        },
        body: '',
      }),
    );
    renderPlace('PL-01HXPLACE00000000000000XY');
    await waitFor(() => {
      expect(screen.getByText(/No name history recorded yet/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/No parent places recorded/i)).toBeInTheDocument();
  });

  it('renders coordinates section when coordinates are present', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        frontmatter: {
          id: 'PL-01HXPLACE00000000000000XY',
          type: 'place',
          schema_version: 1,
          display_name: 'Cologne',
          visibility: 'private',
          created: '2026-05-01T00:00:00.000Z',
          updated: '2026-05-01T00:00:00.000Z',
          created_by_kind: 'human',
          created_by_agent: null,
          names: [],
          hierarchy: [],
          coordinates: { latitude: 50.9375, longitude: 6.9603, precision_meters: 250 },
        },
        body: '',
      }),
    );
    renderPlace('PL-01HXPLACE00000000000000XY');
    await waitFor(() => {
      expect(screen.getByText(/50\.9375.*6\.9603/)).toBeInTheDocument();
    });
    expect(screen.getByText(/±250m/)).toBeInTheDocument();
  });

  it('Edit button toggles the editor', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        frontmatter: {
          id: 'PL-01HXPLACE00000000000000XY',
          type: 'place',
          schema_version: 1,
          display_name: 'Cologne',
          visibility: 'private',
          created: '2026-05-01T00:00:00.000Z',
          updated: '2026-05-01T00:00:00.000Z',
          created_by_kind: 'human',
          created_by_agent: null,
          names: [],
          hierarchy: [],
        },
        body: '',
      }),
    );
    renderPlace('PL-01HXPLACE00000000000000XY');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /edit place metadata/i })).toBeInTheDocument();
    });
    screen.getByRole('button', { name: /edit place metadata/i }).click();
    await waitFor(() => {
      expect(screen.getByRole('form', { name: /edit place metadata/i })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /save place metadata/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /cancel place edit/i })).toBeInTheDocument();
  });
});
