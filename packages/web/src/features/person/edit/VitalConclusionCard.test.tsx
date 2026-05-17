import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { VitalConclusionCard, type VitalState } from './VitalConclusionCard';
import type { Conclusion } from '../types';

function renderWith(ui: React.ReactElement) {
  // Review patch: VitalConclusionCard now wraps PlaceEditor which uses
  // TanStack Query for place-name resolution; tests need a QueryClient.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
}

const VALID_CO_ID = 'CO-01HX5K3J9P0E2VKQ8M2NWNZA0X';

describe('VitalConclusionCard (Story 12.5 AC4/AC5)', () => {
  it('renders BORN label for vitalKind="born"', () => {
    const existing: Conclusion = {
      id: VALID_CO_ID,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15', surety: 'high' },
      surety: 'high',
    };
    const state: VitalState = {
      kind: 'existing',
      conclusion: existing,
      preferred: true,
      reasoning: '',
      surety: 'high',
    };
    renderWith(
      <VitalConclusionCard
        vitalKind="born"
        state={state}
        isOnlyForFact={true}
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.getByText('BORN')).toBeInTheDocument();
  });

  it('renders DIED label + cause/note field for vitalKind="died"', () => {
    const state: VitalState = {
      kind: 'draft',
      draft: {
        draftId: 'd1',
        value: null,
        place: null,
        surety: 'medium',
        preferred: false,
        reasoning: '',
      },
    };
    renderWith(
      <VitalConclusionCard
        vitalKind="died"
        state={state}
        isOnlyForFact={false}
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.getByText('DIED')).toBeInTheDocument();
    expect(screen.getByLabelText(/death note for draft-d1/)).toBeInTheDocument();
  });

  it('born conclusion does NOT render cause/note field', () => {
    const state: VitalState = {
      kind: 'draft',
      draft: {
        draftId: 'd1',
        value: null,
        place: null,
        surety: 'medium',
        preferred: false,
        reasoning: '',
      },
    };
    renderWith(
      <VitalConclusionCard
        vitalKind="born"
        state={state}
        isOnlyForFact={false}
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(screen.queryByLabelText(/death note/)).toBeNull();
  });

  it('draft state allows reasoning edits', () => {
    const state: VitalState = {
      kind: 'draft',
      draft: {
        draftId: 'd1',
        value: { precision: 'exact', value: '1857-03-15', surety: 'medium' },
        place: null,
        surety: 'medium',
        preferred: false,
        reasoning: '',
      },
    };
    const handleChange = vi.fn();
    renderWith(
      <VitalConclusionCard
        vitalKind="born"
        state={state}
        isOnlyForFact={false}
        onChange={handleChange}
        onDelete={() => {}}
      />,
    );
    const textarea = screen.getByLabelText(/reasoning for draft-d1/);
    expect(textarea).toBeInTheDocument();
  });
});
