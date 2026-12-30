import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { renderCitations } from './render-citations';

function wrap(node: React.ReactNode) {
  return render(<MemoryRouter>{node}</MemoryRouter>);
}

describe('renderCitations (Story 4.3)', () => {
  it('returns null for empty input', () => {
    expect(renderCitations('')).toBeNull();
  });

  it('returns plain text unchanged when no citations match', () => {
    wrap(<>{renderCitations('Just a story with no citations.')}</>);
    expect(screen.getByText('Just a story with no citations.')).toBeTruthy();
  });

  it('rewrites a [[source:S-...]] token to a routable EntityLink', () => {
    wrap(
      <>
        {renderCitations(
          'Bought at the estate sale of [[source:S-01HX5K3J9P0E2VKQ8M2NWNZA0X]].',
        )}
      </>,
    );
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/sources/S-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    // Rootline 2.0 (docs/ui/ui-rules.md §3): no alias and no name known reads "Unknown source", never the ID.
    expect(link.textContent).toBe('Unknown source');
  });

  it('rewrites a [[person:P-...]] token to a routable EntityLink', () => {
    wrap(
      <>{renderCitations('Inherited from [[person:P-01HX5K3J9P0E2VKQ8M2NWNZA0X]].')}</>,
    );
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/people/P-01HX5K3J9P0E2VKQ8M2NWNZA0X');
  });

  it('handles multiple tokens interleaved with plain text', () => {
    wrap(
      <>
        {renderCitations(
          '[[person:P-01HX5K3J9P0E2VKQ8M2NWNZA01]] gave it to [[person:P-01HX5K3J9P0E2VKQ8M2NWNZA02]] in 1962.',
        )}
      </>,
    );
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });

  it('leaves malformed citation tokens as plain text', () => {
    wrap(<>{renderCitations('A bad [[source:not-a-ulid]] reference.')}</>);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/A bad \[\[source:not-a-ulid\]\] reference\./)).toBeTruthy();
  });

  it('preserves text after the final token', () => {
    wrap(
      <>
        {renderCitations(
          'Cited: [[source:S-01HX5K3J9P0E2VKQ8M2NWNZA0X]] — and the trailing prose.',
        )}
      </>,
    );
    expect(screen.getByText(/— and the trailing prose\./)).toBeTruthy();
  });

  // Story 12.3 AC9 extensions ------------------------------------------------

  it('renders aliased [[person:P-…|Otto Reppot]] using the alias as the visible chip text', () => {
    wrap(
      <>
        {renderCitations(
          'Inherited from [[person:P-01HX5K3J9P0E2VKQ8M2NWNZA0X|Otto Reppot]].',
        )}
      </>,
    );
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/people/P-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    expect(link.textContent).toBe('Otto Reppot');
  });

  it('renders composite [[evidence:S-…#EV-…]] with the anchor on the source route', () => {
    wrap(
      <>
        {renderCitations(
          'See [[evidence:S-01HX5K3J9P0E2VKQ8M2NWNZA01#EV-01HY5K3J9P0E2VKQ8M2NWNZA02]].',
        )}
      </>,
    );
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe(
      '/sources/S-01HX5K3J9P0E2VKQ8M2NWNZA01#EV-01HY5K3J9P0E2VKQ8M2NWNZA02',
    );
  });

  it('renders aliased composite [[evidence:S-…#EV-…|cite-1]]', () => {
    wrap(
      <>
        {renderCitations(
          'See [[evidence:S-01HX5K3J9P0E2VKQ8M2NWNZA01#EV-01HY5K3J9P0E2VKQ8M2NWNZA02|cite-1]].',
        )}
      </>,
    );
    const link = screen.getByRole('link');
    expect(link.textContent).toBe('cite-1');
    expect(link.getAttribute('href')).toBe(
      '/sources/S-01HX5K3J9P0E2VKQ8M2NWNZA01#EV-01HY5K3J9P0E2VKQ8M2NWNZA02',
    );
  });

  it('renders place + artifact + conclusion citation types', () => {
    wrap(
      <>
        {renderCitations(
          'At [[place:PL-01HX5K3J9P0E2VKQ8M2NWNZA01]] she owned [[artifact:A-01HX5K3J9P0E2VKQ8M2NWNZA02]].',
        )}
      </>,
    );
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]?.getAttribute('href')).toBe('/places/PL-01HX5K3J9P0E2VKQ8M2NWNZA01');
    expect(links[1]?.getAttribute('href')).toBe('/artifacts/A-01HX5K3J9P0E2VKQ8M2NWNZA02');
  });
});
