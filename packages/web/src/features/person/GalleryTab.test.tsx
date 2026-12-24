import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { GalleryTab } from './GalleryTab';
import type { PersonFrontmatter } from './types';
import type * as EntitiesModule from '../../api/entities';
import type { PersonGallery } from '../../api/entities';

vi.mock('../../api/entities', async (orig) => {
  const actual = await orig<typeof EntitiesModule>();
  return {
    ...actual,
    getPersonGallery: vi.fn(),
    getAttachmentEntity: vi.fn(() => new Promise(() => {})),
    updatePersonAttachments: vi.fn(() => Promise.resolve({ data: { request_id: 'R-CAPTION', status: 'staged' }, request_id: 'x' })),
    updateConclusion: vi.fn(() => Promise.resolve({ data: { request_id: 'R-LINK', status: 'staged' }, request_id: 'x' })),
    attachPortraitToPerson: vi.fn(() => Promise.resolve({ data: { request_id: 'R-PORTRAIT', status: 'staged' }, request_id: 'x' })),
    bulkApproveStagedWrites: vi.fn(() =>
      Promise.resolve({ data: { per_item: [{ staged_request_id: 'R-CAPTION', status: 'approved' }] }, request_id: 'x' }),
    ),
    uploadAttachment: vi.fn(() =>
      Promise.resolve({
        data: { attachment_id: 'AT-NEW', kind: 'img', mime: 'image/png', local_path: 'attachments/img/new.png', sha256: 'a'.repeat(64), size_bytes: 9, original_filename: 'new.png' },
        request_id: 'x',
      }),
    ),
    createAttachment: vi.fn(() => Promise.resolve({ data: { request_id: 'R-CREATE', status: 'staged' }, request_id: 'x' })),
    attachToEntity: vi.fn(() => Promise.resolve({ data: { request_id: 'R-ATTACH', status: 'staged' }, request_id: 'x' })),
  };
});

import * as api from '../../api/entities';

const P = 'P-01KX0000000000000000000002';
const person = {
  id: P,
  type: 'person',
  display_name: 'Haußmann, Bernhard Theodor',
  conclusions: [
    { id: 'CO-1857', fact: 'customevent', value: { date: '16 Mar 1857', title: 'Founding board' }, surety: 'low' },
    { id: 'CO-1868', fact: 'customevent', value: { date: '20 Jul 1868' }, surety: 'low', attachment_ids: ['AT-STAATS'] },
  ],
} as unknown as PersonFrontmatter;

const gallery: PersonGallery = {
  items: [
    { attachment_id: 'AT-STATUTE', kind: 'img', local_path: 'attachments/img/statute.jpg', original_filename: 'statute.jpg', caption: 'Screenshot 12.56', role: 'other', on_person: true, is_portrait: false, facts: [] },
    { attachment_id: 'AT-STAATS', kind: 'img', local_path: 'attachments/img/staats.jpg', role: 'other', on_person: true, is_portrait: false, facts: [{ conclusion_id: 'CO-1868', fact: 'customevent', date: '20 Jul 1868' }] },
    { attachment_id: 'AT-PDF', kind: 'doc', page_count: 4, original_filename: 'meldeakte.pdf', on_person: true, is_portrait: false, facts: [] },
  ],
  from_sources: [
    { source_id: 'S-01KX0000000000000000000004', title: 'Danzig register', items: [{ attachment_id: 'AT-SCAN', kind: 'img', local_path: 'attachments/img/scan.jpg', on_person: false, is_portrait: false, facts: [] }] },
  ],
};

