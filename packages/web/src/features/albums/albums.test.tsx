import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import type * as UiModule from '../../ui';
import type { AlbumDetail, AlbumNode, PhotoDetail } from '../../api/photos';

vi.mock('../../ui', async (orig) => {
  const actual = await orig<typeof UiModule>();
  return {
    ...actual,
    PersonPicker: ({ onChange, placeholder }: { onChange: (v: string | null) => void; placeholder?: string }) => (
      <button type="button" onClick={() => onChange('P-ANNA')}>
        pick person ({placeholder})
      </button>
    ),
    PlaceEditor: () => <div>place editor</div>,
  };
});
vi.mock('../../api/entities', async (orig) => ({
  ...(await orig<object>()),
  listStagedWrites: vi.fn(() => Promise.resolve({ data: { rows: [{ request_id: 'R-1' }], total: 1 }, request_id: 'x' })),
  getStagedWrite: vi.fn(() =>
    Promise.resolve({
      data: { request_id: 'R-1', proposed_by: { kind: 'agent', model: 'claude-opus-5-5', version: '1', prompt_template_id: 'backs' }, payload: { back_text: { text: 'Hochzeit Otto u. Anna', translation: 'Wedding' } } },
      request_id: 'x',
    }),
  ),
  approveStagedWrite: vi.fn(() => Promise.resolve({ data: { request_id: 'R-1', status: 'approved' }, request_id: 'x' })),
  rejectStagedWrite: vi.fn(() => Promise.resolve({ data: { request_id: 'R-1', status: 'rejected' }, request_id: 'x' })),
}));
vi.mock('../../api/photos', async (orig) => ({
  ...(await orig<object>()),
  listAlbums: vi.fn(),
  getAlbum: vi.fn(),
  getPhoto: vi.fn(),
  findPhotos: vi.fn(() => Promise.resolve({ data: { total: 0, rows: [] }, request_id: 'x' })),
  createAlbum: vi.fn(() => Promise.resolve({ data: { status: 'applied', album_id: 'AL-NEW' }, request_id: 'x' })),
  updateAlbum: vi.fn(() => Promise.resolve({ data: { status: 'applied' }, request_id: 'x' })),
  updateAlbumItems: vi.fn(() => Promise.resolve({ data: { status: 'applied' }, request_id: 'x' })),
  updatePhoto: vi.fn(() => Promise.resolve({ data: { status: 'applied', face_ids: ['FACE-1'] }, request_id: 'x' })),
  uploadPhoto: vi.fn(() => Promise.resolve('PH-UP')),
  uploadBack: vi.fn(() => Promise.resolve()),
  deleteAlbum: vi.fn(() => Promise.resolve({ data: { deleted: 'AL-WED' }, request_id: 'x' })),
  deletePhoto: vi.fn(() => Promise.resolve({ data: { deleted: 'PH-1' }, request_id: 'x' })),
}));

import * as api from '../../api/photos';
import * as entities from '../../api/entities';
import { AlbumsPage } from './AlbumsPage';
import { PhotoViewerPage } from '../photos/PhotoViewerPage';

const mock = <T,>(f: unknown) => f as ReturnType<typeof vi.fn<(...a: unknown[]) => Promise<T>>>;
const albums: AlbumNode[] = [
  { album_id: 'AL-FAM', parent_id: null, title: "Grandma Walsh's albums", cover_photo_id: null, kind: 'family-history', photo_count: 0, total_photo_count: 2 },
  { album_id: 'AL-WED', parent_id: 'AL-FAM', title: 'Wedding 1921', cover_photo_id: 'PH-1', kind: 'family-history', photo_count: 2 },
  { album_id: 'AL-ME', parent_id: null, title: 'My photos', cover_photo_id: null, kind: 'personal', photo_count: 0 },
];
const front = { attachment_id: 'AT-F', local_path: 'attachments/img/f.png' };
const wedding: AlbumDetail = {
  album: { id: 'AL-WED', title: 'Wedding 1921', kind: 'family-history', description: 'Otto and Anna.', parent_id: 'AL-FAM', cover_photo_id: 'PH-1', date_range: null, original_artifact_id: null, updated: null },
  breadcrumb: [{ id: 'AL-FAM', title: "Grandma Walsh's albums" }],
  children: [],
  photos: [
    { id: 'PH-1', title: 'On the steps', display_name: 'On the steps', date: '12 May 1921', front, has_back: true, has_back_text: false, people_count: 2 },
    { id: 'PH-2', title: null, display_name: 'Untitled photo', date: null, front, has_back: false, has_back_text: false, people_count: 0 },
  ],
};
const photo: PhotoDetail = {
  photo: {
    id: 'PH-1',
    title: 'On the steps',
    display_name: 'On the steps',
    date: '12 May 1921',
    place_ref: null,
    place_name: null,
    place_text: 'Danzig',
    front,
    back: { attachment_id: 'AT-B', local_path: 'attachments/img/b.png' },
    back_text: null,
    people: [{ id: 'FACE-OTTO', person_id: 'P-OTTO', person_name: 'Walsh, Otto', region: { x: 0.3, y: 0.3, w: 0.1, h: 0.1 } }],
    events: [],
    notes: '',
    original_artifact_id: null,
    tags: [],
    updated: null,
  },
  albums: [{ album_id: 'AL-WED', title: 'Wedding 1921' }],
  event_options: [{ ref: 'P-OTTO#CO-MAR', label: 'Marriage with Anna Kelly · 12 May 1921', person_id: 'P-OTTO', person_name: 'Walsh, Otto', fact: 'marriage' }],
};

