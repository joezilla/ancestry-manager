import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { TimelineV2 } from './TimelineV2';
import type { Conclusion, DateValue } from './types';

const ex = (v: string): DateValue => ({ precision: 'exact', value: v, surety: 'medium' });

function c(over: Partial<Conclusion> & Pick<Conclusion, 'id' | 'fact' | 'surety' | 'value'>): Conclusion {
  return over as Conclusion;
}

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

describe('TimelineV2', () => {
  it('renders empty state when no conclusions', () => {
    renderWith(<TimelineV2 conclusions={[]} onHoverCitation={() => {}} />);
    expect(screen.getByTestId('timeline-v2-empty')).toBeInTheDocument();
  });

  it('renders one row per fact group, sorted by year ascending', () => {
    const conclusions = [
      c({ id: 'd', fact: 'death', surety: 'medium', value: ex('1951') }),
      c({ id: 'b', fact: 'birth', surety: 'medium', value: ex('1872') }),
      c({ id: 'r1', fact: 'residence', surety: 'medium', value: ex('1904') }),
    ];
    renderWith(
      <TimelineV2 conclusions={conclusions} onHoverCitation={() => {}} />,
    );
    const rows = screen.getAllByTestId(/^timeline-row-/);
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'timeline-row-birth',
      'timeline-row-residence',
      'timeline-row-death',
    ]);
  });

  it('wraps multi-conclusion fact groups in ConflictPair', () => {
    const conclusions = [
      c({ id: 'b1', fact: 'birth', surety: 'high', value: ex('1872'), preferred: true }),
      c({ id: 'b2', fact: 'birth', surety: 'low', value: ex('1873') }),
    ];
    renderWith(
      <TimelineV2 conclusions={conclusions} onHoverCitation={() => {}} />,
    );
    expect(screen.getByTestId('conflict-pair')).toBeInTheDocument();
    // Both FactCards render inside the ConflictPair.
    expect(screen.getByTestId('fact-card-b1')).toBeInTheDocument();
    expect(screen.getByTestId('fact-card-b2')).toBeInTheDocument();
  });

  it('renders age in the gutter when a born/birth conclusion exists', () => {
    const conclusions = [
      c({ id: 'b', fact: 'birth', surety: 'medium', value: ex('1872-08-13') }),
      c({ id: 'r', fact: 'residence', surety: 'medium', value: ex('1904-01-01') }),
    ];
    renderWith(
      <TimelineV2 conclusions={conclusions} onHoverCitation={() => {}} />,
    );
    // 1904-01-01 minus 1872-08-13 = 31 years (Aug birthday hasn't passed
    // yet in Jan), so age is 31.
    const residenceRow = screen.getByTestId('timeline-row-residence');
    expect(residenceRow.textContent).toContain('age 31');
  });

  // Story 12.2 P9 (review): undated rows sort last + render '—' gutter.
  it('sorts undated rows last and renders "—" in the gutter', () => {
    const conclusions = [
      c({ id: 'n', fact: 'name', surety: 'medium', value: 'Test Person' }),
      c({ id: 'b', fact: 'birth', surety: 'medium', value: ex('1872') }),
    ];
    renderWith(
      <TimelineV2 conclusions={conclusions} onHoverCitation={() => {}} />,
    );
    const rows = screen.getAllByTestId(/^timeline-row-/);
    expect(rows[0]?.getAttribute('data-testid')).toBe('timeline-row-birth');
    expect(rows[1]?.getAttribute('data-testid')).toBe('timeline-row-name');
    expect(rows[1]?.textContent).toContain('—');
  });

  // Story 12.2 P4 (review): birth/born and death/died canonicalize to
  // ONE row each — no duplicate rows for fact-name aliases.
  it('canonicalizes birth/born aliases into one row (no duplicate rows)', () => {
    const conclusions = [
      c({ id: 'a', fact: 'born', surety: 'high', value: ex('1872') }),
      c({ id: 'b', fact: 'birth', surety: 'medium', value: ex('1873') }),
    ];
    renderWith(
      <TimelineV2 conclusions={conclusions} onHoverCitation={() => {}} />,
    );
    // Exactly one row, wrapping both conclusions in a ConflictPair.
    expect(screen.getAllByTestId(/^timeline-row-/)).toHaveLength(1);
    expect(screen.getByTestId('conflict-pair')).toBeInTheDocument();
  });
});

