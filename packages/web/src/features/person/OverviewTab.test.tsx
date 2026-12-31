import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { OverviewTab } from './OverviewTab';
import type { Conclusion, DateValue, PersonFrontmatter } from './types';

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

const exact = (v: string): DateValue => ({ precision: 'exact', value: v, surety: 'medium' });

function person(over: Partial<PersonFrontmatter> = {}): PersonFrontmatter {
  return {
    id: 'P-FOCAL',
    type: 'person',
    schema_version: 1,
    display_name: 'Margaret O’Sullivan',
    visibility: 'private',
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    conclusions: [
      {
        id: 'CO-BORN',
        fact: 'born',
        value: exact('1894-03-14'),
        surety: 'high',
        preferred: true,
        evidence_refs: ['S-AAAA0000000000000000000001#EV-AAAA0000000000000000000001'],
        reasoning: 'Parish register entry, page 17.',
      } as Conclusion,
      {
        id: 'CO-DIED',
        fact: 'died',
        value: exact('1972-11-08'),
        surety: 'high',
        preferred: true,
        evidence_refs: ['S-BBBB0000000000000000000002#EV-BBBB0000000000000000000002'],
      } as Conclusion,
      {
        id: 'CO-EM',
        fact: 'emigration',
        value: exact('1916-04-01'),
        surety: 'medium',
      } as Conclusion,
      // Conflict: two competing 'occupation' Conclusions
      { id: 'CO-OC1', fact: 'occupation', value: 'farmer', surety: 'medium' } as Conclusion,
      { id: 'CO-OC2', fact: 'occupation', value: 'tailor', surety: 'low' } as Conclusion,
    ],
    relations: [],
    ...over,
  };
}

describe('OverviewTab', () => {
  it('renders skeletons while loading', () => {
    renderWith(
      <OverviewTab
        person={undefined}
        backlinks={undefined}
        isLoading={true}
        onJumpToTab={() => {}}
        body=""
      />,
    );
    // Vital labels not rendered in skeleton state
    expect(screen.queryByText('Born')).toBeNull();
  });

  it('renders the 3 vital cards with computed dates', () => {
    renderWith(
      <OverviewTab
        person={person()}
        backlinks={[]}
        isLoading={false}
        onJumpToTab={() => {}}
        body=""
      />,
    );
    expect(screen.getByTestId('vital-born')).toBeInTheDocument();
    expect(screen.getByTestId('vital-died')).toBeInTheDocument();
    expect(screen.getByTestId('vital-surety')).toBeInTheDocument();
    expect(screen.getByText('14 Mar 1894')).toBeInTheDocument();
    expect(screen.getByText('8 Nov 1972')).toBeInTheDocument();
    expect(screen.getByText(/Died · age 78/)).toBeInTheDocument();
  });

  it('renders 3 mini-pillar cards', () => {
    renderWith(
      <OverviewTab
        person={person()}
        backlinks={[]}
        isLoading={false}
        onJumpToTab={() => {}}
        body=""
      />,
    );
    expect(screen.getByTestId('mini-timeline')).toBeInTheDocument();
    expect(screen.getByTestId('mini-sources')).toBeInTheDocument();
    expect(screen.getByTestId('mini-relations')).toBeInTheDocument();
  });

  it('renders the 5-card archive snapshot with conflict + sparse decades counts', () => {
    renderWith(
      <OverviewTab
        person={person()}
        backlinks={[]}
        isLoading={false}
        onJumpToTab={() => {}}
        body=""
      />,
    );
    expect(screen.getByTestId('snapshot-facts').textContent).toContain('5');
    expect(screen.getByTestId('snapshot-sources').textContent).toContain('2');
    expect(screen.getByTestId('snapshot-conflicts').textContent).toContain('1');
    expect(screen.getByTestId('snapshot-heirlooms').textContent).toContain('0');
    // Sparse decades: dated years are 1894, 1916, 1972 → decades 189, 191, 197.
    // Min decade 189, max decade 197. Empty decades: 190, 192–196 = 6 sparse.
    expect(screen.getByTestId('snapshot-sparse-decades').textContent).toContain('6');
  });

  // Story 12.1 P8 (review): "Show as recorded" toggle removed until
  // Story 12.2 wires `useSourceById` to resolve cited Evidence
  // statements (the prior impl mislabeled `Conclusion.reasoning` as
  // a source transcription). Test removed; will return in 12.2.
  it('does NOT render a "Show as recorded" toggle in 12.1', () => {
    renderWith(
      <OverviewTab
        person={person()}
        backlinks={[]}
        isLoading={false}
        onJumpToTab={() => {}}
        body=""
      />,
    );
    expect(screen.queryByRole('switch', { name: 'Show as recorded' })).toBeNull();
    expect(screen.queryByTestId('as-recorded-card')).toBeNull();
  });

  it('mini-timeline CTA fires onJumpToTab("facts")', () => {
    const onJump = vi.fn();
    renderWith(
      <OverviewTab
        person={person()}
        backlinks={[]}
        isLoading={false}
        onJumpToTab={onJump}
        body=""
      />,
    );
    fireEvent.click(screen.getByTestId('mini-timeline-cta'));
    expect(onJump).toHaveBeenCalledWith('facts');
  });
});
