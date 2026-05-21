import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    expect(screen.getByLabelText(/Delete source backlink/i)).toBeDisabled();
  });

  it('renders the "Sources that mention but aren\'t wired" callout for tag-only sources', () => {
    const backlinks: Backlink[] = [
      {
        source_id: SOURCE_ID,
        link_kind: 'tag_match',
        display_name: 'Family Bible',
        source_tags: ['place:cologne'],
        matched_tags: ['place:cologne'],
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
    expect(screen.getByTestId('evidence-tab-mentions-callout')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Extract facts/i })).toBeDisabled();
  });

  // ── Story 6.4 migration ──────────────────────────────────────────────
  // The two integration tests below moved here from PersonView.test.tsx
  // per Story 12.3 AC11.

  it('Story 6.4: tag_match backlink renders a Promote button; clicking opens the dialog with matched-tags caption', async () => {
    const backlinks: Backlink[] = [
      {
        source_id: SOURCE_ID,
        link_kind: 'tag_match',
        display_name: 'Family Bible',
        source_tags: ['place:cologne', 'event:1900-census'],
        matched_tags: ['place:cologne'],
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
    expect(screen.getByText('Family Bible')).toBeInTheDocument();
    expect(screen.getByText('(tag match)')).toBeInTheDocument();
    const promote = screen.getByRole('button', { name: /Promote tag-match to Evidence/i });
    expect(promote).toBeInTheDocument();
    fireEvent.click(promote);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Matched on:/i)).toBeInTheDocument();
    expect(screen.getAllByText('place:cologne').length).toBeGreaterThanOrEqual(1);
  });

  it('Story 6.4: tag_match row with a non-Source source_id (Place) renders NO promote button', () => {
    const PLACE_ID = 'PL-01HX6_4PLACECOLOGNE000000';
    const backlinks: Backlink[] = [
      {
        source_id: PLACE_ID,
        link_kind: 'tag_match',
        display_name: 'Cologne, Germany',
        source_tags: ['place:cologne'],
        matched_tags: ['place:cologne'],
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
    expect(screen.getByText('Cologne, Germany')).toBeInTheDocument();
    expect(screen.getByText('(tag match)')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Promote tag-match to Evidence/i }),
    ).toBeNull();
  });
});
