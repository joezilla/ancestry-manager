import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Story 14.1 Task 6 — `<AttachmentSlot>` kind-dispatch tests.
 *
 * `react-pdf` is mocked so the `doc` branch can render without driving real
 * pdfjs-dist (jsdom can't). Tests verify dispatch to PDFViewer for doc, and
 * to the icon-fallback row for everything else.
 */

vi.mock('react-pdf', () => {
  const Document = ({ children }: { children?: ReactNode }) => (
    <div data-testid="pdf-document">{children}</div>
  );
  const Page = ({ pageNumber }: { pageNumber: number }) => (
    <div data-testid={`pdf-page-${pageNumber}`} />
  );
  return { Document, Page, pdfjs: { GlobalWorkerOptions: { workerSrc: '' } } };
});
vi.mock('react-pdf/dist/Page/TextLayer.css', () => ({}));
vi.mock('react-pdf/dist/Page/AnnotationLayer.css', () => ({}));

import { AttachmentSlot } from './AttachmentSlot';
import type { AttachmentKind } from './types';

const AT_ID = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0S';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX141SLOT000000000000000000',
    },
  });
}

function attachmentFrontmatter(kind: AttachmentKind, mime: string, original_filename: string) {
  return {
    id: AT_ID,
    type: 'attachment',
    schema_version: 1,
    visibility: 'private',
    created: '2026-05-21T00:00:00.000Z',
    updated: '2026-05-21T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
    kind,
    mime,
    local_path: `attachments/${kind}/test.${kind === 'doc' ? 'pdf' : 'bin'}`,
    sha256: 'a'.repeat(64),
    size_bytes: 4096,
    original_filename,
  };
}

function renderWith(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{c}</QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

describe('AttachmentSlot (Story 14.1)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('dispatches to PDFViewer when kind === "doc"', async () => {
    fetchSpy.mockImplementation((_url: string) =>
      Promise.resolve(
        jsonResponse({
          frontmatter: attachmentFrontmatter('doc', 'application/pdf', 'death-cert.pdf'),
          body: '',
        }),
      ),
    );
    renderWith(<AttachmentSlot attachment_id={AT_ID} />);

    const slot = await screen.findByTestId('attachment-slot');
    await waitFor(() => expect(slot.getAttribute('data-kind')).toBe('doc'));
    expect(await screen.findByTestId('pdf-viewer')).toBeInTheDocument();
  });

  // Story 14.2 — audio now dispatches to <AudioPlayer> (was icon+filename
  // fallback in 14.1).
  it('Story 14.2: dispatches to <AudioPlayer> when kind === "audio"', async () => {
    fetchSpy.mockImplementation((_url: string) =>
      Promise.resolve(
        jsonResponse({
          frontmatter: attachmentFrontmatter('audio', 'audio/mpeg', 'interview.mp3'),
          body: '',
        }),
      ),
    );
    renderWith(<AttachmentSlot attachment_id={AT_ID} />);

    const slot = await screen.findByTestId('attachment-slot');
    await waitFor(() => expect(slot.getAttribute('data-kind')).toBe('audio'));
    expect(await screen.findByTestId('audio-player')).toBeInTheDocument();
    expect(screen.queryByTestId('pdf-viewer')).toBeNull();
    expect(screen.queryByTestId('pdf-viewer-loading')).toBeNull(); // nor the lazy viewer's placeholder (Story 35.14)
  });

  it('Story 14.2: dispatches to <VideoPlayer> when kind === "video"', async () => {
    fetchSpy.mockImplementation((_url: string) =>
      Promise.resolve(
        jsonResponse({
          frontmatter: attachmentFrontmatter('video', 'video/mp4', 'family.mp4'),
          body: '',
        }),
      ),
    );
    renderWith(<AttachmentSlot attachment_id={AT_ID} />);
    const slot = await screen.findByTestId('attachment-slot');
    await waitFor(() => expect(slot.getAttribute('data-kind')).toBe('video'));
    expect(await screen.findByTestId('video-player')).toBeInTheDocument();
  });

  it('Story 14.2: dispatches to <TranscriptViewer> when kind === "text"', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        return Promise.resolve(
          jsonResponse({
            frontmatter: attachmentFrontmatter('text', 'text/plain; charset=utf-8', 'notes.txt'),
            body: '',
          }),
        );
      }
      if (url.startsWith('/api/serve_attachment')) {
        return Promise.resolve(new Response('a transcript', { status: 200 }));
      }
      return Promise.resolve(jsonResponse({}));
    });
    renderWith(<AttachmentSlot attachment_id={AT_ID} />);
    const slot = await screen.findByTestId('attachment-slot');
    await waitFor(() => expect(slot.getAttribute('data-kind')).toBe('text'));
    expect(await screen.findByTestId('transcript-viewer')).toBeInTheDocument();
  });

  it('falls through to icon+filename row for kind=gedcom', async () => {
    fetchSpy.mockImplementation((_url: string) =>
      Promise.resolve(
        jsonResponse({
          frontmatter: attachmentFrontmatter('gedcom', 'text/vnd.familysearch.gedcom', 'tree.ged'),
          body: '',
        }),
      ),
    );
    renderWith(<AttachmentSlot attachment_id={AT_ID} />);
    const slot = await screen.findByTestId('attachment-slot');
    await waitFor(() => expect(slot.getAttribute('data-kind')).toBe('gedcom'));
    expect(screen.getByText('tree.ged')).toBeInTheDocument();
    expect(screen.queryByTestId('pdf-viewer')).toBeNull();
    expect(screen.queryByTestId('pdf-viewer-loading')).toBeNull(); // nor the lazy viewer's placeholder (Story 35.14)
    expect(screen.queryByTestId('audio-player')).toBeNull();
    expect(screen.queryByTestId('video-player')).toBeNull();
    expect(screen.queryByTestId('transcript-viewer')).toBeNull();
  });

  it('shows Skeleton while the Attachment entity is loading', () => {
    // Never-resolving fetch keeps the hook in loading state.
    fetchSpy.mockImplementation(() => new Promise(() => {}));
    renderWith(<AttachmentSlot attachment_id={AT_ID} />);
    expect(screen.getByTestId('attachment-slot')).toBeInTheDocument();
    // No PDFViewer, no fallback row content yet.
    expect(screen.queryByTestId('pdf-viewer')).toBeNull();
    expect(screen.queryByTestId('pdf-viewer-loading')).toBeNull(); // nor the lazy viewer's placeholder (Story 35.14)
  });
});

