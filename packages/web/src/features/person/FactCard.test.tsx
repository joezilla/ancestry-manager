import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { FactCard } from './FactCard';
import type { Conclusion, DateValue } from './types';

// Story 12.2 P9 (review): mock the place fetcher so PlacePill resolves
// in the GEDCOM-shape test rather than silently returning null.
vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/entities')>();
  return { ...actual, getPlaceById: vi.fn() };
});

import { getPlaceById } from '../../api/entities';

beforeEach(() => {
  (getPlaceById as unknown as ReturnType<typeof vi.fn>).mockReset();
  (getPlaceById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    data: {
      frontmatter: {
        id: 'PL-X',
        type: 'place',
        display_name: 'Danzig, Preussen, Deutschland',
        names: [],
      },
      body: '',
    },
    requestId: 'req-test',
  });
});

const ex = (v: string): DateValue => ({ precision: 'exact', value: v, surety: 'medium' });

function renderWith(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <QueryClientProvider client={qc}>{ui}</QueryClientProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe('FactCard', () => {
  it('renders the conclusion-id data attribute (so ConflictPair can apply preferred-emphasis)', () => {
    const conclusion = {
      id: 'CO-1',
      fact: 'birth',
      value: ex('1872-08-13'),
      surety: 'high',
      preferred: true,
    } as Conclusion;
    renderWith(<FactCard conclusion={conclusion} onHoverCitation={() => {}} />);
    const card = screen.getByTestId('fact-card-CO-1');
    expect(card.getAttribute('data-conclusion-id')).toBe('CO-1');
    // The surety-tinted left edge is applied via MUI sx — emotion classes
    // aren't resolvable in jsdom. Tone attribute proves the markerTone
    // path ran; visual conformance is a manual smoke check.
    expect(card.getAttribute('data-tone')).toBe('birth');
  });

  it('renders the AI-staged variant when created_by.kind === "agent"', () => {
    const conclusion = {
      id: 'CO-AI',
      fact: 'death',
      value: ex('1951-01-13'),
      surety: 'medium',
      created_by: { kind: 'agent', model: 'claude', version: '1', prompt_template_id: 'p' },
    } as unknown as Conclusion;
    renderWith(<FactCard conclusion={conclusion} onHoverCitation={() => {}} />);
    expect(screen.getByTestId('fact-card-ai-staged-pill')).toBeInTheDocument();
    expect(screen.getByTestId('fact-card-CO-AI').getAttribute('data-ai-staged')).toBe('true');
  });

  it('shows two citations, then "+N more" which reveals the rest', () => {
    const refs = [1, 2, 3, 4].map((n) => `S-AAAA000000000000000000000${n}#EV-AAAA000000000000000000000${n}`);
    const conclusion = { id: 'CO-9', fact: 'birth', value: ex('1872'), surety: 'medium', evidence_refs: refs } as Conclusion;
    renderWith(<FactCard conclusion={conclusion} onHoverCitation={() => {}} />);
    expect(screen.getAllByTestId(/^citation-pill-/)).toHaveLength(2);
    fireEvent.click(screen.getByTestId('fact-citations-more'));
    expect(screen.getAllByTestId(/^citation-pill-/)).toHaveLength(4);
    expect(screen.queryByTestId('fact-citations-more')).toBeNull();
  });

  it('renders one CitationPill per evidence_ref and forwards hover callback', () => {
    const onHover = vi.fn();
    const conclusion = {
      id: 'CO-2',
      fact: 'birth',
      value: ex('1872'),
      surety: 'medium',
      evidence_refs: [
        'S-AAAA0000000000000000000001#EV-AAAA0000000000000000000001',
        'S-BBBB0000000000000000000002#EV-BBBB0000000000000000000002',
      ],
    } as Conclusion;
    renderWith(<FactCard conclusion={conclusion} onHoverCitation={onHover} />);
    const pills = screen.getAllByTestId(/^citation-pill-/);
    expect(pills).toHaveLength(2);
    fireEvent.mouseEnter(pills[0]!);
    expect(onHover).toHaveBeenCalledWith(
      'S-AAAA0000000000000000000001#EV-AAAA0000000000000000000001',
      expect.any(HTMLElement),
    );
  });

  // AC10 regression: GEDCOM-shape data must render correctly.
  // Story 12.2 P9 (review): hard-asserted link presence (was `if (link)`).
  it('renders GEDCOM-shape value ({date, place_ref, place_text}) with date + PlacePill', async () => {
    const conclusion = {
      id: 'CO-G',
      fact: 'birth',
      value: { date: '13 Aug 1872', place_ref: 'PL-X', place_text: 'Danzig' },
      surety: 'medium',
    } as unknown as Conclusion;
    renderWith(<FactCard conclusion={conclusion} onHoverCitation={() => {}} />);
    expect(screen.getByText('13 Aug 1872')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('link').getAttribute('href')).toContain('/places/PL-X');
    });
  });

  // Story 12.2 P9 (review): parametrized surety-tint coverage per AC11.
  // FactCard now emits `data-surety={conclusion.surety}` so each level
  // is asserted via attribute (visual conformance is a manual smoke).
  it.each(['certain', 'high', 'medium', 'low', 'negligible'] as const)(
    'emits data-surety attribute for %s surety so ConflictPair / styling can target',
    (surety) => {
      const conclusion = {
        id: `CO-S-${surety}`,
        fact: 'birth',
        value: ex('1872'),
        surety,
      } as Conclusion;
      renderWith(<FactCard conclusion={conclusion} onHoverCitation={() => {}} />);
      expect(
        screen.getByTestId(`fact-card-CO-S-${surety}`).getAttribute('data-surety'),
      ).toBe(surety);
    },
  );

  // Story 12.2 P3 (review): GEDCOM-shape value with `place_ref` but no
  // `date` must NOT leak JSON into the value slot.
  it('a date-less GEDCOM `{place_ref}` value shows just the place (no JSON leak, no dash)', () => {
    const conclusion = {
      id: 'CO-NODATE',
      fact: 'residence',
      value: { place_ref: 'PL-Y', place_text: 'Trier' },
      surety: 'medium',
    } as unknown as Conclusion;
    renderWith(<FactCard conclusion={conclusion} onHoverCitation={() => {}} />);
    const card = screen.getByTestId('fact-card-CO-NODATE');
    expect(card.textContent).not.toContain('place_ref');
    expect(card.textContent).not.toContain('{');
    // Story 21.5: the place pill carries the value; no placeholder dash.
    expect(card.textContent).not.toContain('—');
  });

  describe('Story 21.5 — full fact detail', () => {
    it('custom event: its title as the label, the date, the place text and the description', () => {
      const conclusion = {
        id: 'CO-CUSTOM',
        fact: 'customevent',
        value: {
          date: '16 Mar 1857',
          place_text: 'Danzig, West Preussen, Deutschland',
          title: 'Founding board, Danziger Privat-Actien-Bank',
          description: 'Named as no. 7 of the ten founding members.\n\nTerm five years.',
        },
        surety: 'low',
      } as unknown as Conclusion;
      renderWith(<FactCard conclusion={conclusion} onHoverCitation={() => {}} />);
      expect(screen.getByTestId('fact-label')).toHaveTextContent('Founding board, Danziger Privat-Actien-Bank');
      expect(screen.getByText('16 Mar 1857')).toBeInTheDocument();
      expect(screen.getByTestId('fact-place-text')).toHaveTextContent('Danzig, West Preussen, Deutschland');
      expect(screen.getByTestId('fact-description')).toHaveTextContent('Named as no. 7 of the ten founding members.');
    });

    it('without a title, a custom event reads "Custom event"', () => {
      const conclusion = { id: 'CO-C2', fact: 'customevent', value: { date: '1857' }, surety: 'low' } as unknown as Conclusion;
      renderWith(<FactCard conclusion={conclusion} onHoverCitation={() => {}} />);
      expect(screen.getByTestId('fact-label')).toHaveTextContent('Custom event');
    });

    it('long descriptions are clamped with "Show more"', () => {
      const long = 'Erscheint in der Gesetz-Sammlung. '.repeat(20);
      const conclusion = { id: 'CO-L', fact: 'event', value: { description: long }, surety: 'low' } as unknown as Conclusion;
      renderWith(<FactCard conclusion={conclusion} onHoverCitation={() => {}} />);
      const more = screen.getByRole('button', { name: 'Show more' });
      fireEvent.click(more);
      expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    });

    it('a plain-text value key and a spouse link', () => {
      const conclusion = {
        id: 'CO-M',
        fact: 'marriage',
        value: { date: '1850', value: 'Civil marriage', spouse: 'Hartmann, Eva', spouse_ref: 'P-01KS0000000000000000000000' },
        surety: 'medium',
      } as unknown as Conclusion;
      renderWith(<FactCard conclusion={conclusion} onHoverCitation={() => {}} />);
      expect(screen.getByText('Civil marriage')).toBeInTheDocument();
      const spouse = screen.getByTestId('fact-spouse');
      expect(spouse).toHaveTextContent('with Hartmann, Eva');
      expect(spouse.querySelector('a')?.getAttribute('href')).toBe('/people/P-01KS0000000000000000000000');
    });

    it('media: a badge and a thumbnail per attachment', () => {
      const conclusion = {
        id: 'CO-MEDIA',
        fact: 'customevent',
        value: { date: '1857' },
        surety: 'low',
        attachment_ids: ['AT-01KS0000000000000000000001', 'AT-01KS0000000000000000000002'],
      } as unknown as Conclusion;
      renderWith(<FactCard conclusion={conclusion} onHoverCitation={() => {}} />);
      expect(screen.getByTestId('fact-media')).toHaveTextContent('2 media');
      expect(screen.getByTestId('fact-media-AT-01KS0000000000000000000001')).toBeInTheDocument();
    });
  });
});
