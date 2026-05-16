import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { HeirloomsTab } from './HeirloomsTab';

vi.mock('../../api/entities', () => ({
  getArtifactsList: vi.fn(),
  getArtifactById: vi.fn(),
  getPersonById: vi.fn(),
}));

import { getArtifactsList, getArtifactById, getPersonById } from '../../api/entities';

function freshClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
}

function renderWith(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <QueryClientProvider client={freshClient()}>{ui}</QueryClientProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

const PERSON_ID = 'P-01HXFOCAL000000000000000A';

beforeEach(() => {
  (getArtifactsList as unknown as ReturnType<typeof vi.fn>).mockReset();
  (getArtifactById as unknown as ReturnType<typeof vi.fn>).mockReset();
  (getPersonById as unknown as ReturnType<typeof vi.fn>).mockReset();
  (getPersonById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    data: { frontmatter: { id: 'P-X', display_name: 'X' } },
    requestId: 'r',
  });
});

describe('HeirloomsTab', () => {
  it('renders empty state when no artifacts have this person in custody', async () => {
    (getArtifactsList as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { rows: [], total: 0 },
      requestId: 'r',
    });
    renderWith(<HeirloomsTab personId={PERSON_ID} isLoading={false} />);
    await waitFor(() => {
      expect(screen.getByText('This person holds no recorded heirlooms.')).toBeInTheDocument();
    });
  });

  it('renders an ArtifactCard for each artifact where the person is in custody_chain', async () => {
    (getArtifactsList as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        rows: [
          { id: 'A-01', type: 'artifact', display_name: 'Family bible' } as never,
        ],
        total: 1,
      },
      requestId: 'r',
    });
    (getArtifactById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        frontmatter: {
          id: 'A-01',
          type: 'artifact',
          display_name: 'Family bible',
          description: 'Leather-bound Reppot family bible',
          artifact_type: 'bible',
          custody_chain: [
            { id: 'c1', kind: 'owned-by', surety: 'high', person_id: PERSON_ID, created: '2026-01-01T00:00:00Z', created_by: { kind: 'human' } },
          ],
        },
        body: '',
      },
      requestId: 'r',
    });
    renderWith(<HeirloomsTab personId={PERSON_ID} isLoading={false} />);
    await waitFor(() => {
      expect(screen.getByTestId('artifact-card-A-01')).toBeInTheDocument();
    });
    expect(screen.getByText(/Leather-bound Reppot family bible/)).toBeInTheDocument();
  });

  it('shows the "+N more, view all artifacts" affordance when matches exceed 50', async () => {
    // Build 60 rows; each has the focal person in custody.
    const rows = Array.from({ length: 60 }, (_, i) => ({
      id: `A-${String(i).padStart(2, '0')}`,
      type: 'artifact' as const,
      display_name: `Artifact ${i}`,
    }));
    (getArtifactsList as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { rows, total: 60 },
      requestId: 'r',
    });
    (getArtifactById as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (id: string) => ({
        data: {
          frontmatter: {
            id,
            type: 'artifact',
            display_name: `Artifact ${id}`,
            custody_chain: [
              { id: 'c', kind: 'owned-by', surety: 'medium', person_id: PERSON_ID, created: '2026-01-01T00:00:00Z', created_by: { kind: 'human' } },
            ],
          },
          body: '',
        },
        requestId: 'r',
      }),
    );
    renderWith(<HeirloomsTab personId={PERSON_ID} isLoading={false} />);
    await waitFor(() => {
      expect(screen.getByTestId('heirlooms-overflow')).toBeInTheDocument();
    });
    expect(screen.getByTestId('heirlooms-overflow').textContent).toContain('10 more');
  });
});
