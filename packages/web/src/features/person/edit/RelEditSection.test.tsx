import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { RelEditSection } from './RelEditSection';
import type { RelationCardState } from './RelationEditCard';

function renderWith(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  globalThis.fetch = vi.fn().mockResolvedValue(
    new Response('{}', {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-request-id': '01HXSTUB000000000000000000',
      },
    }),
  ) as unknown as typeof fetch;
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
}

const aDraft: RelationCardState = {
  kind: 'draft',
  draftId: 'd1',
  current: {
    kind: 'parent',
    other_id: null,
    surety: 'medium',
    qualifiers: {},
    reasoning: '',
    evidence_refs: [],
    autoMirror: true,
  },
};

describe('RelEditSection (Story 12.6 AC2)', () => {
  it('renders empty-state placeholder when cards is []', () => {
    renderWith(
      <RelEditSection
        icon="family_restroom"
        title="Parents"
        cards={[]}
        focalPersonId="P-FOCAL"
        kindLockedTo={['parent']}
        addCtaNoun="parent"
        onAdd={() => {}}
        onUpdateCard={() => {}}
        onDeleteCard={() => {}}
      />,
    );
    expect(screen.getByTestId('rel-edit-empty-parent')).toBeInTheDocument();
    expect(screen.getByText('Add a parent')).toBeInTheDocument();
  });

  it('fires onAdd when empty-state CTA is clicked', () => {
    const handleAdd = vi.fn();
    renderWith(
      <RelEditSection
        icon="family_restroom"
        title="Parents"
        cards={[]}
        focalPersonId="P-FOCAL"
        kindLockedTo={['parent']}
        addCtaNoun="parent"
        onAdd={handleAdd}
        onUpdateCard={() => {}}
        onDeleteCard={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('rel-edit-empty-add-parent'));
    expect(handleAdd).toHaveBeenCalled();
  });

  it('renders one RelationEditCard per card', () => {
    renderWith(
      <RelEditSection
        icon="family_restroom"
        title="Parents"
        cards={[aDraft]}
        focalPersonId="P-FOCAL"
        kindLockedTo={['parent']}
        addCtaNoun="parent"
        onAdd={() => {}}
        onUpdateCard={() => {}}
        onDeleteCard={() => {}}
      />,
    );
    expect(screen.getByTestId('relation-edit-card-draft-d1')).toBeInTheDocument();
    // No empty-state when cards has content.
    expect(screen.queryByTestId('rel-edit-empty-parent')).toBeNull();
  });

  it('renders the Add button in the section header', () => {
    renderWith(
      <RelEditSection
        icon="family_restroom"
        title="Parents"
        cards={[aDraft]}
        focalPersonId="P-FOCAL"
        kindLockedTo={['parent']}
        addCtaNoun="parent"
        onAdd={() => {}}
        onUpdateCard={() => {}}
        onDeleteCard={() => {}}
      />,
    );
    expect(screen.getByTestId('rel-edit-add-parent')).toBeInTheDocument();
  });
});
