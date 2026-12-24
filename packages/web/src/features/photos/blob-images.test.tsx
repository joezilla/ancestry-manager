import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { imageRefUrl, type PhotoDetail } from '../../api/photos';
import { attachmentFileUrl } from '../../api/entities';
import { PhotoStage } from './PhotoStage';
import { FactMedia } from '../person/FactMedia';

/** Story 26.4b — album/photo images and fact media by id (blob records have no local_path). */

const AT_FRONT = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0F';
const AT_BACK = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0B';

describe('image URLs by id (Story 26.4b)', () => {
  it('imageRefUrl: by id for git and blob records; null without an image or when the record could not be read', () => {
    expect(imageRefUrl({ attachment_id: AT_FRONT, storage: 'blob' })).toBe(`/api/serve_attachment/${AT_FRONT}`);
    expect(imageRefUrl({ attachment_id: AT_FRONT, storage: 'git', local_path: 'attachments/img/a.jpg' })).toBe(`/api/serve_attachment/${AT_FRONT}`);
    expect(imageRefUrl({ attachment_id: AT_FRONT })).toBeNull(); // unreadable record: the server sends the id alone
    expect(imageRefUrl(null)).toBeNull();
  });

  it('attachmentFileUrl: id first, legacy path otherwise', () => {
    expect(attachmentFileUrl({ attachment_id: AT_FRONT, legacy_path: 'attachments/img/a.jpg' })).toBe(`/api/serve_attachment/${AT_FRONT}`);
    expect(attachmentFileUrl({ legacy_path: 'attachments/img/a b+c.jpg' })).toBe('/api/attachment?path=attachments%2Fimg%2Fa%20b%2Bc.jpg');
    expect(attachmentFileUrl({})).toBeNull();
  });

  const photo = (over: Partial<PhotoDetail['photo']>): PhotoDetail['photo'] => ({
    id: 'PH-1',
    title: null,
    display_name: 'Photo',
    date: null,
    place_ref: null,
    place_name: null,
    place_text: null,
    front: { attachment_id: AT_FRONT, storage: 'blob' },
    back: null,
    back_text: null,
    people: [],
    events: [],
    notes: '',
    original_artifact_id: null,
    tags: [],
    updated: null,
    ...over,
  });
  const stage = (p: PhotoDetail['photo'], sideBySide = false) =>
    render(
      <PhotoStage photo={p} side="front" sideBySide={sideBySide} tagging={false} highlight={null} onHighlight={vi.fn()} onTag={vi.fn()} onEditFace={vi.fn()} />,
    );

  it('PhotoStage shows blob front and back by id, and side by side works with a blob back', () => {
    const { unmount } = stage(photo({ back: { attachment_id: AT_BACK, storage: 'blob' } }));
    expect(screen.getByAltText('Back of Photo')).toHaveAttribute('src', `/api/serve_attachment/${AT_BACK}`);
    expect(screen.queryByText(/No back scanned yet/)).toBeNull();
    unmount();
    stage(photo({ back: { attachment_id: AT_BACK, storage: 'blob' } }), true);
    expect(screen.getByTestId('photo-side-by-side')).toBeInTheDocument();
  });

  it('PhotoStage says "No back scanned yet" only when there is no back', () => {
    stage(photo({}));
    expect(screen.getByText(/No back scanned yet/)).toBeInTheDocument();
  });

  it('FactMedia shows a blob image thumbnail by id', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ frontmatter: { id: AT_FRONT, type: 'attachment', kind: 'img', storage: 'blob', original_filename: 'b.png' }, body: '' }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'x-request-id': '01J0000000000000000000000Q' },
        }),
      ),
    ) as unknown as typeof fetch;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <FactMedia ids={[AT_FRONT]} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const thumb = await screen.findByTestId(`fact-media-${AT_FRONT}`);
    await vi.waitFor(() => expect(thumb.querySelector('img')).toHaveAttribute('src', `/api/attachment_thumbnail/${AT_FRONT}`));
  });
});