function renderAt(url: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/albums" element={<AlbumsPage />} />
          <Route path="/albums/:albumId" element={<AlbumsPage />} />
          <Route path="/albums/:albumId/photos/:photoId" element={<PhotoViewerPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  // jsdom has no layout or pointer capture.
  Element.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  HTMLElement.prototype.setPointerCapture = () => {};
});
beforeEach(() => {
  vi.clearAllMocks();
  mock(api.listAlbums).mockResolvedValue({ data: { albums }, request_id: 'x' });
  mock(api.getAlbum).mockResolvedValue({ data: wedding, request_id: 'x' });
  mock(api.getPhoto).mockResolvedValue({ data: photo, request_id: 'x' });
});

describe('Story 26.4b — blob images in albums and person photos', () => {
  it('album photo tiles show blob images by id', async () => {
    const blob = { attachment_id: 'AT-BLOB', storage: 'blob' as const };
    mock(api.getAlbum).mockResolvedValue({ data: { ...wedding, photos: wedding.photos.map((p) => ({ ...p, front: blob })) }, request_id: 'x' });
    renderAt('/albums/AL-WED');
    const img = await screen.findByAltText('On the steps');
    expect(img).toHaveAttribute('src', '/api/attachment_thumbnail/AT-BLOB'); // Story 26.5: the thumbnail first
  });

  it("person photos show blob images by id", async () => {
    const { PersonPhotos } = await import('../photos/PersonPhotos');
    mock(api.findPhotos).mockResolvedValue({
      data: { total: 1, rows: [{ ...wedding.photos[0]!, front: { attachment_id: 'AT-BLOB2', storage: 'blob' } }] },
      request_id: 'x',
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <PersonPhotos personId="P-OTTO" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByAltText('On the steps')).toHaveAttribute('src', '/api/attachment_thumbnail/AT-BLOB2');
  });
});

describe('AlbumsPage', () => {
  it('shows top-level albums with counts that include their sub-albums, and creates an album', async () => {
    renderAt('/albums');
    const card = await screen.findByTestId('album-card-AL-FAM');
    expect(card).toHaveTextContent('2 photos · 1 album');
    fireEvent.click(screen.getAllByRole('button', { name: /New album/ })[0]!);
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Christenings' } });
    fireEvent.click(screen.getByTestId('album-dialog-save'));
    await waitFor(() => expect(api.createAlbum).toHaveBeenCalledWith({ title: 'Christenings', kind: 'family-history' }));
  });

  it('the tree opens to the selected album; the album shows its photos with badges', async () => {
    renderAt('/albums/AL-WED');
    expect(await screen.findByTestId('album-node-AL-WED')).toBeInTheDocument();
    const tile = await screen.findByTestId('photo-tile-PH-1');
    expect(within(tile).getByRole('link')).toHaveAttribute('href', '/albums/AL-WED/photos/PH-1');
    expect(within(tile).getAllByLabelText('Back scanned, not transcribed').length).toBeGreaterThan(0);
    expect(within(tile).getAllByLabelText('2 people tagged').length).toBeGreaterThan(0);
    expect(screen.getByText('Otto and Anna.')).toBeInTheDocument();
  });

  it('uploads dropped files a few at a time, and removes selected photos from the album', async () => {
    renderAt('/albums/AL-WED');
    await screen.findByTestId('photo-grid');
    const files = [1, 2, 3, 4].map((i) => new File([new Uint8Array([i])], `scan-${i}.jpg`, { type: 'image/jpeg' }));
    fireEvent.change(screen.getByTestId('album-upload-input'), { target: { files } });
    await waitFor(() => expect(api.uploadPhoto).toHaveBeenCalledTimes(4));
    expect(mock(api.uploadPhoto).mock.calls[0]).toEqual([files[0], 'AL-WED']);
    expect(await screen.findByTestId('upload-progress')).toHaveTextContent('4 photos added');

    fireEvent.click(screen.getByLabelText('Select Untitled photo'));
    fireEvent.click(screen.getByTestId('photos-remove'));
    await waitFor(() => expect(api.updateAlbumItems).toHaveBeenCalledWith({ album_id: 'AL-WED', remove: ['PH-2'] }));
  });
});

describe('PhotoViewerPage', () => {
  it('flips to the back with the button and the F key', async () => {
    renderAt('/albums/AL-WED/photos/PH-1');
    const flip = await screen.findByTestId('photo-flip');
    expect(flip).toHaveAttribute('data-side', 'front');
    fireEvent.click(screen.getByTestId('photo-flip-button'));
    expect(flip).toHaveAttribute('data-side', 'back');
    fireEvent.keyDown(document.body, { key: 'f' });
    expect(flip).toHaveAttribute('data-side', 'front');
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
  });

  it('tag mode: drag a box around a face and say who it is', async () => {
    renderAt('/albums/AL-WED/photos/PH-1');
    fireEvent.click(await screen.findByTestId('photo-tag-toggle'));
    const frontEl = screen.getByTestId('photo-front');
    act(() => {
      fireEvent.pointerDown(frontEl, { button: 0, clientX: 50, clientY: 20, pointerId: 1 });
      fireEvent.pointerMove(frontEl, { clientX: 70, clientY: 45, pointerId: 1 });
      fireEvent.pointerUp(frontEl, { clientX: 70, clientY: 45, pointerId: 1 });
    });
    const pop = await screen.findByTestId('who-popover');
    fireEvent.click(within(pop).getByRole('button', { name: /pick person/ }));
    fireEvent.click(within(pop).getByTestId('who-save'));
    await waitFor(() =>
      expect(api.updatePhoto).toHaveBeenCalledWith({ photo_id: 'PH-1', people_add: [{ region: { x: 0.5, y: 0.2, w: 0.2, h: 0.25 }, person_id: 'P-ANNA' }] }),
    );
  });

  it('details: link an event, transcribe the back, accept an agent suggestion', async () => {
    renderAt('/albums/AL-WED/photos/PH-1');
    const events = await screen.findByTestId('photo-events');
    fireEvent.mouseDown(within(events).getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: /Marriage with Anna Kelly/ }));
    await waitFor(() => expect(api.updatePhoto).toHaveBeenCalledWith({ photo_id: 'PH-1', events: ['P-OTTO#CO-MAR'] }));

    fireEvent.change(screen.getByTestId('photo-back-text'), { target: { value: 'Hochzeit, Danzig' } });
    fireEvent.click(screen.getByTestId('photo-back-save'));
    await waitFor(() => expect(api.updatePhoto).toHaveBeenCalledWith({ photo_id: 'PH-1', back_text: { text: 'Hochzeit, Danzig' } }));

    const proposals = await screen.findByTestId('photo-proposals');
    expect(proposals).toHaveTextContent('Back: “Hochzeit Otto u. Anna” (Wedding)');
    fireEvent.click(within(proposals).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(entities.approveStagedWrite).toHaveBeenCalledWith({ staged_request_id: 'R-1', human_reasoning: 'Accepted on the photo page' }));
  });
});

