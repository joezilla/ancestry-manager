import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Story 14.1 — `<PDFViewer>` tests.
 *
 * `react-pdf` is mocked at the module level: jsdom cannot drive
 * `pdfjs-dist`'s canvas + worker renderer (no canvas API, no Worker support
 * sufficient for PDF parsing). The mock replaces `<Document>` and `<Page>`
 * with simple stubs that:
 *   - Fire `onLoadSuccess({numPages: 10})` on mount so the component flips
 *     out of its loading state.
 *   - Expose `onLoadError` via a `data-testid` button so individual tests
 *     can simulate a load failure.
 *   - Render `<div data-testid="pdf-page-${pageNumber}">` per page so
 *     navigation can be observed by which page-id is mounted.
 */

vi.mock('react-pdf', () => {
  const Document = ({
    file: _file,
    onLoadSuccess,
    onLoadError,
    children,
  }: {
    file: unknown;
    onLoadSuccess?: (info: { numPages: number }) => void;
    onLoadError?: (err: Error) => void;
    children?: ReactNode;
  }) => {
    // Fire onLoadSuccess on first render so the toolbar's "of {numPages}"
    // resolves and the page-nav buttons enable correctly.
    setTimeout(() => onLoadSuccess?.({ numPages: 10 }), 0);
    return (
      <div data-testid="pdf-document">
        {children}
        <button
          type="button"
          data-testid="pdf-trigger-load-error"
          onClick={() => onLoadError?.(new Error('encrypted'))}
        >
          fail
        </button>
      </div>
    );
  };
  const Page = ({
    pageNumber,
    width,
    scale,
  }: {
    pageNumber: number;
    width?: number;
    scale?: number;
  }) => (
    <div
      data-testid={`pdf-page-${pageNumber}`}
      data-width={width ?? ''}
      data-scale={scale ?? ''}
    />
  );
  return { Document, Page, pdfjs: { GlobalWorkerOptions: { workerSrc: '' } } };
});

// CSS imports in PDFViewer.tsx are no-ops in vitest (vitest doesn't process
// CSS by default for tests); stub them to avoid "Failed to parse" warnings
// in some setups.
vi.mock('react-pdf/dist/Page/TextLayer.css', () => ({}));
vi.mock('react-pdf/dist/Page/AnnotationLayer.css', () => ({}));

// Import AFTER the mock declarations.
import { PDFViewer } from './PDFViewer';

