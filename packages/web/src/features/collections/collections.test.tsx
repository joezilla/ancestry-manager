import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type * as UiModule from '../../ui';
import type { PersonDocuments, SourceLibrary, SourcePeopleDetail } from '../../api/collections';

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
  getSourceLibrary: vi.fn(),
  getSourcePeople: vi.fn(),
  getPersonDocuments: vi.fn(),
  createCollection: vi.fn(() => Promise.resolve({ data: { status: 'applied', collection_id: 'CL-NEW' }, request_id: 'x' })),
  updateCollection: vi.fn(() => Promise.resolve({ data: { status: 'applied' }, request_id: 'x' })),
  updateCollectionItems: vi.fn(() => Promise.resolve({ data: { status: 'applied' }, request_id: 'x' })),
  updateSourcePeople: vi.fn(() => Promise.resolve({ data: { status: 'applied' }, request_id: 'x' })),
  setDocumentDate: vi.fn(() => Promise.resolve({ data: { status: 'applied' }, request_id: 'x' })),
  deleteCollection: vi.fn(() => Promise.resolve({ data: { deleted: 'CL-BRIEFE' }, request_id: 'x' })),
}));
vi.mock('../../api/entities', async (orig) => ({
  ...(await orig<object>()),
  getSourceById: vi.fn((id: string) =>
    Promise.resolve({ data: { frontmatter: { id, attachments: id === 'S-UND' ? [] : [{ attachment_id: `AT-${id}`, role: 'primary_scan' }] }, body: '' }, request_id: 'x' }),
  ),
  getAttachmentEntity: vi.fn((id: string) =>
    Promise.resolve({ data: { frontmatter: { id, kind: 'img', original_filename: `${id}.jpg`, transcription_language: 'de' }, body: id === 'AT-S-1898' ? 'Liebe Anna, gestern kam Dein Brief.' : '' }, request_id: 'x' }),
  ),
}));

import * as api from '../../api/collections';
import { CollectionsPage } from './CollectionsPage';
import { SourcePeoplePanel } from '../source/SourcePeoplePanel';
import { DocumentsTab } from '../person/DocumentsTab';

const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const ok = <T,>(data: T) => ({ data, request_id: 'x' });

const karl = { person_id: 'P-KARL', name: 'Karl Muster' };
const library: SourceLibrary = {
  collections: [
    { id: 'CL-BRIEFE', parent_id: null, title: 'Familienbriefe', description: 'Briefe 1898–1982.', source_count: 2, sub_collection_count: 1 },
    { id: 'CL-KRIEG', parent_id: 'CL-BRIEFE', title: 'Feldpost', description: '', source_count: 1, sub_collection_count: 0 },
    { id: 'CL-KIRCHE', parent_id: null, title: 'Kirchenbuch', description: '', source_count: 1, sub_collection_count: 0 },
  ],
  sources: [
    { id: 'S-1898', title: 'Brief 1898', source_type: 'letter', date: '1898-11-02', year: 1898, sort_key: '1898-11-02', people: [{ ...karl, role: 'writer' }], scan: true, transcribed: true, excerpt: 'Liebe Anna, gestern kam Dein Brief.' },
    { id: 'S-1901', title: 'Taufeintrag', source_type: 'church_record', date: '1901', year: 1901, sort_key: '1901', people: [], scan: true, transcribed: true, excerpt: 'Getauft am …' },
    { id: 'S-1917', title: 'Feldpostkarte', source_type: 'postcard', date: '1917-05', year: 1917, sort_key: '1917-05', people: [{ ...karl, role: 'writer' }, { person_id: 'P-ANNA', name: 'Anna Beispiel', role: 'recipient' }], scan: true, transcribed: false, excerpt: null },
    { id: 'S-UND', title: 'Brief ohne Datum', source_type: 'letter', date: null, year: null, sort_key: null, people: [], scan: false, transcribed: false, excerpt: null },
  ],
  collection_items: { 'CL-BRIEFE': ['S-1898', 'S-UND'], 'CL-KRIEG': ['S-1917'], 'CL-KIRCHE': ['S-1901'] },
};

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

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
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mock(api.getSourceLibrary).mockResolvedValue(ok(library));
  mock(api.listCollections).mockResolvedValue(ok({ collections: library.collections }));
});

