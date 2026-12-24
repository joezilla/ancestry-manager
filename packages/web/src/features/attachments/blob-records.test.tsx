import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';

vi.mock('react-pdf', () => {
  const Document = ({ children, file }: { children?: ReactNode; file?: unknown }) => (
    <div data-testid="pdf-document" data-file={String(file)}>
      {children}
    </div>
  );
  const Page = ({ pageNumber }: { pageNumber: number }) => <div data-testid={`pdf-page-${pageNumber}`} />;
  return { Document, Page, pdfjs: { GlobalWorkerOptions: { workerSrc: '' } } };
});
vi.mock('react-pdf/dist/Page/TextLayer.css', () => ({}));
vi.mock('react-pdf/dist/Page/AnnotationLayer.css', () => ({}));

import { MediaViewerDialog } from './MediaViewerDialog';
import { AttachmentSlot } from './AttachmentSlot';
import { AttachmentPDFViewer } from './AttachmentPDFViewer';

/** Story 26.4b review — blob records (no local_path) in the viewer, the slot and the PDF viewer; image fallbacks. */

const AT = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0B';
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': '01J0000000000000000000000Q' } });
const blobRecord = (kind: string, mime: string) => ({
  frontmatter: { id: AT, type: 'attachment', schema_version: 2, storage: 'blob', kind, mime, sha256: 'c'.repeat(64), size_bytes: 10, original_filename: `f.${kind}` },
  body: '',
});
function serve(record: unknown) {
  globalThis.fetch = vi.fn(() => Promise.resolve(json(record))) as unknown as typeof fetch;
}
const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

describe('blob records in viewers (Story 26.4b)', () => {
  it('MediaViewerDialog shows a blob image by id, and falls back to the file row when it cannot load', async () => {
    serve(blobRecord('img', 'image/png'));
    wrap(<MediaViewerDialog ids={[AT]} current={AT} onNavigate={vi.fn()} onClose={vi.fn()} />);
    const img = await screen.findByTestId('media-viewer-image');
    expect(img).toHaveAttribute('src', `/api/serve_attachment/${AT}`);
    fireEvent.error(img);
    await waitFor(() => expect(screen.queryByTestId('media-viewer-image')).toBeNull());
    expect(await screen.findByTestId('attachment-slot')).toBeInTheDocument();
  });

  it('AttachmentSlot thumbnail falls back to an icon when the image cannot load (store offline, not cached)', async () => {
    serve(blobRecord('img', 'image/png'));
    wrap(<AttachmentSlot attachment_id={AT} caption="Blob scan" />);
    const img = await screen.findByAltText('Blob scan');
    expect(img).toHaveAttribute('src', `/api/attachment_thumbnail/${AT}`);
    fireEvent.error(img); // thumbnail failed → full image
    expect(screen.getByAltText('Blob scan')).toHaveAttribute('src', `/api/serve_attachment/${AT}`);
    fireEvent.error(screen.getByAltText('Blob scan')); // full image failed too → icon
    await waitFor(() => expect(screen.queryByAltText('Blob scan')).toBeNull());
    expect(screen.getByRole('link', { name: 'Open Blob scan' })).toBeInTheDocument();
  });

  it('AttachmentPDFViewer loads a blob PDF by id (no endless skeleton)', async () => {
    serve(blobRecord('doc', 'application/pdf'));
    wrap(<AttachmentPDFViewer attachment_id={AT} />);
    const doc = await screen.findByTestId('pdf-document');
    expect(doc).toHaveAttribute('data-file', `/api/serve_attachment/${AT}`);
  });
});
