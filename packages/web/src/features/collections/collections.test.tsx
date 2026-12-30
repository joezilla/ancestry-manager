import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import type * as UiModule from '../../ui';
import type { CollectionDetail, CollectionNode, PersonDocuments, SourcePeopleDetail } from '../../api/collections';

vi.mock('../../ui', async (orig) => {
  const actual = await orig<typeof UiModule>();
  return {
    ...actual,
    PersonPicker: ({ onChange, placeholder }: { onChange: (v: string | null) => void; placeholder?: string }) => (
      <button type="button" onClick={() => onChange('P-KARL')}>
        pick person ({placeholder})
      </button>
    ),
  };
});
vi.mock('../../api/collections', async (orig) => ({
  ...(await orig<object>()),
  listCollections: vi.fn(),
  getCollection: vi.fn(),
  getSourcePeople: vi.fn(),
  getPersonDocuments: vi.fn(),
  createCollection: vi.fn(() => Promise.resolve({ data: { status: 'applied', collection_id: 'CL-NEW' }, request_id: 'x' })),
  updateCollection: vi.fn(() => Promise.resolve({ data: { status: 'applied' }, request_id: 'x' })),
  updateCollectionItems: vi.fn(() => Promise.resolve({ data: { status: 'applied' }, request_id: 'x' })),
  updateSourcePeople: vi.fn(() => Promise.resolve({ data: { status: 'applied' }, request_id: 'x' })),
  setDocumentDate: vi.fn(() => Promise.resolve({ data: { status: 'applied' }, request_id: 'x' })),
  deleteCollection: vi.fn(() => Promise.resolve({ data: { deleted: 'CL-BRIEFE' }, request_id: 'x' })),
}));

import * as api from '../../api/collections';
import { CollectionsPage } from './CollectionsPage';
import { SourcePeoplePanel } from '../source/SourcePeoplePanel';
import { DocumentsTab } from '../person/DocumentsTab';

const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });

const tree: CollectionNode[] = [
  { id: 'CL-BRIEFE', parent_id: null, title: 'Familienbriefe', source_count: 2, sub_collection_count: 1 },
  { id: 'CL-KRIEG', parent_id: 'CL-BRIEFE', title: 'Feldpost', source_count: 0, sub_collection_count: 0 },
];
const detail: CollectionDetail = {
  collection: { id: 'CL-BRIEFE', title: 'Familienbriefe', description: 'Briefe 1898–1982.', parent_id: null, visibility: 'private', source_count: 2 },
  breadcrumb: [],
  sub_collections: [tree[1]!],
  sources: [
    { id: 'S-1898', title: 'Brief 1898', source_type: 'letter', date: '1898-11-02', year: 1898, people: [{ person_id: 'P-KARL', role: 'writer', display_name: 'Karl Muster' }] },
    { id: 'S-UND', title: 'Brief ohne Datum', source_type: 'letter', date: null, year: null, people: [] },
  ],
  total: 2,
  filters: { people: [{ person_id: 'P-KARL', display_name: 'Karl Muster', count: 1 }], years: [{ year: 1898, count: 1 }], undated: 1 },
};

function renderAt(url: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/collections" element={<CollectionsPage />} />
          <Route path="/collections/:collectionId" element={<CollectionsPage />} />
          <Route path="/sources/:id" element={<SourcePeoplePanel sourceId="S-1923" />} />
          <Route path="/people/:id" element={<DocumentsTab personId="P-KARL" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mock(api.listCollections).mockResolvedValue(ok({ collections: tree }));
  mock(api.getCollection).mockResolvedValue(ok(detail));
});

