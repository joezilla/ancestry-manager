import { lazy, Suspense } from 'react';
import { Box, Skeleton } from '@mui/material';
import type { PDFViewerProps } from './PDFViewer';

/**
 * Story 35.14 — the PDF viewer (react-pdf, pdfjs-dist, its worker bootstrap
 * and its two stylesheets) is fetched only when a viewer mounts, so no other
 * screen downloads it. Same props as `PDFViewer`; while the code loads, a
 * skeleton the viewer's size holds its place.
 *
 * Only `import type` from './PDFViewer' here: a value import would pull
 * react-pdf back into every screen that uses the attachments barrel.
 */
const PDFViewerImpl = lazy(() => import('./PDFViewer').then((m) => ({ default: m.PDFViewer })));

export function LazyPDFViewer(props: PDFViewerProps) {
  const height = typeof props.maxHeight === 'number' ? Math.min(props.maxHeight, 600) : 600;
  return (
    <Suspense
      fallback={
        <Box data-testid="pdf-viewer-loading" role="status" aria-label="Loading the PDF viewer…" sx={{ my: 2 }}>
          <Skeleton variant="rectangular" height={height} />
        </Box>
      }
    >
      <PDFViewerImpl {...props} />
    </Suspense>
  );
}
