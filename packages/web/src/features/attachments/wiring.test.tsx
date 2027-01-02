import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { MemoryRouter, Routes, Route } from 'react-router';
import { rootlineTheme } from '../../theme/rootlineTheme';

/**
 * Story 14.1 Task 7.8 + 7.9 — per-view wiring smokes.
 *
 * Asserts:
 *   - SourceView with `attachments: [{attachment_id, role}]` (kind=doc) renders
 *     `data-testid="pdf-viewer"` inline below SourceMetadata.
 *   - SourceUploadModal picking a PDF renders an inline `data-testid="pdf-viewer"`
 *     preview client-side (no server round-trip).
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

// Import AFTER the react-pdf mock.
import { SourceView } from '../source/SourceView';
import { SourceUploadModal } from '../person/modals/SourceUploadModal';

const SOURCE_ID = 'S-01HXSOURCE000000000000000A';
const AT_ID = 'AT-01HXATTACH0000000000000ABC';
const FOCAL_PERSON_ID = 'P-FOCAL000000000000000000A';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HX141WIRE00000000000000000',
    },
  });
}

function renderWith(children: ReactNode, initialPath?: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <ThemeProvider theme={rootlineTheme}>
        <MemoryRouter initialEntries={initialPath ? [initialPath] : ['/']}>{c}</MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

describe('Story 14.1 wiring smokes', () => {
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

  it('AC #10: SourceView renders <PDFViewer> for a Source with attachments[].kind=doc', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/api/get_entity?id=' + encodeURIComponent(SOURCE_ID))) {
        return Promise.resolve(
          jsonResponse({
            frontmatter: {
              id: SOURCE_ID,
              type: 'source',
              schema_version: 1,
              title: 'Marriage cert',
              visibility: 'private',
              created: '2026-05-01T00:00:00.000Z',
              updated: '2026-05-01T00:00:00.000Z',
              created_by_kind: 'human',
              created_by_agent: null,
              attachments: [{ attachment_id: AT_ID, role: 'primary_scan' }],
            },
            body: '',
          }),
        );
      }
      if (url.includes('/api/get_entity?id=' + encodeURIComponent(AT_ID))) {
        return Promise.resolve(
          jsonResponse({
            frontmatter: {
              id: AT_ID,
              type: 'attachment',
              schema_version: 1,
              visibility: 'private',
              created: '2026-05-01T00:00:00.000Z',
              updated: '2026-05-01T00:00:00.000Z',
              created_by_kind: 'human',
              created_by_agent: null,
              kind: 'doc',
              mime: 'application/pdf',
              local_path: 'attachments/doc/marriage.pdf',
              sha256: 'a'.repeat(64),
              size_bytes: 4096,
              original_filename: 'marriage.pdf',
            },
            body: '',
          }),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWith(
      <Routes>
        <Route path="/sources/:id" element={<SourceView />} />
      </Routes>,
      `/sources/${SOURCE_ID}`,
    );

    // PDFViewer renders inside an AttachmentSlot (kind=doc dispatch).
    expect(await screen.findByTestId('pdf-viewer', undefined, { timeout: 10_000 })).toBeInTheDocument(); // lazy viewer (Story 35.14)
    // With no scan image, the PDF takes the main viewer (not "no image attached")
    // and is not repeated in the side column.
    expect(screen.getByTestId('source-main-document')).toContainElement(screen.getByTestId('pdf-viewer'));
    expect(screen.getAllByTestId('pdf-viewer')).toHaveLength(1);
    expect(screen.queryByText('(no image attached)')).toBeNull();
  });

  it('a stored PDF wins over an external link (a .pdf on a wiki is not an image): main viewer + "Also on" link', async () => {
    fetchSpy.mockImplementation((url: string) => {
      if (url.includes('/api/get_entity?id=' + encodeURIComponent(SOURCE_ID))) {
        return Promise.resolve(
          jsonResponse({
            frontmatter: {
              id: SOURCE_ID,
              type: 'source',
              schema_version: 1,
              title: 'Marriage cert',
              visibility: 'private',
              created: '2026-05-01T00:00:00.000Z',
              updated: '2026-05-01T00:00:00.000Z',
              created_by_kind: 'human',
              created_by_agent: null,
              attachments: [{ attachment_id: AT_ID, role: 'primary_scan' }],
              external_image_url: 'https://wiki.example.org/images/letter-scan.pdf',
            },
            body: '',
          }),
        );
      }
      if (url.includes('/api/get_entity?id=' + encodeURIComponent(AT_ID))) {
        return Promise.resolve(
          jsonResponse({
            frontmatter: {
              id: AT_ID,
              type: 'attachment',
              schema_version: 1,
              visibility: 'private',
              created: '2026-05-01T00:00:00.000Z',
              updated: '2026-05-01T00:00:00.000Z',
              created_by_kind: 'human',
              created_by_agent: null,
              kind: 'doc',
              mime: 'application/pdf',
              local_path: 'attachments/doc/marriage.pdf',
              sha256: 'a'.repeat(64),
              size_bytes: 4096,
              original_filename: 'marriage.pdf',
            },
            body: '',
          }),
        );
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderWith(
      <Routes>
        <Route path="/sources/:id" element={<SourceView />} />
      </Routes>,
      `/sources/${SOURCE_ID}`,
    );

    // PDFViewer renders inside an AttachmentSlot (kind=doc dispatch).
    expect(await screen.findByTestId('pdf-viewer', undefined, { timeout: 10_000 })).toBeInTheDocument(); // lazy viewer (Story 35.14)
    // With no scan image, the PDF takes the main viewer (not "no image attached")
    // and is not repeated in the side column.
    expect(screen.getByTestId('source-main-document')).toContainElement(screen.getByTestId('pdf-viewer'));
    expect(screen.getAllByTestId('pdf-viewer')).toHaveLength(1);
    expect(screen.queryByText('(no image attached)')).toBeNull();
    // Not the "the image is on …" panel; the link stays, small, under the PDF.
    expect(screen.queryByTestId('source-external-image')).toBeNull();
    const link = screen.getByTestId('source-external-link');
    expect(link).toHaveTextContent('Also on wiki.example.org');
    expect(link.getAttribute('href')).toBe('https://wiki.example.org/images/letter-scan.pdf');
  });

  it('AC #9: SourceUploadModal renders <PDFViewer> client-side when user picks a PDF', async () => {
    fetchSpy.mockImplementation(() => Promise.resolve(jsonResponse({})));

    renderWith(
      <SourceUploadModal open onClose={() => {}} focalPersonId={FOCAL_PERSON_ID} />,
    );

    // Pick a PDF file (the dropzone's hidden <input type="file">).
    const input = screen.getByTestId('source-upload-file-input') as HTMLInputElement;
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // "%PDF"
    const pdfFile = new File([pdfBytes], 'death-cert.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [pdfFile] } });

    // The picked-file row + the PDFViewer preview appear immediately
    // (client-side via URL.createObjectURL — no upload triggered).
    await waitFor(() => {
      expect(screen.getByTestId('source-upload-file-preview')).toBeInTheDocument();
      expect(screen.getByTestId('pdf-viewer')).toBeInTheDocument();
    }, { timeout: 10_000 }); // lazy viewer (Story 35.14)
  });
});
