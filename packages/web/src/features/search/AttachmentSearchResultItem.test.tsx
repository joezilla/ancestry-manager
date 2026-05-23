import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { AttachmentSearchResultItem } from './AttachmentSearchResultItem';
import type { AttachmentHitWithParent } from '../../api/search';

/**
 * Story 14.6 — `<AttachmentSearchResultItem>` tests.
 *
 * Covers: deep-link URL params for PDFs; multi-parent rendering;
 * unbound-attachment empty state; non-PDF kind hides the page chip.
 */

function renderItem(hit: AttachmentHitWithParent) {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <AttachmentSearchResultItem hit={hit} />
      </ThemeProvider>
    </MemoryRouter>,
  );
}

const PDF_HIT: AttachmentHitWithParent = {
  attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A',
  page_number: 3,
  snippet: '...Königsberg parish <mark>baptism</mark> record...',
  rank: -1,
  sha256_of_content: 'a'.repeat(64),
  attachment_filename: 'parish.pdf',
  attachment_kind: 'doc',
  attachment_mime: 'application/pdf',
  parents: [
    {
      entity_id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA01',
      entity_type: 'source',
      display_name: '1857 parish register',
      role: 'primary_scan',
    },
  ],
};

describe('AttachmentSearchResultItem (Story 14.6)', () => {
  it('renders kind icon + filename + page chip + role chip for a PDF', () => {
    renderItem(PDF_HIT);
    // testid hooks
    const row = screen.getByTestId('attachment-search-result');
    expect(row.getAttribute('data-attachment-id')).toBe(PDF_HIT.attachment_id);
    expect(row.getAttribute('data-page-number')).toBe('3');
    // filename + page chip + role chip
    expect(screen.getByText('parish.pdf')).toBeInTheDocument();
    expect(screen.getByTestId('attachment-search-page-chip').textContent).toContain('Page 3');
    expect(screen.getByText('primary scan')).toBeInTheDocument();
  });

  it('deep-link href includes ?attachment_id=AT-...&page=N', () => {
    renderItem(PDF_HIT);
    const parentLink = screen.getByTestId('attachment-search-parent-link') as HTMLAnchorElement;
    const href = parentLink.getAttribute('href') ?? '';
    expect(href).toMatch(/^\/sources\/S-01HX5K3J9P0E2VKQ8M2NWNZA01\?/);
    expect(href).toContain('attachment_id=AT-01HX5K3J9P0E2VKQ8M2NWNZA0A');
    expect(href).toContain('page=3');
  });

  it('routes AR- parent to /artifacts (post-Story-13.2 canonical prefix)', () => {
    renderItem({
      ...PDF_HIT,
      parents: [
        {
          entity_id: 'AR-01HX73ARTIFACTAAAAAAAAAAA',
          entity_type: 'artifact',
          display_name: 'Family bible',
          role: 'supporting_scan',
        },
      ],
    });
    const parentLink = screen.getByTestId('attachment-search-parent-link') as HTMLAnchorElement;
    expect(parentLink.getAttribute('href')).toMatch(/^\/artifacts\/AR-/);
  });

  it('non-PDF kind (text/audio/video/etc.) hides the page chip', () => {
    renderItem({
      ...PDF_HIT,
      attachment_kind: 'text',
      attachment_filename: 'transcript.txt',
    });
    expect(screen.queryByTestId('attachment-search-page-chip')).toBeNull();
  });

  it('unbound attachment (empty parents[]) renders "Unbound attachment" with no link', () => {
    renderItem({ ...PDF_HIT, parents: [] });
    expect(screen.getByText(/Unbound attachment/)).toBeInTheDocument();
    expect(screen.queryByTestId('attachment-search-parent-link')).toBeNull();
  });

  it('multi-parent: renders one parent link per parent', () => {
    renderItem({
      ...PDF_HIT,
      parents: [
        {
          entity_id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA01',
          entity_type: 'source',
          display_name: 'Source A',
          role: 'primary_scan',
        },
        {
          entity_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA02',
          entity_type: 'person',
          display_name: 'Otto Reppot',
          role: 'portrait',
        },
      ],
    });
    expect(screen.getAllByTestId('attachment-search-parent-link')).toHaveLength(2);
    expect(screen.getByText('Source A')).toBeInTheDocument();
    expect(screen.getByText('Otto Reppot')).toBeInTheDocument();
  });
});