function renderWith(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{c}</QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

describe('PDFViewer (Story 14.1)', () => {
  let originalFetch: typeof globalThis.fetch;
  beforeEach(() => {
    // PDFViewer doesn't fetch on its own (it takes a `file` prop directly),
    // but capture-and-restore is the repo convention (Story 8.4 P7).
    originalFetch = globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('AC #3: renders the Document + first page from a URL string', async () => {
    renderWith(<PDFViewer file="/api/attachment?path=attachments/doc/test.pdf" />);
    expect(await screen.findByTestId('pdf-viewer')).toBeInTheDocument();
    expect(await screen.findByTestId('pdf-document')).toBeInTheDocument();
    expect(await screen.findByTestId('pdf-page-1')).toBeInTheDocument();
  });

  it('AC #4: page navigation — next/prev/jump-on-Enter', async () => {
    renderWith(<PDFViewer file="/api/attachment?path=test.pdf" />);
    // Wait for numPages to resolve (toolbar shows "of 10").
    await waitFor(() => expect(screen.getByText(/of 10/)).toBeInTheDocument());

    // Prev disabled on page 1.
    const prev = screen.getByTestId('pdf-viewer-prev');
    expect(prev).toBeDisabled();

    // Next → page 2.
    fireEvent.click(screen.getByTestId('pdf-viewer-next'));
    expect(await screen.findByTestId('pdf-page-2')).toBeInTheDocument();

    // Prev now enabled.
    expect(screen.getByTestId('pdf-viewer-prev')).not.toBeDisabled();

    // Review patch P2: jump-to-page navigates on ENTER (not on every
    // keystroke). Type into the input, then press Enter.
    const jump = screen.getByTestId('pdf-viewer-jump');
    fireEvent.change(jump, { target: { value: '7' } });
    // No navigation until Enter — still on page 2.
    expect(screen.getByTestId('pdf-page-2')).toBeInTheDocument();
    fireEvent.keyDown(jump, { key: 'Enter' });
    expect(await screen.findByTestId('pdf-page-7')).toBeInTheDocument();
  });

  it('AC #4 + Rule 7: jump beyond max surfaces a visible clamp message (no silent autocorrect)', async () => {
    renderWith(<PDFViewer file="/api/attachment?path=test.pdf" />);
    await waitFor(() => expect(screen.getByText(/of 10/)).toBeInTheDocument());

    const jump = screen.getByTestId('pdf-viewer-jump');
    fireEvent.change(jump, { target: { value: '999' } });
    fireEvent.keyDown(jump, { key: 'Enter' });

    // Inline clamp message appears; page does NOT silently jump to 10.
    const err = await screen.findByTestId('pdf-viewer-jump-error');
    expect(err.textContent).toMatch(/out of range/);
    expect(err.textContent).toMatch(/maximum is 10/);
    // Still on page 1 (no autocorrect).
    expect(screen.getByTestId('pdf-page-1')).toBeInTheDocument();
  });

  it('AC #4: decimal page numbers are floored, not silently rejected', async () => {
    renderWith(<PDFViewer file="/api/attachment?path=test.pdf" />);
    await waitFor(() => expect(screen.getByText(/of 10/)).toBeInTheDocument());

    const jump = screen.getByTestId('pdf-viewer-jump');
    fireEvent.change(jump, { target: { value: '3.7' } });
    fireEvent.keyDown(jump, { key: 'Enter' });

    // 3.7 → Math.floor → page 3 (integer per pdfjs contract).
    expect(await screen.findByTestId('pdf-page-3')).toBeInTheDocument();
  });

  it('Review patch P1: state resets when the file prop changes (no bleed across documents)', async () => {
    const { rerender } = renderWith(<PDFViewer file="/api/attachment?path=first.pdf" />);
    await waitFor(() => expect(screen.getByText(/of 10/)).toBeInTheDocument());

    // Navigate to page 7 of the first doc.
    const jump = screen.getByTestId('pdf-viewer-jump');
    fireEvent.change(jump, { target: { value: '7' } });
    fireEvent.keyDown(jump, { key: 'Enter' });
    expect(await screen.findByTestId('pdf-page-7')).toBeInTheDocument();

    // Swap files. New doc must START at page 1 (not bleed page=7 from prior).
    rerender(<PDFViewer file="/api/attachment?path=second.pdf" />);
    expect(await screen.findByTestId('pdf-page-1')).toBeInTheDocument();
    expect(screen.queryByTestId('pdf-page-7')).toBeNull();
  });

  it('AC #5: zoom toggle passes scale / width to <Page>', async () => {
    renderWith(<PDFViewer file="/api/attachment?path=test.pdf" initialZoom="100" />);
    await waitFor(() => expect(screen.getByTestId('pdf-page-1')).toBeInTheDocument());
    // 100% mode → scale=1.0
    expect(screen.getByTestId('pdf-page-1').getAttribute('data-scale')).toBe('1');

    // Toggle to 50%.
    fireEvent.click(screen.getByRole('button', { name: '50% zoom' }));
    await waitFor(() =>
      expect(screen.getByTestId('pdf-page-1').getAttribute('data-scale')).toBe('0.5'),
    );
  });

  it('AC #6: keyboard navigation — arrow keys advance/retreat', async () => {
    renderWith(<PDFViewer file="/api/attachment?path=test.pdf" />);
    await waitFor(() => expect(screen.getByText(/of 10/)).toBeInTheDocument());
    const viewer = screen.getByTestId('pdf-viewer');
    viewer.focus();
    fireEvent.keyDown(viewer, { key: 'ArrowRight' });
    expect(await screen.findByTestId('pdf-page-2')).toBeInTheDocument();
    fireEvent.keyDown(viewer, { key: 'ArrowRight' });
    expect(await screen.findByTestId('pdf-page-3')).toBeInTheDocument();
    fireEvent.keyDown(viewer, { key: 'ArrowLeft' });
    expect(await screen.findByTestId('pdf-page-2')).toBeInTheDocument();
    fireEvent.keyDown(viewer, { key: 'End' });
    expect(await screen.findByTestId('pdf-page-10')).toBeInTheDocument();
    fireEvent.keyDown(viewer, { key: 'Home' });
    expect(await screen.findByTestId('pdf-page-1')).toBeInTheDocument();
  });

  it('AC #6: arrow keys ignored when focus is in the jump input', async () => {
    renderWith(<PDFViewer file="/api/attachment?path=test.pdf" />);
    await waitFor(() => expect(screen.getByText(/of 10/)).toBeInTheDocument());
    const jump = screen.getByTestId('pdf-viewer-jump');
    // Fire on the input — onKeyDown handler should early-return because
    // target.tagName === 'INPUT'.
    fireEvent.keyDown(jump, { key: 'ArrowRight' });
    // Still on page 1.
    expect(screen.getByTestId('pdf-page-1')).toBeInTheDocument();
  });

  it('AC #8: <Document onLoadError> renders the inline "Couldn\'t render" Alert', async () => {
    renderWith(<PDFViewer file="/api/attachment?path=test.pdf" />);
    await waitFor(() => expect(screen.getByTestId('pdf-document')).toBeInTheDocument());
    // Trigger the simulated load failure (the mock exposes a button).
    fireEvent.click(screen.getByTestId('pdf-trigger-load-error'));
    const err = await screen.findByTestId('pdf-viewer-load-error');
    expect(err.textContent).toMatch(/Couldn't render this PDF/);
    expect(err.textContent).toMatch(/encrypted/);
  });

  it('renders Skeleton when file=null (caller is still resolving)', () => {
    renderWith(<PDFViewer file={null} />);
    // Skeleton is inside the data-testid="pdf-viewer" wrapper.
    expect(screen.getByTestId('pdf-viewer')).toBeInTheDocument();
    expect(screen.queryByTestId('pdf-document')).toBeNull();
  });

  // Story 14.6 — `initialPage` lands the viewer on a specific page at
  // mount (deep-link from search-result row).
  it('Story 14.6: initialPage={3} mounts with page 3 (not 1)', async () => {
    renderWith(<PDFViewer file="/api/attachment?path=multi.pdf" initialPage={3} />);
    expect(await screen.findByTestId('pdf-page-3')).toBeInTheDocument();
    expect(screen.queryByTestId('pdf-page-1')).toBeNull();
  });

  it('Story 14.6: initialPage clamped to initialNumPages when the deep-link is past the end', async () => {
    // initialNumPages=10 (server-known); initialPage=99 → clamp to 10.
    renderWith(
      <PDFViewer
        file="/api/attachment?path=multi.pdf"
        initialPage={99}
        initialNumPages={10}
      />,
    );
    expect(await screen.findByTestId('pdf-page-10')).toBeInTheDocument();
  });

  it('Story 14.6: initialPage values < 1 are floored to 1', async () => {
    renderWith(<PDFViewer file="/api/attachment?path=multi.pdf" initialPage={0} />);
    expect(await screen.findByTestId('pdf-page-1')).toBeInTheDocument();
  });
});
