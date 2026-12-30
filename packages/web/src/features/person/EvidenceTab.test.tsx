import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { EvidenceTab } from './EvidenceTab';
import type { Backlink } from '../backlinks/types';

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/entities')>();
  return { ...actual, getSourceById: vi.fn(), getPersonById: vi.fn() };
});

import { getSourceById, getPersonById } from '../../api/entities';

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

beforeEach(() => {
  (getSourceById as unknown as ReturnType<typeof vi.fn>).mockReset();
  (getPersonById as unknown as ReturnType<typeof vi.fn>).mockReset();
  (getPersonById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    data: { frontmatter: { id: 'P-X', display_name: 'X', relations: [] } },
    requestId: 'r',
  });
});

const PERSON_ID = 'P-01HX6_4PERSONVIEW00000000A';
const SOURCE_ID = 'S-01HX6_4SOURCEMATCH00000000';

describe('EvidenceTab', () => {
  it('renders "No sources cite this person yet" when backlinks is empty', () => {
    renderWith(
      <EvidenceTab
        personId={PERSON_ID}
        backlinks={[]}
        backlinksError={null}
        personDisplayName="Otto"
        isLoading={false}
      />,
    );
    expect(screen.getByText(/No sources cite this person yet/)).toBeInTheDocument();
  });

  it('renders a SourceCard per explicit-link source (S- prefix only)', async () => {
    (getSourceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        frontmatter: {
          id: SOURCE_ID,
          type: 'source',
          title: 'Parish register',
          evidence: [
            {
              id: 'EV-01',
              statement: 'Margaret born in Skibbereen.',
              surety: 'high',
              subject_refs: [PERSON_ID],
              created: '2026-01-01T00:00:00Z',
              created_by: { kind: 'human' },
            },
          ],
        },
        body: '',
      },
      requestId: 'r',
    });
    const backlinks: Backlink[] = [
      {
        source_id: SOURCE_ID,
        link_kind: 'explicit',
        display_name: 'Parish register',
        source_tags: [],
        matched_tags: [],
      },
    ];
    renderWith(
      <EvidenceTab
        personId={PERSON_ID}
        backlinks={backlinks}
        backlinksError={null}
        personDisplayName="Otto"
        isLoading={false}
      />,
    );
    await waitFor(() => {
      expect(screen.getByText('Margaret born in Skibbereen.')).toBeInTheDocument();
    });
    expect(screen.getByTestId(`source-card-${SOURCE_ID}`)).toBeInTheDocument();
    // Delete buttons render but are disabled (update_source_metadata whitelist gap).
    // Rootline 2.0: no disabled "coming soon" delete buttons (docs/ui/ui-rules.md §1.5).
    expect(screen.queryByLabelText(/Delete source backlink/i)).toBeNull();
  });

});