const sections = () => within(screen.getByTestId('source-list')).getAllByRole('region').map((r) => r.getAttribute('aria-label'));

describe('Collections page', () => {
  it('all collections: a section for a collection with collections inside, cards with what is in them', async () => {
    renderAt('/collections');
    expect(await screen.findByTestId('sources-meta')).toHaveTextContent('2 collections · 4 sources');
    expect(screen.getByTestId('collection-section-CL-BRIEFE')).toHaveTextContent('1898 to 1917 · 3 sources in 1 sub-collection');
    // A collection without sub-collections is a box of its own, its stats right in it.
    const kirche = screen.getByTestId('collection-box-CL-KIRCHE');
    expect(kirche).toHaveTextContent('Kirchenbuch1901 · 1 source');
    expect(kirche).toHaveTextContent('One church record.');
    expect(within(screen.getByTestId('collection-box-CL-BRIEFE')).queryByTestId('collection-card-CL-KIRCHE')).not.toBeInTheDocument();
    const feldpost = screen.getByTestId('collection-card-CL-KRIEG');
    expect(feldpost).toHaveTextContent('1917 · 1 source');
    expect(feldpost).toHaveTextContent('1 scan');
    expect(feldpost).toHaveTextContent('1 to transcribe');
    // No description: a line written from the sources.
    expect(feldpost).toHaveTextContent('One postcard, Anna Beispiel and Karl Muster.');
    // The panel: the library and your collections.
    expect(screen.getByTestId('library-needs-text')).toHaveTextContent('1 source');
    expect(screen.getByTestId('library-needs-date')).toHaveTextContent('1 source');
  });

  it('a collection with 24 sub-collections shows six slots until expanded; a filter limits the matching ones', async () => {
    const kids = Array.from({ length: 24 }, (_, i) => ({ id: `CL-K${i}`, parent_id: 'CL-BIG', title: `Letters, ${1900 + i} to ${1901 + i}`, description: '', source_count: 1, sub_collection_count: 0 }));
    const sources = kids.map((k, i) => ({ ...library.sources[0]!, id: `S-K${i}`, year: 1900 + i, sort_key: String(1900 + i), people: i < 7 ? library.sources[0]!.people : [] }));
    mock(api.getSourceLibrary).mockResolvedValue(
      ok({ collections: [{ id: 'CL-BIG', parent_id: null, title: 'Archive', description: '', source_count: 0, sub_collection_count: 24 }, ...kids], sources, collection_items: Object.fromEntries(kids.map((k, i) => [k.id, [`S-K${i}`]])) }),
    );
    renderAt('/collections');
    const box = await screen.findByTestId('collection-box-CL-BIG');
    expect(within(box).getAllByTestId(/^collection-card-/)).toHaveLength(5);
    // Ordered by start year, the range taken out of the title.
    expect(within(box).getAllByTestId(/^collection-card-/)[0]).toHaveTextContent('Letters1900 to 1901 · 1 source');
    fireEvent.click(within(box).getByRole('button', { name: 'Show 19 more' }));
    expect(within(box).getAllByTestId(/^collection-card-/)).toHaveLength(24);
    fireEvent.click(within(box).getByRole('button', { name: 'Show fewer' }));
    expect(within(box).getAllByTestId(/^collection-card-/)).toHaveLength(5);
  });

  it('with a filter on, only matching sub-collections count toward the limit', async () => {
    const kids = Array.from({ length: 24 }, (_, i) => ({ id: `CL-K${i}`, parent_id: 'CL-BIG', title: `Set ${i}`, description: '', source_count: 1, sub_collection_count: 0 }));
    const sources = kids.map((k, i) => ({ ...library.sources[0]!, id: `S-K${i}`, year: 1900 + i, sort_key: String(1900 + i), people: i < 6 ? library.sources[0]!.people : [] }));
    mock(api.getSourceLibrary).mockResolvedValue(
      ok({ collections: [{ id: 'CL-BIG', parent_id: null, title: 'Archive', description: '', source_count: 0, sub_collection_count: 24 }, ...kids], sources, collection_items: Object.fromEntries(kids.map((k, i) => [k.id, [`S-K${i}`]])) }),
    );
    renderAt('/collections?people=P-KARL');
    const box = await screen.findByTestId('collection-box-CL-BIG');
    expect(within(box).getAllByTestId(/^collection-card-/)).toHaveLength(6);
    expect(within(box).queryByRole('button', { name: /more/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('collection-section-CL-BIG')).toHaveTextContent('6 of 24 sources in 6 sub-collections');
  });

  it('a collection lists its sources and those inside it by year, undated last', async () => {
    renderAt('/collections/CL-BRIEFE');
    await screen.findByTestId('source-list');
    expect(sections()).toEqual(['1898', '1917', 'No date']);
    expect(screen.getByTestId('sources-meta')).toHaveTextContent('1898 to 1917 · 3 sources');
    expect(screen.getByText('Briefe 1898–1982.')).toBeInTheDocument();
    expect(screen.getByTestId('source-row-S-1898')).toHaveTextContent('2 Nov');
    expect(screen.getByTestId('source-row-S-1898')).toHaveTextContent('Liebe Anna, gestern kam Dein Brief.');
    expect(screen.getByTestId('source-row-S-1917')).toHaveTextContent('Needs transcript');
  });

  it('filters by person; the filter is in the URL and shows as a chip', async () => {
    renderAt('/collections/CL-BRIEFE');
    fireEvent.click(await screen.findByTestId('source-filter-button'));
    const pop = await screen.findByTestId('source-filter');
    fireEvent.click(within(pop).getByRole('button', { name: 'Karl Muster 2' }));
    fireEvent.click(within(pop).getByTestId('source-filter-show'));
    await waitFor(() => expect(screen.getByTestId('sources-meta')).toHaveTextContent('2 of 3 sources'));
    expect(screen.getByTestId('where')).toHaveTextContent('people=P-KARL');
    expect(sections()).toEqual(['1898', '1917']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter: Karl Muster' }));
    await waitFor(() => expect(sections()).toEqual(['1898', '1917', 'No date']));
  });

  it('reads a source in place and steps to the next; removes a source of its own from the collection', async () => {
    renderAt('/collections/CL-BRIEFE');
    fireEvent.click(await screen.findByTestId('source-row-S-1898'));
    const reader = await screen.findByTestId('source-reader');
    expect(within(reader).getByRole('heading', { level: 1 })).toHaveTextContent('Brief 1898');
    expect(await within(reader).findByText('Liebe Anna, gestern kam Dein Brief.')).toBeInTheDocument();
    expect(within(reader).getByTestId('reader-pos')).toHaveTextContent('1 of 3');
    expect(within(reader).getByTestId('reader-meta')).toHaveTextContent('2 Nov 1898 · Letter · Transcribed');
    expect(screen.getByTestId('where')).toHaveTextContent('read=S-1898');
    fireEvent.click(within(reader).getByTestId('reader-more'));
    fireEvent.click(await screen.findByTestId('reader-remove'));
    await waitFor(() => expect(api.updateCollectionItems).toHaveBeenCalledWith({ collection_id: 'CL-BRIEFE', remove_sources: ['S-1898'] }));
  });

  it('Later moves to the next source; a source from a collection inside cannot be removed here', async () => {
    renderAt('/collections/CL-BRIEFE?read=S-1898');
    fireEvent.click(await screen.findByTestId('reader-next'));
    expect(await screen.findByRole('heading', { level: 1, name: /Feldpostkarte/ })).toBeInTheDocument();
    expect(screen.getByTestId('reader-pos')).toHaveTextContent('2 of 3');
    expect(await screen.findByText('No transcript yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('reader-more'));
    expect(await screen.findByTestId('reader-open-source')).toBeInTheDocument();
    expect(screen.queryByTestId('reader-remove')).not.toBeInTheDocument();
  });

  it('links a person to a source from the reader', async () => {
    renderAt('/collections/CL-BRIEFE?read=S-UND');
    fireEvent.click(await screen.findByTestId('reader-link-person'));
    fireEvent.click(screen.getByRole('button', { name: /pick person/ }));
    fireEvent.click(screen.getByTestId('reader-link-save'));
    await waitFor(() => expect(api.updateSourcePeople).toHaveBeenCalledWith({ source_id: 'S-UND', add: [{ person_id: 'P-KARL', role: 'writer' }] }));
  });

  it('Needs a transcript: sources with a scan and no transcript', async () => {
    renderAt('/collections?view=sources&needs=text');
    expect(await screen.findByRole('heading', { level: 1, name: 'Needs a transcript' })).toBeInTheDocument();
    expect(screen.getByTestId('source-row-S-1917')).toBeInTheDocument();
    expect(screen.queryByTestId('source-row-S-1898')).not.toBeInTheDocument();
    expect(screen.getByTestId('library-needs-text')).toHaveAttribute('aria-current', 'page');
  });

  it('deletes a collection after saying its sources stay', async () => {
    renderAt('/collections/CL-BRIEFE');
    fireEvent.click(await screen.findByTestId('collection-more'));
    fireEvent.click(await screen.findByTestId('collection-delete'));
    expect(screen.getByText(/its 2 sources stay in the archive/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirm-delete'));
    await waitFor(() => expect(api.deleteCollection).toHaveBeenCalledWith('CL-BRIEFE'));
  });

  it('creates a collection and opens it; a duplicate title is refused with a message', async () => {
    renderAt('/collections');
    fireEvent.click(await screen.findByTestId('collection-new'));
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Familienbriefe' } });
    mock(api.createCollection).mockResolvedValueOnce(ok({ status: 'exists', collection_id: 'CL-BRIEFE' }));
    fireEvent.click(screen.getByTestId('collection-dialog-save'));
    expect(await screen.findByText(/already exists here/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Nachlass' } });
    fireEvent.click(screen.getByTestId('collection-dialog-save'));
    await waitFor(() => expect(api.createCollection).toHaveBeenLastCalledWith({ title: 'Nachlass' }));
  });
});

describe('Collections on a phone', () => {
  const real = window.matchMedia;
  beforeEach(() => {
    // A phone: every min-width query is false.
    window.matchMedia = ((q: string) => ({ matches: !/min-width/.test(q), media: q, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = real;
  });

  it('no panel toggle; New collection floats; the title opens the collection list as a sheet', async () => {
    renderAt('/collections');
    expect(await screen.findByTestId('sources-fab')).toHaveAccessibleName('New collection');
    expect(screen.queryByTestId('sources-panel-toggle')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sources-title-button'));
    fireEvent.click(await screen.findByTestId('collection-row-CL-BRIEFE'));
    expect(await screen.findByTestId('collection-row-CL-KRIEG')).toBeInTheDocument();
  });

  it('a collection inside another: back link, a strip of its siblings, Add sources floating; the reader has Earlier and Later at the foot', async () => {
    renderAt('/collections/CL-KRIEG');
    expect(await screen.findByTestId('sources-back-link')).toHaveTextContent('Familienbriefe');
    expect(within(screen.getByTestId('sub-collection-strip')).getAllByRole('link').map((a) => a.textContent)).toEqual(['All 3', 'Feldpost 1']);
    expect(screen.getByTestId('sources-fab')).toHaveAccessibleName('Add sources');
    fireEvent.click(screen.getByTestId('source-row-S-1917'));
    expect(await screen.findByTestId('reader-bar')).toHaveTextContent('1 of 1');
    expect(screen.queryByTestId('sources-fab')).not.toBeInTheDocument();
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
    expect(await screen.findByTestId('source-document-date')).toHaveTextContent('12 Apr 1923');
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