describe('Collections page', () => {
  it('lists the collection’s sources in document-date order with people and roles; undated last', async () => {
    renderAt('/collections/CL-BRIEFE');
    const table = await screen.findByRole('table', { name: 'Sources in this collection' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[0]!.textContent)).toEqual(['1898-11-02', 'Undated']);
    expect(within(rows[0]!).getByText('Karl Muster')).toBeInTheDocument();
    expect(within(rows[0]!).getByText(/Writer/)).toBeInTheDocument();
    expect(screen.getByText('Briefe 1898–1982.')).toBeInTheDocument();
    expect(screen.getByText(/2 sources · Private/)).toBeInTheDocument();
    expect(screen.getByTestId('collection-card-CL-KRIEG')).toBeInTheDocument();
  });

  it('person and year filters ask the server again with those filters', async () => {
    renderAt('/collections/CL-BRIEFE');
    await screen.findByRole('table', { name: 'Sources in this collection' });
    fireEvent.mouseDown(screen.getByLabelText('Person'));
    fireEvent.click(await screen.findByRole('option', { name: 'Karl Muster (1)' }));
    await waitFor(() => expect(api.getCollection).toHaveBeenLastCalledWith('CL-BRIEFE', expect.objectContaining({ person_id: 'P-KARL' }), expect.anything()));
    fireEvent.mouseDown(screen.getByLabelText('Year'));
    fireEvent.click(await screen.findByRole('option', { name: '1898 (1)' }));
    await waitFor(() => expect(api.getCollection).toHaveBeenLastCalledWith('CL-BRIEFE', expect.objectContaining({ person_id: 'P-KARL', year: 1898 }), expect.anything()));
  });

  it('removing a source only changes the collection', async () => {
    renderAt('/collections/CL-BRIEFE');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Brief 1898 from this collection' }));
    await waitFor(() => expect(api.updateCollectionItems).toHaveBeenCalledWith({ collection_id: 'CL-BRIEFE', remove_sources: ['S-1898'] }));
  });

  it('deletes a collection after saying its sources stay', async () => {
    renderAt('/collections/CL-BRIEFE');
    fireEvent.click(await screen.findByTestId('collection-delete'));
    expect(screen.getByText(/its 2 sources stay in the archive/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirm-delete'));
    await waitFor(() => expect(api.deleteCollection).toHaveBeenCalledWith('CL-BRIEFE'));
  });

  it('creates a collection and opens it; a duplicate title is refused with a message', async () => {
    renderAt('/collections');
    fireEvent.click(await screen.findByRole('button', { name: 'New collection' }));
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Familienbriefe' } });
    mock(api.createCollection).mockResolvedValueOnce(ok({ status: 'exists', collection_id: 'CL-BRIEFE' }));
    fireEvent.click(screen.getByTestId('collection-dialog-save'));
    expect(await screen.findByText(/already exists here/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Nachlass' } });
    fireEvent.click(screen.getByTestId('collection-dialog-save'));
    await waitFor(() => expect(api.createCollection).toHaveBeenLastCalledWith({ title: 'Nachlass' }));
  });
});

describe('Source page: people and collections', () => {
  const people: SourcePeopleDetail = {
    source_id: 'S-1923',
    title: 'Brief 1923',
    document_date: { precision: 'exact', value: '1923-04-12', surety: 'high' },
    date: '1923-04-12',
    people: [
      { person_id: 'P-ANNA', role: 'writer', display_name: 'Anna Beispiel' },
      { person_id: 'P-KARL', role: 'mentioned', display_name: 'Karl Muster' },
    ],
    collections: [{ id: 'CL-BRIEFE', title: 'Familienbriefe' }],
  };

  it('shows the document date, people by role and collections; adds and removes people', async () => {
    mock(api.getSourcePeople).mockResolvedValue(ok(people));
    renderAt('/sources/S-1923');
    expect(await screen.findByTestId('source-document-date')).toHaveTextContent('1923-04-12');
    expect(within(screen.getByLabelText('Writers')).getByText('Anna Beispiel')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Mentioneds')).getByText('Karl Muster')).toBeInTheDocument();
    expect(screen.getByText('Familienbriefe')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /pick person/ }));
    fireEvent.mouseDown(screen.getByLabelText('Role'));
    fireEvent.click(await screen.findByRole('option', { name: 'Recipient' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.updateSourcePeople).toHaveBeenCalledWith({ source_id: 'S-1923', add: [{ person_id: 'P-KARL', role: 'recipient' }] }));

    fireEvent.click(screen.getByLabelText('Remove Anna Beispiel as writer'));
    await waitFor(() => expect(api.updateSourcePeople).toHaveBeenCalledWith({ source_id: 'S-1923', remove: [{ person_id: 'P-ANNA', role: 'writer' }] }));
  });

  it('adds the source to another collection', async () => {
    mock(api.getSourcePeople).mockResolvedValue(ok({ ...people, collections: [] }));
    renderAt('/sources/S-1923');
    await screen.findByTestId('source-people-panel');
    fireEvent.mouseDown(await screen.findByLabelText('Add to collection'));
    fireEvent.click(await screen.findByRole('option', { name: 'Feldpost' }));
    await waitFor(() => expect(api.updateCollectionItems).toHaveBeenCalledWith({ collection_id: 'CL-KRIEG', add_sources: ['S-1923'] }));
  });
});

describe('Person page: Documents tab', () => {
  it('lists the documents with the person’s roles and filters by role', async () => {
    const docs: PersonDocuments = {
      person_id: 'P-KARL',
      total: 2,
      counts: { writer: 1, recipient: 1, mentioned: 1 },
      documents: [
        { id: 'S-1898', title: 'Brief 1898', source_type: 'letter', roles: ['writer'], date: '1898-11-02' },
        { id: 'S-1923', title: 'Brief 1923', source_type: 'letter', roles: ['recipient', 'mentioned'], date: '1923-04-12' },
      ],
    };
    mock(api.getPersonDocuments).mockResolvedValue(ok(docs));
    renderAt('/people/P-KARL');
    const table = await screen.findByRole('table', { name: 'Documents' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[1]!).getByText('Recipient')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Mentioned')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Writer (1)' }));
    await waitFor(() => expect(api.getPersonDocuments).toHaveBeenLastCalledWith('P-KARL', 'writer', expect.anything()));
  });
});
