import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { FamilyTab } from './FamilyTab';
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

function person(over: Partial<PersonFrontmatter> = {}): PersonFrontmatter {
  return {
    id: 'P-FOCAL00000000000000000000',
    type: 'person',
    schema_version: 1,
    display_name: 'Test',
    visibility: 'private',
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    relations: [],
    ...over,
  };
}

beforeEach(() => {
  (getPersonById as unknown as ReturnType<typeof vi.fn>).mockReset();
  // Default: simple mock that returns minimal data so FamilyCard renders.
  (getPersonById as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    data: { frontmatter: { id: 'P-OTHER', display_name: 'Other', relations: [] } },
    requestId: 'req',
  });
});

describe('FamilyTab', () => {
  it('renders skeletons while loading', () => {
    renderWith(<FamilyTab person={undefined} isLoading={true} />);
    expect(screen.getByTestId('tab-content-family')).toBeInTheDocument();
  });

  it('renders all 5 sections (Parents, Spouses, Children, Siblings, Extended)', () => {
    renderWith(<FamilyTab person={person()} isLoading={false} />);
    ['parents', 'spouses-partners', 'children', 'siblings', 'extended'].forEach((key) => {
      expect(screen.getByTestId(`family-section-${key}`)).toBeInTheDocument();
    });
  });

  it('renders each section\'s empty copy when no matching relations exist', () => {
    renderWith(<FamilyTab person={person()} isLoading={false} />);
    expect(screen.getByText('No parents recorded yet.')).toBeInTheDocument();
    expect(screen.getByText('No spouses or partners recorded yet.')).toBeInTheDocument();
    expect(screen.getByText('No children recorded yet.')).toBeInTheDocument();
  });

  // Story 12.7 — Add buttons now enabled + open AddRelativeModal.
  it('renders "Add" buttons ENABLED (Story 12.7 wired the AddRelativeModal trigger)', () => {
    renderWith(<FamilyTab person={person()} isLoading={false} />);
    const addBtn = screen.getByTestId('family-section-parents-add');
    expect(addBtn).not.toBeDisabled();
  });

  it('computes Data Quality counters (AI-staged + merge-candidates + DND + avg surety)', () => {
    renderWith(
      <FamilyTab
        person={person({
          relations: [
            { kind: 'parent', other_id: 'P-A', surety: 'high' },
            {
              kind: 'spouse',
              other_id: 'P-B',
              surety: 'medium',
              // AI-staged
              ...({ created_by: { kind: 'agent', model: 'x', version: '1', prompt_template_id: 'p' } } as object),
            } as unknown as NonNullable<PersonFrontmatter['relations']>[number],
          ],
          candidate_merge_with: [{ person_id: 'P-MERGE', recorded_at: '2026-01-01T00:00:00Z' }],
          dnd_pair_ids: ['P-DND'],
        })}
        isLoading={false}
      />,
    );
    expect(screen.getByTestId('dq-ai-staged').textContent).toContain('1');
    expect(screen.getByTestId('dq-merge').textContent).toContain('1');
    expect(screen.getByTestId('dq-dnd').textContent).toContain('1');
    // Avg surety: (high=4 + medium=3) / 2 = 3.5 → rounds to 4 = 'high'
    expect(screen.getByTestId('dq-avg-surety').textContent).toContain('high');
  });
});

describe('FamilyTab — Epic 18 "Open in tree"', () => {
  it('starts a tree-explorer view from this person', () => {
    render(
      <MemoryRouter initialEntries={['/people/P-FOCAL00000000000000000000']}>
        <ThemeProvider theme={theme}>
          <QueryClientProvider client={freshClient()}>
            <Routes>
              <Route path="/people/:id" element={<FamilyTab person={person()} isLoading={false} />} />
              <Route path="/tree" element={<div data-testid="tree-route" />} />
            </Routes>
          </QueryClientProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('family-tab-open-in-tree'));
    expect(screen.getByTestId('tree-route')).toBeInTheDocument();
  });
});