function renderTab(data: PersonGallery = gallery) {
  (api.getPersonGallery as ReturnType<typeof vi.fn>).mockResolvedValue({ data, request_id: 'x' });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <GalleryTab person={person} isLoading={false} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('GalleryTab', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows own items with "On N facts", and the source scans grouped by source', async () => {
    renderTab();
    expect(await screen.findByTestId('gallery-item-AT-STATUTE')).toBeInTheDocument();
    expect(screen.getByText('3 items')).toBeInTheDocument();
    expect(within(screen.getByTestId('gallery-item-AT-STAATS')).getByTestId('gallery-on-facts')).toHaveTextContent('On 1 fact');
    expect(screen.getByRole('heading', { name: 'From sources' })).toBeInTheDocument();
    expect(screen.getByText('Danzig register')).toBeInTheDocument();
  });

  it('filters: documents only, then not on a fact', async () => {
    renderTab();
    await screen.findByTestId('gallery-item-AT-STATUTE');
    fireEvent.click(screen.getByRole('button', { name: 'Documents' }));
    expect(screen.queryByTestId('gallery-item-AT-STATUTE')).toBeNull();
    expect(screen.getByTestId('gallery-item-AT-PDF')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Not on a fact' }));
    expect(screen.queryByTestId('gallery-item-AT-STAATS')).toBeNull();
    expect(screen.getByTestId('gallery-item-AT-STATUTE')).toBeInTheDocument();
  });

  it('a PDF tile shows the server thumbnail of page 1, and the icon if it fails to load', async () => {
    renderTab();
    const tile = await screen.findByTestId('gallery-item-AT-PDF');
    const thumb = within(tile).getByTestId('gallery-pdf-thumb');
    expect(thumb).toHaveAttribute('src', '/api/attachment_thumbnail/AT-PDF');
    expect(tile).toHaveTextContent('· 4 p.');
    // Images keep their own thumbnail.
    expect(within(screen.getByTestId('gallery-item-AT-STATUTE')).queryByTestId('gallery-pdf-thumb')).toBeNull();

    fireEvent.error(thumb);
    expect(within(tile).queryByTestId('gallery-pdf-thumb')).toBeNull();
    expect(tile).toHaveTextContent('· 4 p.');
  });

  it('the viewer stages a caption, a fact link and a profile photo; Approve approves them', async () => {
    renderTab();
    fireEvent.click(await screen.findByTestId('gallery-item-AT-STATUTE'));
    const panel = await screen.findByTestId('gallery-item-panel');

    fireEvent.change(within(panel).getByLabelText('Caption'), { target: { value: 'Gesetz-Sammlung 1857, p. 249' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Save caption' }));
    await waitFor(() =>
      expect(api.updatePersonAttachments).toHaveBeenCalledWith(
        { person_id: P, edits: [{ attachment_id: 'AT-STATUTE', caption: 'Gesetz-Sammlung 1857, p. 249' }] },
        expect.any(String),
      ),
    );

    fireEvent.mouseDown(within(panel).getByLabelText('Link to a fact'));
    fireEvent.click(await screen.findByRole('option', { name: /Founding board/ }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Link' }));
    await waitFor(() =>
      expect(api.updateConclusion).toHaveBeenCalledWith(
        { entity_id: P, conclusion_id: 'CO-1857', attachment_ids: ['AT-STATUTE'] },
        expect.any(String),
      ),
    );

    fireEvent.click(within(panel).getByRole('button', { name: 'Use as profile photo' }));
    await waitFor(() => expect(api.attachPortraitToPerson).toHaveBeenCalledWith({ person_id: P, attachment_id: 'statute.jpg' }, expect.any(String)));

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByTestId('gallery-pending')).toHaveTextContent('3 changes waiting for approval');
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(api.bulkApproveStagedWrites).toHaveBeenCalledWith({
        staged_request_ids: ['R-CAPTION', 'R-LINK', 'R-PORTRAIT'],
        human_reasoning: 'Approved from the gallery',
      }),
    );
  });

  it('Story 26.4b: image tiles load by id; a blob image (no local_path) shows its picture', async () => {
    renderTab({
      items: [...gallery.items, { attachment_id: 'AT-BLOB', kind: 'img', storage: 'blob', original_filename: 'blob.png', on_person: true, is_portrait: false, facts: [] }],
      from_sources: [],
    });
    const blob = await screen.findByTestId('gallery-item-AT-BLOB');
    expect(blob.querySelector('img')).toHaveAttribute('src', '/api/attachment_thumbnail/AT-BLOB');
    expect(screen.getByTestId('gallery-item-AT-STATUTE').querySelector('img')).toHaveAttribute('src', '/api/attachment_thumbnail/AT-STATUTE');
    // Story 26.5: a thumbnail that fails falls back to the full image.
    fireEvent.error(blob.querySelector('img')!);
    expect(blob.querySelector('img')).toHaveAttribute('src', '/api/serve_attachment/AT-BLOB');
  });

  it('Story 26.4b: "Use as profile photo" on a blob image sets role portrait (the server demotes the old one)', async () => {
    renderTab({
      items: [
        { attachment_id: 'AT-OLD', kind: 'img', storage: 'blob', role: 'portrait', on_person: true, is_portrait: true, facts: [] },
        { attachment_id: 'AT-BLOB', kind: 'img', storage: 'blob', original_filename: 'blob.png', on_person: true, is_portrait: false, facts: [] },
      ],
      from_sources: [],
    });
    fireEvent.click(await screen.findByTestId('gallery-item-AT-BLOB'));
    const panel = await screen.findByTestId('gallery-item-panel');
    fireEvent.click(within(panel).getByRole('button', { name: 'Use as profile photo' }));
    await waitFor(() =>
      expect(api.updatePersonAttachments).toHaveBeenCalledWith(
        { person_id: P, edits: [{ attachment_id: 'AT-BLOB', role: 'portrait' }] },
        expect.any(String),
      ),
    );
    expect(api.attachPortraitToPerson).not.toHaveBeenCalled();
  });

  it('Story 26.4b review: with a legacy filename portrait, a blob image can still become the profile photo (the server replaces the old one)', async () => {
    renderTab({
      items: [{ attachment_id: 'AT-BLOB', kind: 'img', storage: 'blob', on_person: true, is_portrait: false, facts: [] }],
      from_sources: [],
      legacy_portrait: { local_path: 'attachments/img/old.jpg' },
    } as PersonGallery);
    fireEvent.click(await screen.findByTestId('gallery-item-AT-BLOB'));
    const panel = await screen.findByTestId('gallery-item-panel');
    const button = within(panel).getByRole('button', { name: 'Use as profile photo' });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => expect(api.updatePersonAttachments).toHaveBeenCalledWith({ person_id: P, edits: [{ attachment_id: 'AT-BLOB', role: 'portrait' }] }, expect.any(String)));
  });

  it('Story 26.4b: a blob upload "as profile photo" stages storage blob + role portrait, never the filename portrait (no crash)', async () => {
    (api.uploadAttachment as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { attachment_id: 'AT-NEW', kind: 'img', mime: 'image/png', storage: 'blob', sha256: 'a'.repeat(64), size_bytes: 9, original_filename: 'new.png' },
      request_id: 'x',
    });
    renderTab();
    fireEvent.click(await screen.findByTestId('gallery-upload'));
    fireEvent.change(screen.getByTestId('gallery-upload-input'), { target: { files: [new File([new Uint8Array([137, 80, 78, 71])], 'new.png', { type: 'image/png' })] } });
    fireEvent.click(screen.getByLabelText('Use as profile photo'));
    fireEvent.click(screen.getByTestId('gallery-upload-save'));
    await waitFor(() => expect(api.attachToEntity).toHaveBeenCalled());
    const created = (api.createAttachment as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Record<string, unknown>;
    expect(created.storage).toBe('blob');
    expect(created).not.toHaveProperty('local_path');
    expect((api.attachToEntity as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ role: 'portrait' });
    expect(api.attachPortraitToPerson).not.toHaveBeenCalled();
    expect(screen.queryByText(/Upload failed/)).toBeNull();
  });

  it('upload runs upload → create_attachment → attach_to_entity in one batch', async () => {
    renderTab();
    fireEvent.click(await screen.findByTestId('gallery-upload'));
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'new.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('gallery-upload-input'), { target: { files: [file] } });
    fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'Signature' } });
    fireEvent.click(screen.getByTestId('gallery-upload-save'));
    await waitFor(() => expect(api.attachToEntity).toHaveBeenCalled());
    const batch = (api.uploadAttachment as ReturnType<typeof vi.fn>).mock.calls[0]![2] as string;
    expect(batch).toMatch(/^gallery-/);
    expect((api.createAttachment as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ attachment_id: 'AT-NEW', _batch_id: batch });
    // Story 26.4b review: without a store the request is unchanged (same keys, same order, no storage).
    expect(Object.keys((api.createAttachment as ReturnType<typeof vi.fn>).mock.calls[0]![0] as object)).toEqual([
      'attachment_id',
      'kind',
      'mime',
      'local_path',
      'sha256',
      'size_bytes',
      'original_filename',
      '_batch_id',
    ]);
    expect((api.attachToEntity as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toEqual({
      target_entity: P,
      attachment_id: 'AT-NEW',
      role: 'other',
      caption: 'Signature',
      _batch_id: batch,
    });
    expect(await screen.findByTestId('gallery-pending')).toHaveTextContent('2 changes waiting for approval');
  });
});
