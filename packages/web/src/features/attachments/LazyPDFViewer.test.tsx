import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: ReactNode }) => <div data-testid="pdf-document">{children}</div>,
  Page: ({ pageNumber }: { pageNumber: number }) => <div data-testid={`pdf-page-${pageNumber}`} />,
  pdfjs: { GlobalWorkerOptions: { workerSrc: '' } },
}));
vi.mock('react-pdf/dist/Page/TextLayer.css', () => ({}));
vi.mock('react-pdf/dist/Page/AnnotationLayer.css', () => ({}));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'http://test/pdf.worker.min.mjs' }));

import { LazyPDFViewer } from './LazyPDFViewer';

describe('LazyPDFViewer (Story 35.14)', () => {
  it('holds the place with a skeleton, then renders the real viewer', async () => {
    render(<LazyPDFViewer file="http://test/doc.pdf" maxHeight={360} data-attachment-id="AT-01HXINVENTED0000000000000" />);
    const loading = screen.getByTestId('pdf-viewer-loading');
    expect(loading.getAttribute('role')).toBe('status');
    // Review: the placeholder keeps the caller's data-attachment-id.
    expect(loading.getAttribute('data-attachment-id')).toBe('AT-01HXINVENTED0000000000000');
    expect(await screen.findByTestId('pdf-viewer', undefined, { timeout: 10_000 })).toBeDefined();
    expect(screen.queryByTestId('pdf-viewer-loading')).toBeNull();
  });
});