describe('TimelineV2 — repeated facts and date order', () => {
  it('each residence is its own row, in date order (ranges by their start), not one block at the first year', () => {
    const conclusions = [
      c({ id: 'CO-B', fact: 'birth', surety: 'high', value: { date: '22 Jul 1943' } as never }),
      c({ id: 'CO-R1', fact: 'residence', surety: 'medium', value: { date: '1946', place_text: 'Flensburg' } as never }),
      c({ id: 'CO-E1', fact: 'education', surety: 'medium', value: { date: '1957 - 1964', place_text: 'Düsseldorf' } as never }),
      c({ id: 'CO-R2', fact: 'residence', surety: 'medium', value: { date: 'Oct 1983 - 1984', place_text: 'Bel Air' } as never }),
      c({ id: 'CO-R3', fact: 'residence', surety: 'medium', value: { date: 'Jul 1943 - Apr 1944', place_text: 'Stettin' } as never }),
    ];
    renderWith(<TimelineV2 conclusions={conclusions} onHoverCitation={() => {}} />);
    const rows = screen.getAllByTestId(/^timeline-row-/);
    expect(rows.map((r) => r.textContent?.match(/Flensburg|Düsseldorf|Bel Air|Stettin/)?.[0] ?? r.getAttribute('data-testid'))).toEqual([
      'timeline-row-birth',
      'Stettin',
      'Flensburg',
      'Düsseldorf',
      'Bel Air',
    ]);
  });

  it('two birth records are still shown together as competing versions', () => {
    renderWith(
      <TimelineV2
        conclusions={[
          c({ id: 'CO-B1', fact: 'birth', surety: 'high', preferred: true, value: { date: '22 Jul 1943' } as never }),
          c({ id: 'CO-B2', fact: 'birth', surety: 'low', value: { date: '1944' } as never }),
        ]}
        onHoverCitation={() => {}}
      />,
    );
    expect(screen.getAllByTestId(/^timeline-row-/)).toHaveLength(1);
  });
});

describe('TimelineV2 — age on a row', () => {
  it('is the age at the start of a date range, never the age today', () => {
    renderWith(
      <TimelineV2
        conclusions={[
          c({ id: 'CO-B', fact: 'birth', surety: 'high', value: { date: '22 Jul 1943' } as never }),
          c({ id: 'CO-R', fact: 'residence', surety: 'high', value: { date: 'Jan 1946 - Sep 1947', place_text: 'Flensburg' } as never }),
          c({ id: 'CO-X', fact: 'occupation', surety: 'high', value: { description: 'Engineer' } as never }),
        ]}
        onHoverCitation={() => {}}
      />,
    );
    const rows = screen.getAllByTestId(/^timeline-row-/);
    expect(rows[1]).toHaveTextContent('age 2');
    expect(rows[2]).not.toHaveTextContent(/age \d/);
  });
});

describe('TimelineV2 — one year label per year', () => {
  it('shows the year once and links the year’s entries on one rail', () => {
    const { container } = renderWith(
      <TimelineV2
        conclusions={[
          c({ id: 'CO-B', fact: 'birth', surety: 'high', value: { date: '22 Jul 1943' } as never }),
          c({ id: 'CO-R1', fact: 'residence', surety: 'high', value: { date: 'Feb 1945 - Apr 1945', place_text: 'Schlemmin' } as never }),
          c({ id: 'CO-R2', fact: 'residence', surety: 'high', value: { date: '20 Apr 1945', place_text: 'Schwerin' } as never }),
          c({ id: 'CO-R3', fact: 'residence', surety: 'high', value: { date: '9 May 1945', place_text: 'Flensburg' } as never }),
          c({ id: 'CO-R4', fact: 'residence', surety: 'high', value: { date: '1946', place_text: 'Flensburg' } as never }),
        ]}
        onHoverCitation={() => {}}
      />,
    );
    const y1945 = screen.getByTestId('timeline-year-1945');
    expect(y1945.querySelectorAll('[data-testid^="timeline-row-"]')).toHaveLength(3);
    expect(y1945.querySelectorAll('[data-year-start="true"]')).toHaveLength(1);
    expect(y1945.querySelectorAll('[data-rail="below"]')).toHaveLength(2);
    expect(y1945.querySelectorAll('[data-rail="above"]')).toHaveLength(2);
    // A year with one entry has no rail.
    expect(screen.getByTestId('timeline-year-1946').querySelectorAll('[data-rail]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-year-start="true"]')).toHaveLength(3);
  });
});
