import { lazy, Suspense, useState } from 'react';
import { Alert, Box, Button, Skeleton } from '@mui/material';
import { ErrorBoundary } from '../../ui/ErrorBoundary';
import type { PDFViewerProps } from './PDFViewer';

/**
 * Story 35.14 — the PDF viewer (react-pdf, pdfjs-dist and its worker
 * bootstrap) is fetched only when a viewer mounts, so no other screen
 * downloads it. react-pdf's two stylesheets stay in the one app stylesheet
 * (`cssCodeSplit: false` in vite.config.ts), as they were before. Same props
 * as `PDFViewer`; while the code loads, a skeleton the viewer's size holds its
 * place.
 *
 * Only `import type` from './PDFViewer' here: a value import would pull
 * react-pdf back into every screen that uses the attachments barrel.
 *
 * Review: if the viewer's code fails to load (offline, an old tab after a
 * rebuild), only this slot shows an error with Try again; the screen around it
 * (e.g. an open upload form) stays. `React.lazy` keeps a rejection, so Try
 * again starts a fresh load.
 */
const loadImpl = () => lazy(() => import('./PDFViewer').then((m) => ({ default: m.PDFViewer })));
let PDFViewerImpl = loadImpl();

export function LazyPDFViewer(props: PDFViewerProps) {
  const [attempt, setAttempt] = useState(0);
  const height = typeof props.maxHeight === 'number' ? Math.min(props.maxHeight, 600) : 600;
  const attachmentId = props['data-attachment-id'];
  return (
    <ErrorBoundary
      resetKey={attempt}
      fallback={
        <Alert
          data-testid="pdf-viewer-error"
          data-attachment-id={attachmentId}
          severity="warning"
          sx={{ my: 2 }}
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => {
                PDFViewerImpl = loadImpl();
                setAttempt((a) => a + 1);
              }}
            >
              Try again
            </Button>
          }
        >
          The PDF viewer couldn’t load.
          {typeof props.file === 'string' ? (
            <>
              {' '}
              <a href={props.file} target="_blank" rel="noreferrer">
                Open the file
              </a>
            </>
          ) : null}
        </Alert>
      }
    >
      <Suspense
        fallback={
          <Box
            data-testid="pdf-viewer-loading"
            data-attachment-id={attachmentId}
            role="status"
            aria-label="Loading the PDF viewer…"
            sx={{ my: 2 }}
          >
            <Skeleton variant="rectangular" height={height} />
          </Box>
        }
      >
        <PDFViewerImpl {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
