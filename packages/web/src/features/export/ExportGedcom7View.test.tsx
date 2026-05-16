import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { ExportGedcom7View } from './ExportGedcom7View';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import type { ProblemDetails } from '../../api/problem-details';

function jsonResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function problemResponse(pd: ProblemDetails): Response {
  return new Response(JSON.stringify(pd), {
    status: pd.status,
    headers: {
      'content-type': 'application/problem+json',
      'x-request-id': '01HXVIEWERROR000000000000A',
    },
  });
}

function renderView() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={theme}>
        <ExportGedcom7View />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

const SUCCESS_BODY = {
  ok: true as const,
  gedcom_file_path: 'exports/ancestry-manager-2026-05-14T15-00-00-000Z.ged',
  fidelity_report_path: 'reports/gedcom-export-2026-05-14T15-00-00-000Z.md',
  commit_sha: '0123456789abcdef0123456789abcdef01234567',
  entities_emitted: { persons: 3, sources: 1, artifacts: 2, places: 0, events: 0 },
  fidelity_summary: { field_dropped: 2 },
  replayed: false,
};

describe('ExportGedcom7View (Story 7.7)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders title + enabled Export now button initially', () => {
    renderView();
    expect(screen.getByRole('heading', { level: 1, name: 'Export GEDCOM 7' })).toBeDefined();
    const btn = screen.getByRole('button', { name: 'Export now' });
    expect(btn).toBeDefined();
    expect((btn as HTMLButtonElement).disabled).toBe(false);
  });

  it('on success: renders the result panel with paths, commit SHA prefix, entity counts, and a fidelity chip', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse(SUCCESS_BODY, { 'x-request-id': '01HXVIEW00OK000000000000AA' }));
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Export now' }));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Export result' })).toBeDefined();
    });
    // SHA truncated to 7 chars.
    expect(screen.getByText('0123456')).toBeDefined();
    expect(screen.getByText(SUCCESS_BODY.gedcom_file_path)).toBeDefined();
    expect(screen.getByText(SUCCESS_BODY.fidelity_report_path)).toBeDefined();
    // Pluralization is correct: 3 persons (plural), 1 source (singular), 2 artifacts.
    expect(screen.getByText(/Wrote 3 persons \+ 1 source to/)).toBeDefined();
    expect(screen.getByText(/2 artifacts, 0 places, 0 events/)).toBeDefined();
    // Fidelity chip rendered for the one non-zero category.
    expect(screen.getByText('Fields dropped: 2')).toBeDefined();
  });

  it('disables the button + shows a spinner while pending', async () => {
    // Never resolve — keep the mutation pending.
    fetchSpy.mockImplementationOnce(() => new Promise(() => {}));
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Export now' }));
    await waitFor(() => {
      const pendingBtn = screen.getByRole('button', { name: /Exporting/ });
      expect((pendingBtn as HTMLButtonElement).disabled).toBe(true);
    });
    // The MUI CircularProgress renders an element with role="progressbar".
    expect(screen.getByRole('progressbar')).toBeDefined();
  });

  it('on error: renders ProblemDetailsDisplay', async () => {
    const pd: ProblemDetails = {
      type: 'https://ancestry-manager.dev/errors/internal',
      title: 'GEDCOM 7 export failed',
      status: 500,
      detail: 'export_gedcom_7: simulated failure',
      instance: 'request:01HXVIEWERROR000000000000A',
    };
    fetchSpy.mockResolvedValueOnce(problemResponse(pd));
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Export now' }));
    await waitFor(() => {
      expect(screen.getByText('GEDCOM 7 export failed')).toBeDefined();
    });
    // Error rendered through ProblemDetailsDisplay (MUI Alert).
    expect(screen.getByRole('alert')).toBeDefined();
  });
});