describe('AttachmentSlot — image thumbnails (Story 20.5 follow-up)', () => {
  it('an image shows a thumbnail + caption and opens in the parent viewer', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(jsonResponse({ frontmatter: attachmentFrontmatter('img', 'image/jpeg', 'page-321.jpg'), body: '' })),
    ) as unknown as typeof fetch;
    const onShow = vi.fn();
    renderWith(<AttachmentSlot attachment_id={AT_ID} caption="Burial, 26 Sep 1736" onShowImage={onShow} />);
    const row = await screen.findByRole('button', { name: 'Show Burial, 26 Sep 1736 in the viewer' });
    expect(screen.getByAltText('Burial, 26 Sep 1736').getAttribute('src')).toBe(`/api/attachment_thumbnail/${AT_ID}`);
    fireEvent.click(row);
    expect(onShow).toHaveBeenCalledWith(AT_ID);
  });

  it('without a viewer, the thumbnail links to the full image', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(jsonResponse({ frontmatter: attachmentFrontmatter('img', 'image/jpeg', 'page-321.jpg'), body: '' })),
    ) as unknown as typeof fetch;
    renderWith(<AttachmentSlot attachment_id={AT_ID} />);
    const link = await screen.findByRole('link', { name: 'Open page-321.jpg' });
    expect(link.getAttribute('href')).toBe(`/api/serve_attachment/${AT_ID}`);
    expect(link.getAttribute('target')).toBe('_blank');
  });
});

describe('AttachmentSlot — blob records (Story 26.4b)', () => {
  it('a blob image (no local_path) still shows its thumbnail, by id', async () => {
    const fm = { ...attachmentFrontmatter('img', 'image/png', 'scan.png'), schema_version: 2, storage: 'blob' } as Record<string, unknown>;
    delete fm.local_path;
    globalThis.fetch = vi.fn(() => Promise.resolve(jsonResponse({ frontmatter: fm, body: '' }))) as unknown as typeof fetch;
    renderWith(<AttachmentSlot attachment_id={AT_ID} caption="Blob scan" />);
    const link = await screen.findByRole('link', { name: 'Open Blob scan' });
    expect(link.getAttribute('href')).toBe(`/api/serve_attachment/${AT_ID}`);
    expect(screen.getByAltText('Blob scan').getAttribute('src')).toBe(`/api/attachment_thumbnail/${AT_ID}`);
  });
});
