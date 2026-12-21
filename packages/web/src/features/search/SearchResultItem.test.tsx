import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { SearchResultItem } from './SearchResultItem';
import type { SearchHit } from '../../api/search';

function renderItem(hit: SearchHit) {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <SearchResultItem hit={hit} />
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe('SearchResultItem (Story 8.1 AC10)', () => {
  it('person hit: renders a clickable row linking to /people/<id>', () => {
    renderItem({
      id: 'P-01HX73PERSONA0000000000AAA',
      type: 'person',
      displayName: 'Otto Reppot',
      snippet: 'Otto <mark>Reppot</mark> was born',
      rank: -1,
    });
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/people/P-01HX73PERSONA0000000000AAA');
    expect(screen.getByText('Person')).toBeDefined();
  });

  it('source hit: renders a clickable row linking to /sources/<id>', () => {
    renderItem({
      id: 'S-01HX73SOURCEA0000000000AAB',
      type: 'source',
      displayName: '1900 Census',
      snippet: '1900 <mark>Census</mark>',
      rank: -1,
    });
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/sources/S-01HX73SOURCEA0000000000AAB');
  });

  it('event hit: non-clickable, shows (event) qualifier', () => {
    renderItem({
      id: 'E-01HX73EVENTAA0000000000AAC',
      type: 'event',
      displayName: 'Marriage of Otto',
      snippet: '<mark>Marriage</mark> of Otto',
      rank: -1,
    });
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('(event)')).toBeDefined();
  });

  // Story 14.6 — `AR-` artifact prefix routing (post-Story-13.2 canonical).
  it('Story 14.6: AR- prefix routes to /artifacts/AR-<ULID>', () => {
    renderItem({
      id: 'AR-01HX73ARTIFACTAAAAAAAAAAA',
      type: 'artifact',
      displayName: 'Family bible',
      snippet: '<mark>Family</mark> bible',
      rank: -1,
    });
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/artifacts/AR-01HX73ARTIFACTAAAAAAAAAAA');
  });

  it('Story 14.6: legacy A- prefix continues to route to /artifacts/A-<ULID>', () => {
    renderItem({
      id: 'A-01HX73ARTIFACTAAAAAAAAAAAA',
      type: 'artifact',
      displayName: 'Legacy artifact',
      snippet: '<mark>Legacy</mark>',
      rank: -1,
    });
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/artifacts/A-01HX73ARTIFACTAAAAAAAAAAAA');
  });

  it('document hit: names the record it is on and opens there; unknown types still render', () => {
    renderItem({
      id: 'AT-01HX73DOCAAA0000000000AAAA',
      type: 'attachment',
      displayName: 'testament.pdf',
      snippet: 'huysvrouw van Jan <mark>Walsh</mark>',
      rank: -1,
      parent: { id: 'S-01HX73SOURCEA0000000000AAB', type: 'source', displayName: 'Testament of Patrick Walsh' },
    });
    expect(screen.getByText('Document')).toBeDefined();
    expect(screen.getByText('in Testament of Patrick Walsh')).toBeDefined();
    expect(screen.getByRole('link').getAttribute('href')).toBe('/sources/S-01HX73SOURCEA0000000000AAB?attachment_id=AT-01HX73DOCAAA0000000000AAAA');
  });

  it('a document on a person opens their gallery; a type the list does not know is labelled, not a crash', () => {
    const { unmount } = renderItem({
      id: 'AT-01HX73DOCAAB0000000000AAAA',
      type: 'attachment',
      displayName: null,
      snippet: 'x',
      rank: -1,
      parent: { id: 'P-01HX73PERSONA0000000000AAA', type: 'person', displayName: 'Walsh, Patrick' },
    });
    expect(screen.getByRole('link').getAttribute('href')).toBe('/people/P-01HX73PERSONA0000000000AAA?tab=gallery');
    unmount();
    renderItem({ id: 'XX-1', type: 'mystery_thing', displayName: 'Something', snippet: 'x', rank: -1 });
    expect(screen.getByText('mystery thing')).toBeDefined();
  });
});
