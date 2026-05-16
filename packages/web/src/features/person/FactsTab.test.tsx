import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { FactsTab } from './FactsTab';
import type { Conclusion, DateValue, PersonFrontmatter } from './types';

const ex = (v: string): DateValue => ({ precision: 'exact', value: v, surety: 'medium' });

function person(over: Partial<PersonFrontmatter> = {}): PersonFrontmatter {
  return {
    id: 'P-X',
    type: 'person',
    schema_version: 1,
    display_name: 'Test',
    visibility: 'private',
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    conclusions: [
      { id: 'b', fact: 'birth', surety: 'medium', value: ex('1872') } as Conclusion,
      { id: 'd', fact: 'death', surety: 'medium', value: ex('1951') } as Conclusion,
    ],
    ...over,
  };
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

describe('FactsTab', () => {
  it('renders skeletons while loading', () => {
    renderWith(<FactsTab person={undefined} isLoading={true} />);
    expect(screen.getByTestId('tab-content-facts')).toBeInTheDocument();
    // Header text not rendered in skeleton state.
    expect(screen.queryByText(/Life arc · facts/)).toBeNull();
  });

  it('renders the section header + LifeArc + Timeline + disabled Add fact button', () => {
    renderWith(<FactsTab person={person()} isLoading={false} />);
    expect(screen.getByText('Life arc · facts')).toBeInTheDocument();
    expect(screen.getByText('2 facts')).toBeInTheDocument();
    expect(screen.getByTestId('life-arc-v2')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-v2')).toBeInTheDocument();
    expect(screen.getByTestId('facts-tab-add-button')).toBeDisabled();
  });

  it('does NOT render the EvidencePeek when no citation is hovered', () => {
    renderWith(<FactsTab person={person()} isLoading={false} />);
    expect(screen.queryByTestId('evidence-peek')).toBeNull();
    expect(screen.queryByTestId('evidence-peek-loading')).toBeNull();
  });

  // Story 12.2 P9 (review): empty-conclusions person renders the
  // TimelineV2 empty state and skips the LifeArc.
  it('renders empty state when person has no conclusions', () => {
    renderWith(<FactsTab person={person({ conclusions: [] })} isLoading={false} />);
    // LifeArcV2 returns null when fewer than 2 dated conclusions exist.
    expect(screen.queryByTestId('life-arc-v2')).toBeNull();
    // TimelineV2's empty state is reachable.
    expect(screen.getByTestId('timeline-v2-empty')).toBeInTheDocument();
    // Header still shows "0 facts".
    expect(screen.getByText('0 facts')).toBeInTheDocument();
  });
});
