import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { FamilyCard } from './FamilyCard';
import type { PersonFrontmatter } from './types';

vi.mock('../../api/entities', () => ({ getPersonById: vi.fn() }));

import { getPersonById } from '../../api/entities';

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

type Relation = NonNullable<PersonFrontmatter['relations']>[number];

const baseRelation: Relation = {
  kind: 'parent',
  other_id: 'P-OTHER0000000000000000000A',
  surety: 'high',
};

beforeEach(() => {
  (getPersonById as unknown as ReturnType<typeof vi.fn>).mockReset();
});

function mockOther(over: Partial<PersonFrontmatter> = {}) {
  (getPersonById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    data: {
      frontmatter: {
        id: 'P-OTHER0000000000000000000A',
        display_name: 'Reppot, Otto',
        conclusions: [
          { id: 'b', fact: 'birth', value: { precision: 'exact', value: '1857', surety: 'medium' }, surety: 'medium' },
          { id: 'd', fact: 'death', value: { precision: 'exact', value: '1908', surety: 'medium' }, surety: 'medium' },
        ],
        // Reciprocal exists by default → asymmetric === false
        relations: [{ kind: 'child', other_id: 'P-FOCAL00000000000000000000', surety: 'high' }],
        ...over,
      },
    },
    requestId: 'req-test',
  });
}

describe('FamilyCard', () => {
  it('renders avatar, role kicker, name link, lifespan, and surety meter', async () => {
    mockOther();
    renderWith(
      <FamilyCard
        relation={baseRelation}
        focalPersonId="P-FOCAL00000000000000000000"
        isMergeCandidate={false}
      />,
    );
    expect(screen.getByText('parent')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('link').textContent).toBe('Reppot, Otto');
    });
    await waitFor(() => {
      expect(screen.getByText('(1857–1908)')).toBeInTheDocument();
    });
    expect(screen.getByTestId('surety-meter-high')).toBeInTheDocument();
  });

  it('renders the qualifier line when start_time/end_time are present', async () => {
    mockOther();
    const relation: Relation = {
      ...baseRelation,
      qualifiers: { start_time: '1880', end_time: '1908 (his death)' },
    };
    renderWith(
      <FamilyCard
        relation={relation}
        focalPersonId="P-FOCAL00000000000000000000"
        isMergeCandidate={false}
      />,
    );
    expect(screen.getByText('1880 — 1908 (his death)')).toBeInTheDocument();
  });

  it('renders the asymmetric warning chip when the reciprocal is missing', async () => {
    // Other person's relations list lacks the reverse `child` → `P-FOCAL`.
    mockOther({ relations: [] });
    renderWith(
      <FamilyCard
        relation={baseRelation}
        focalPersonId="P-FOCAL00000000000000000000"
        isMergeCandidate={false}
      />,
    );
    await waitFor(() => {
      expect(screen.getByTestId('family-card-asymmetric-chip')).toBeInTheDocument();
    });
  });

  it('renders the AI-staged chip when relation.created_by.kind === "agent"', async () => {
    mockOther();
    const relation = {
      ...baseRelation,
      created_by: { kind: 'agent', model: 'claude', version: '1', prompt_template_id: 'p' },
    } as unknown as Relation;
    renderWith(
      <FamilyCard
        relation={relation}
        focalPersonId="P-FOCAL00000000000000000000"
        isMergeCandidate={false}
      />,
    );
    expect(screen.getByTestId('family-card-ai-staged-chip')).toBeInTheDocument();
  });

  it('renders the merge-candidate chip when isMergeCandidate=true', async () => {
    mockOther();
    renderWith(
      <FamilyCard
        relation={baseRelation}
        focalPersonId="P-FOCAL00000000000000000000"
        isMergeCandidate={true}
      />,
    );
    expect(screen.getByTestId('family-card-merge-candidate-chip')).toBeInTheDocument();
  });
});
