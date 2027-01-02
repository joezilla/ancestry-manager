import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Story 14.1 review patch P6 — `<AttachmentPDFViewer>` entity-fetch-error path.
 *
 * AC #11 enumerated test #6 ("`useAttachmentDetail` error →
 * `<ProblemDetailsDisplay>`") was the gap the Acceptance Auditor flagged.
 * The error path exists at AttachmentPDFViewer.tsx via `detail.isError` but
 * no test exercised it. This file closes that gap.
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

import { AttachmentPDFViewer } from './AttachmentPDFViewer';

const AT_ID = 'AT-01HXATTACH0000000000000ABC';

function problemResponse(): Response {
  return new Response(
    JSON.stringify({
      type: 'https://example.com/probs/not-found',
      title: 'Not Found',
      status: 404,
      detail: `No entity found for id ${AT_ID}`,
      instance: 'request:01HX141ERROR00000000000000000',
    }),
    {
      status: 404,
      headers: {
        'content-type': 'application/problem+json',
        'x-request-id': '01HX141ERROR00000000000000000',
      },
    },
  );
}

function renderWith(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{c}</QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

describe('AttachmentPDFViewer — entity-fetch error path (Story 14.1 review P6)', () => {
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

  it('renders <ProblemDetailsDisplay> when /api/get_entity 404s for the attachment id', async () => {
    fetchSpy.mockImplementation((_url: string) => Promise.resolve(problemResponse()));

    renderWith(<AttachmentPDFViewer attachment_id={AT_ID} />);

    // ProblemDetailsDisplay surfaces the 404 detail text.
    await waitFor(() => {
      expect(screen.getByText(/Not Found/)).toBeInTheDocument();
    });
    expect(screen.getByText(new RegExp(`No entity found for id ${AT_ID}`))).toBeInTheDocument();

    // PDFViewer's Document NEVER mounts when the entity fetch fails — there
    // is no bytes URL to render.
    expect(screen.queryByTestId('pdf-document')).toBeNull();
    // Nor the lazy viewer (Story 35.14): not even its loading placeholder.
    expect(screen.queryByTestId('pdf-viewer-loading')).toBeNull();
  });
});