describe('deleting photos and albums', () => {
  it('deletes the selected photos after asking', async () => {
    renderAt('/albums/AL-WED');
    const grid = await screen.findByTestId('photo-grid');
    fireEvent.click(within(grid).getAllByRole('checkbox')[0]!);
    fireEvent.click(screen.getByTestId('photos-delete'));
    expect(screen.getByText('Delete this photo?')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirm-delete'));
    await waitFor(() => expect(api.deletePhoto).toHaveBeenCalledWith('PH-1'));
  });

  it('deletes an album, keeping its photos unless asked to delete them', async () => {
    renderAt('/albums/AL-WED');
    fireEvent.click(await screen.findByTestId('album-delete'));
    expect(screen.getByText(/Its photos move to “Grandma Walsh’s albums”|Its photos move to/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirm-delete'));
    await waitFor(() => expect(api.deleteAlbum).toHaveBeenCalledWith('AL-WED', 'keep'));
  });

  it('with the box ticked, the photos in no other album go too', async () => {
    renderAt('/albums/AL-WED');
    fireEvent.click(await screen.findByTestId('album-delete'));
    fireEvent.click(screen.getByLabelText('Also delete the photos that are in no other album'));
    fireEvent.click(screen.getByTestId('confirm-delete'));
    await waitFor(() => expect(api.deleteAlbum).toHaveBeenCalledWith('AL-WED', 'delete'));
  });
});
