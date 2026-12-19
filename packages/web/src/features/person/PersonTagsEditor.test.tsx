import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PersonTagsEditor } from './PersonTagsEditor';
import type * as EntitiesModule from '../../api/entities';

vi.mock('../../api/entities', async (orig) => {
  const actual = await orig<typeof EntitiesModule>();
  return { ...actual, updatePersonMetadata: vi.fn() };
});
vi.mock('../../api/categories', () => ({
  listCategories: vi.fn(() =>
    Promise.resolve({ data: { rows: [{ tag: 'category:family/rosenmeyer', label: 'family/rosenmeyer', count: 3 }], total: 1 }, requestId: 'r' }),
  ),
}));
vi.mock('./PendingReviewChip', () => ({
  PendingReviewChip: ({ proposedReasoning }: { proposedReasoning: string }) => (
    <div data-testid="pending-chip">{proposedReasoning}</div>
  ),
}));

import { updatePersonMetadata } from '../../api/entities';

const PID = 'P-01KX0000000000000000000003';

function renderEditor(tags: string[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PersonTagsEditor personId={PID} tags={tags} />
    </QueryClientProvider>,
  );
}

describe('PersonTagsEditor', () => {
  beforeEach(() => {
    (updatePersonMetadata as unknown as ReturnType<typeof vi.fn>).mockReset();
    (updatePersonMetadata as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { request_id: '01KRBWTPYYCVQK9MQY632PTAGS', status: 'staged' },
      requestId: 'x',
    });
  });

  it('shows the count, and "Add tags" when there are none', () => {
    const { unmount } = renderEditor(['rosenmeyer-research', 'stockholm']);
    expect(screen.getByTestId('tag-count-pill')).toHaveTextContent('2 tags');
    unmount();
    renderEditor([]);
    expect(screen.getByTestId('tag-count-pill')).toHaveTextContent('Add tags');
  });

  it('removes and adds tags, saves them as one staged update, and shows the approve chip', async () => {
    renderEditor(['rosenmeyer-research', 'stockholm']);
    fireEvent.click(screen.getByTestId('tag-count-pill'));
    const save = screen.getByTestId('tag-editor-save');
    expect(save).toBeDisabled(); // nothing changed yet

    fireEvent.click(screen.getByLabelText('Remove stockholm'));
    const input = screen.getByLabelText('Add a tag');
    fireEvent.change(input, { target: { value: 'danzig' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByTestId('tag-editor-chips')).toHaveTextContent('danzig');

    fireEvent.click(save);
    await waitFor(() =>
      expect(updatePersonMetadata).toHaveBeenCalledWith(
        { entity_id: PID, frontmatter: { tags: ['rosenmeyer-research', 'danzig'] } },
        expect.any(String),
      ),
    );
    expect(await screen.findByTestId('pending-chip')).toHaveTextContent('Tags: add danzig; remove stockholm');
  });

  it('does not add duplicates or blanks', () => {
    renderEditor(['stockholm']);
    fireEvent.click(screen.getByTestId('tag-count-pill'));
    const input = screen.getByLabelText('Add a tag');
    fireEvent.change(input, { target: { value: '  stockholm ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getAllByText('stockholm')).toHaveLength(1);
    expect(screen.getByTestId('tag-editor-save')).toBeDisabled();
  });
});
