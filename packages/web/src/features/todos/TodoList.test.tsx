import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { TodoList } from './TodoList';
import type { TodoRow } from '../../api/todos';

vi.mock('../../api/todos', () => ({
  listTodos: vi.fn(),
  getTodo: vi.fn(() =>
    Promise.resolve({
      data: {
        todo: {
          id: 'TD-1',
          title: 'Birth has no source',
          subject: 'P-1',
          kind: 'unsourced',
          priority: 'high',
          status: 'open',
          refs: ['P-01KX0000000000000000000002#CO-01KS0000000000000000000001'],
          details: 'Only from the **Ancestry** tree.',
          created: '2026-12-21T10:00:00.000Z',
          updated: '2026-12-21T10:00:00.000Z',
          created_by: { kind: 'agent', model: 'claude-opus-5-5', version: '1', prompt_template_id: 'review' },
        },
      },
      request_id: 'x',
    }),
  ),
  createTodo: vi.fn(() => Promise.resolve({ data: { todo: {} }, request_id: 'x' })),
  updateTodo: vi.fn(() => Promise.resolve({ data: { todo: {} }, request_id: 'x' })),
}));

import * as api from '../../api/todos';

const row = (over: Partial<TodoRow>): TodoRow => ({
  id: 'TD-1',
  subject_id: 'P-01KX0000000000000000000002',
  subject_name: 'Haußmann, Bernhard Theodor',
  status: 'open',
  kind: 'unsourced',
  priority: 'high',
  title: 'Birth has no source',
  created: '2026-12-21T10:00:00.000Z',
  updated: '2026-12-21T10:00:00.000Z',
  created_by: 'claude-opus-5-5@1/review',
  ...over,
});

function renderList(subject?: string, url = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <TodoList {...(subject ? { subject } : {})} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TodoList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (api.listTodos as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { rows: [row({}), row({ id: 'TD-2', title: 'Second spouse dates conflict', kind: 'inconsistent', priority: 'normal', created_by: 'human' })], total: 2 },
      request_id: 'x',
    });
  });

  it('lists open to-dos for the person with kind, priority and who flagged them', async () => {
    renderList('P-01KX0000000000000000000002');
    const first = await screen.findByTestId('todo-TD-1');
    expect(first).toHaveTextContent('Birth has no source');
    expect(first).toHaveTextContent('Unsourced');
    expect(first).toHaveTextContent('High priority');
    expect(first).toHaveTextContent('by Claude');
    expect(screen.getByTestId('todo-TD-2')).toHaveTextContent('by you');
    expect(api.listTodos).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'P-01KX0000000000000000000002', status: ['open'] }),
      expect.anything(),
    );
  });

  // Rootline 2.0, Story 32.3: the filters live in the URL, so a reload or a link keeps them.
  it('reads its filters from the URL', async () => {
    renderList(undefined, '/todos?todo_view=closed&todo_kind=missing');
    await waitFor(() =>
      expect(api.listTodos).toHaveBeenCalledWith(expect.objectContaining({ status: ['done', 'wontfix'], kind: ['missing'] }), expect.anything()),
    );
  });

  it('ticking marks it done', async () => {
    renderList('P-01KX0000000000000000000002');
    fireEvent.click(await screen.findByLabelText('Mark done: Birth has no source'));
    await waitFor(() => expect(api.updateTodo).toHaveBeenCalledWith('TD-1', { status: 'done' }));
  });

  it('expanding shows the details and what it is about; "Won\'t fix" closes it', async () => {
    renderList('P-01KX0000000000000000000002');
    fireEvent.click(await screen.findByText('Birth has no source'));
    const details = await screen.findByTestId('todo-details');
    expect(details).toHaveTextContent('Only from the Ancestry tree.');
    expect(within(details).getByRole('link')).toHaveAttribute('href', '/people/P-01KX0000000000000000000002#CO-01KS0000000000000000000001');
    fireEvent.click(within(details).getByRole('button', { name: "Won't fix" }));
    await waitFor(() => expect(api.updateTodo).toHaveBeenCalledWith('TD-1', { status: 'wontfix' }));
  });

  it('adds a to-do for the person', async () => {
    renderList('P-01KX0000000000000000000002');
    fireEvent.click(await screen.findByTestId('todo-add'));
    fireEvent.change(screen.getByLabelText("What's missing or wrong?"), { target: { value: 'No death record' } });
    fireEvent.click(screen.getByTestId('todo-add-save'));
    await waitFor(() =>
      expect(api.createTodo).toHaveBeenCalledWith({ subject: 'P-01KX0000000000000000000002', title: 'No death record', kind: 'missing', priority: 'normal' }),
    );
  });

  it('the archive-wide list shows whose to-do it is and has no Add button', async () => {
    renderList();
    const first = await screen.findByTestId('todo-TD-1');
    expect(within(first).getByRole('link', { name: 'Haußmann, Bernhard Theodor' })).toBeInTheDocument();
    expect(screen.queryByTestId('todo-add')).toBeNull();
  });
});
