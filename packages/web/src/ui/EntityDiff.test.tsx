import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { EntityDiff, fieldLabel, unnamedIds } from './EntityDiff';

/** Story 29.3 — the field-by-field view of one record's changes. Invented names only. */
const P1 = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
const P2 = 'P-01HX5K3J9P0E2VKQ8M2NWNZA1Y';
const S1 = 'S-01HX5K3J9P0E2VKQ8M2NWNZA2Z';
const CO = 'CO-01HX5K3J9P0E2VKQ8M2NWNZA3A';
const PH1 = 'PH-01HX5K3J9P0E2VKQ8M2NWNZA4B';
const PH2 = 'PH-01HX5K3J9P0E2VKQ8M2NWNZA5C';
const AL = 'AL-01HX5K3J9P0E2VKQ8M2NWNZA6D';

const wrap = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;

describe('EntityDiff', () => {
  it('shows the record by name, a row per changed field with names for the ids it mentions', () => {
    render(
      <EntityDiff
        change={{
          id: P1,
          name: 'Brandt, Karl',
          change: 'modified',
          fields: [
            { path: '/display_name', before: 'Brandt, Karl', after: 'Brandt, Karl Otto' },
            { path: `/relations/parent:${P2}`, before: null, after: { kind: 'parent', other_id: P2, surety: 'probable' } },
            { path: `/sources/${S1}`, before: S1, after: null },
          ],
        }}
        names={{ [P1]: 'Brandt, Karl', [P2]: 'Brandt, Anna', [S1]: 'Kirchenbuch Bremen' }}
      />,
      { wrapper: wrap },
    );
    expect(screen.getAllByText('Brandt, Karl').length).toBeGreaterThan(0);
    expect(screen.getByText('changed')).toBeInTheDocument();
    expect(screen.getByText('display_name')).toBeInTheDocument();
    expect(screen.getByText('relations › parent Brandt, Anna')).toBeInTheDocument();
    expect(screen.getByText('sources › Kirchenbuch Bremen')).toBeInTheDocument();
    expect(screen.getByText('added')).toBeInTheDocument();
    expect(screen.getByText('removed')).toBeInTheDocument();
    expect(screen.getAllByText('Before')).toHaveLength(3);
    expect(screen.getAllByText('After')).toHaveLength(3);
    // the removed source is a link by name, never a raw id
    expect(screen.getByRole('link', { name: 'Kirchenbuch Bremen' })).toBeInTheDocument();
    expect(screen.queryByText(S1)).toBeNull();
  });

  it('a reorder, custom labels and heading', () => {
    render(
      <EntityDiff
        change={{ id: P1, name: null, change: 'modified', fields: [{ path: '/items', before: ['a', 'b'], after: ['b', 'a'], change: 'reordered' }] }}
        labels={{ before: 'Current', after: 'Proposed' }}
        heading={<span>Custom heading</span>}
      />,
      { wrapper: wrap },
    );
    expect(screen.getByText('reordered')).toBeInTheDocument();
    expect(screen.getByText('Current')).toBeInTheDocument();
    expect(screen.getByText('Proposed')).toBeInTheDocument();
    expect(screen.getByText('Custom heading')).toBeInTheDocument();
  });

  it('a move with no content change says so', () => {
    render(<EntityDiff change={{ id: P1, name: 'Brandt, Karl', change: 'moved', fields: [] }} />, { wrapper: wrap });
    expect(screen.getByText(/Moved to the new folder layout; no content change/)).toBeInTheDocument();
  });

  it('marks added and removed lines of the notes', () => {
    const { container } = render(
      <EntityDiff change={{ id: P1, name: 'Brandt, Karl', change: 'modified', fields: [], body: { hunks: ['@@ -1,2 +1,2 @@\n Born in Bremen.\n-Died 1900.\n+Died 1901.'] } }} />,
      { wrapper: wrap },
    );
    expect(screen.getByText('Notes')).toBeInTheDocument();
    expect(container.querySelector('[data-line="removed"]')?.textContent).toBe('-Died 1900.');
    expect(container.querySelector('[data-line="added"]')?.textContent).toBe('+Died 1901.');
    expect(container.querySelectorAll('[data-line="context"]')).toHaveLength(1);
  });

  it('too-long notes and a file that could not be read', () => {
    render(<EntityDiff change={{ id: P1, name: 'x', change: 'modified', fields: [], body: { too_large: true }, parse_error: 'to' }} />, { wrapper: wrap });
    expect(screen.getByText(/too long to compare line by line/)).toBeInTheDocument();
    expect(screen.getByText(/could not be read/)).toBeInTheDocument();
  });

  it('labels paths readably', () => {
    expect(fieldLabel(`/conclusions/${CO}/value`, {})).toBe('conclusions › conclusion › value');
    expect(fieldLabel(`/conclusions/${CO}/value`, {}, { [CO]: 'born' })).toBe('conclusions › conclusion “born” › value');
    expect(fieldLabel('/a~1b/c~0d', {})).toBe('a/b › c~d');
    expect(fieldLabel(`/relations/spouse:${P2}/surety`, {})).toBe('relations › spouse person › surety');
    expect(fieldLabel(`/photos/${PH1}`, {})).toBe('photos › photo');
    expect(fieldLabel('/tags/constructor', {})).toBe('tags › constructor');
    expect(fieldLabel('/tags/toString', { toString: 'x' } as Record<string, string>)).toBe('tags › x');
    expect(unnamedIds(`/relations/spouse:${P2}/surety`, {})).toEqual([P2]);
    expect(unnamedIds(`/relations/spouse:${P2}/surety`, { [P2]: 'Brandt, Anna' })).toEqual([]);
    expect(unnamedIds(`/conclusions/${CO}/value`, {})).toEqual([]);
  });

  it('an unknown record in a path shows a copy icon for its id; the heading has one too', () => {
    render(
      <EntityDiff change={{ id: P1, name: 'Brandt, Karl', change: 'modified', fields: [{ path: `/relations/spouse:${P2}/surety`, before: 'possible', after: 'probable' }] }} />,
      { wrapper: wrap },
    );
    expect(screen.getByText(/relations › spouse person › surety/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /copy/i }).length).toBe(2);
    expect(screen.queryByText(P2)).toBeNull();
  });

  it('a whole added item renders field by field with links, not JSON; a conclusion is labelled by its fact', () => {
    const { container } = render(
      <EntityDiff
        change={{
          id: P1,
          name: 'Brandt, Karl',
          change: 'modified',
          item_labels: { [CO]: 'born' },
          fields: [{ path: `/conclusions/${CO}`, before: null, after: { id: CO, fact: 'born', value: '1850', sources: [S1] } }],
        }}
        names={{ [S1]: 'Kirchenbuch Bremen' }}
      />,
      { wrapper: wrap },
    );
    expect(screen.getByText(/conclusions › conclusion “born”/)).toBeInTheDocument();
    expect(container.querySelector('[data-testid="diff-object"]')).not.toBeNull();
    expect(screen.getByText('1850')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kirchenbuch Bremen' })).toBeInTheDocument();
    expect(container.textContent).not.toContain('{"');
    expect(container.textContent).not.toContain(CO);
  });

  it('an album reorder shows its photos by name', () => {
    render(
      <EntityDiff
        change={{ id: AL, name: 'Sommer 1910', change: 'modified', fields: [{ path: '/items', before: [PH1, PH2], after: [PH2, PH1], change: 'reordered' }] }}
        names={{ [AL]: 'Sommer 1910', [PH1]: 'Am Strand', [PH2]: 'Im Garten' }}
      />,
      { wrapper: wrap },
    );
    expect(screen.getByText('reordered')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Am Strand' })).toHaveLength(2);
    expect(screen.queryByText(PH1)).toBeNull();
  });

  it('a file unreadable on both sides says so', () => {
    render(<EntityDiff change={{ id: P1, name: 'x', change: 'modified', fields: [], parse_error: 'both' }} />, { wrapper: wrap });
    expect(screen.getByText(/could not be read before or after/)).toBeInTheDocument();
  });
});
