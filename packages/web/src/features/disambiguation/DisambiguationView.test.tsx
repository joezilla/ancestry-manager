import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router';
import { DisambiguationView } from './DisambiguationView';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-request-id': '01HXDISAMBIGTEST00000000ABC' },
  });
}

function renderView(slug: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={theme}>
        <MemoryRouter>
          <DisambiguationView slug={slug} />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

function person(id: string, displayName: string): Record<string, unknown> {
  return {
    id,
    type: 'person',
    schema_version: 1,
    display_name: displayName,
    visibility: 'private',
    created: '2026-05-01T00:00:00.000Z',
    updated: '2026-05-01T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
    updated_by_kind: 'human',
    updated_by_agent: null,
    ancestry_record_id: null,
    file_path: `people/${id}.md`,
    source_type: null,
    tags: [],
  };
}

describe('DisambiguationView (Story 5.3)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the empty state when zero Persons match', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ rows: [], total: 0 }));
    renderView('john-doe');
    await waitFor(() => {
      expect(screen.getByText(/No people with the name/i)).toBeInTheDocument();
    });
  });

  it('renders "no conflicts" state when only one Person matches', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        rows: [person('P-01HXPERSON00000000000000A1', 'John Smith')],
        total: 1,
      }),
    );
    renderView('john-smith');
    await waitFor(() => {
      expect(screen.getByText(/No conflicts/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Only one person named/i)).toBeInTheDocument();
  });

  it('renders a row per Person when ≥2 match', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        rows: [
          person('P-01HXPERSON00000000000000A1', 'John Smith'),
          person('P-01HXPERSON00000000000000A2', 'John Smith'),
          person('P-01HXPERSON00000000000000A3', 'John Smith'),
        ],
        total: 3,
      }),
    );
    renderView('john-smith');
    await waitFor(() => {
      expect(screen.getByText(/3 people share this name/i)).toBeInTheDocument();
    });
    // One row per Person (each carries the data-person-row attribute).
    expect(document.querySelectorAll('[data-person-row]').length).toBe(3);
  });

  it('renders mark-different and mark-candidate buttons per pair', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        rows: [
          person('P-01HXPERSON00000000000000A1', 'John Smith'),
          person('P-01HXPERSON00000000000000A2', 'John Smith'),
        ],
        total: 2,
      }),
    );
    renderView('john-smith');
    await waitFor(() => {
      expect(
        screen.getByLabelText(/mark P-01HXPERSON00000000000000A2 as different from P-01HXPERSON00000000000000A1/i),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByLabelText(/mark P-01HXPERSON00000000000000A2 as candidate same as P-01HXPERSON00000000000000A1/i),
    ).toBeInTheDocument();
  });

  it('opens the reasoning dialog when "mark as candidate same" is clicked', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        rows: [
          person('P-01HXPERSON00000000000000A1', 'John Smith'),
          person('P-01HXPERSON00000000000000A2', 'John Smith'),
        ],
        total: 2,
      }),
    );
    renderView('john-smith');
    await waitFor(() => {
      expect(
        screen.getByLabelText(/mark P-01HXPERSON00000000000000A2 as candidate same/i),
      ).toBeInTheDocument();
    });
    screen.getByLabelText(/mark P-01HXPERSON00000000000000A2 as candidate same/i).click();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Mark as candidate same person/i })).toBeInTheDocument();
    });
    // Dialog has a Reasoning textarea + a disabled-until-filled Confirm.
    expect(screen.getByLabelText(/Reasoning/i)).toBeInTheDocument();
  });
});
