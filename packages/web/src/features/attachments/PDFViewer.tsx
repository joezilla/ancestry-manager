import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Alert,
  Box,
  IconButton,
  Skeleton,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { Document, Page } from 'react-pdf';
// Story 35.14 — the worker bootstrap lives with the viewer (it used to run at
// boot from main.tsx), so it loads in the viewer's lazy chunk and still runs
// before any <Document> mounts.
import './pdf-worker';
import 'react-pdf/dist/Page/TextLayer.css';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import { Icon } from '../../ui';

type ZoomMode = 'fit-width' | '50' | '100';

export interface PDFViewerProps {
  /**
   * The PDF to render. Accepts any shape `react-pdf`'s `<Document file>`
   * accepts:
   *   - URL string (rendered via fetch — used by `<AttachmentPDFViewer>`
   *     to point at `/api/serve_attachment/<id>`)
   *   - File / Blob (rendered from in-memory bytes — used by
   *     `SourceUploadModal` to preview the just-picked file BEFORE upload,
   *     no server round-trip)
   *   - ArrayBuffer / Uint8Array (rare; for tests or pre-loaded byte arrays)
   *
   * `null` renders a Skeleton (entity-resolving caller signals "not yet").
   */
  readonly file: string | File | Blob | ArrayBuffer | null;
  /** Default zoom mode; user can change via toolbar. */
  readonly initialZoom?: ZoomMode;
  /**
   * Optional container height override. The modal preview surface (Story
   * 14.1 Task 5) constrains to ~360px; SourceView (Task 6) uses default
   * which is the natural page height at fit-width scale.
   */
  readonly maxHeight?: number | string;
  /**
   * Optional server-known page count (Story 14.1 review patch P9). When
   * provided, the toolbar's "of N" caption + Next-button enable/disable
   * resolves on first paint instead of waiting for the worker's
   * `onLoadSuccess`. AttachmentPDFViewer passes this from the Attachment
   * entity's `frontmatter.page_count` when available.
   */
  readonly initialNumPages?: number;
  /**
   * Story 14.6 — initial page-number to display. Defaults to 1. Used by
   * SourceView / ArtifactView when the URL carries
   * `?attachment_id=AT-...&page=N` (from a search-result deep-link).
   * Clamped to numPages once the document loads.
   *
   * Note: the Story 14.1 P1 file-swap reset (line ~107) consumes this too,
   * so swapping to a new file resets to `initialPage ?? 1` (not always 1).
   */
  readonly initialPage?: number;
  /**
   * data-attachment-id mirrors a parent `AttachmentPDFViewer`'s attachment
   * id when present, for test discoverability. PDFViewer doesn't use it
   * itself — purely a passthrough hook.
   */
  readonly 'data-attachment-id'?: string;
}

/**
 * Story 14.1 — render any PDF as an interactive viewer.
 *
 * Pure renderer: takes a `file` (URL string, File, Blob, or ArrayBuffer) and
 * draws it via `react-pdf`'s `<Document>` + `<Page>` with page nav, zoom,
 * text-layer overlay, keyboard nav, and graceful loading/error states.
 *
 * Entity resolution lives one layer up in `<AttachmentPDFViewer
 * attachment_id="AT-…">`, which fetches the Attachment entity, constructs
 * the bytes URL from the id (`attachmentFileUrl`), then delegates to this
 * component.
 *
 * Only renders ONE page at a time (Story 14.1 AC #7 lazy mode). Multi-page
 * PDFs use the page nav controls; thumbnail sidebar is deferred to a
 * polish story.
 */
export function PDFViewer({
  file,
  initialZoom = 'fit-width',
  maxHeight,
  initialNumPages,
  initialPage,
  ...rest
}: PDFViewerProps) {
  // Story 14.6 — initial page comes from a deep-link URL param via
  // SourceView/ArtifactView. Floor at 1; clamp against known numPages.
  // Review patch P14 — useState lazy initializer so the clamp computation
  // runs ONCE on mount, not on every render.
  const [pageNumber, setPageNumber] = useState(() => {
    const safe = Math.max(
      1,
      typeof initialPage === 'number' && Number.isFinite(initialPage)
        ? Math.trunc(initialPage)
        : 1,
    );
    return initialNumPages !== undefined ? Math.min(safe, initialNumPages) : safe;
  });
  const [numPages, setNumPages] = useState<number | null>(initialNumPages ?? null);
  const [zoom, setZoom] = useState<ZoomMode>(initialZoom);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [containerWidth, setContainerWidth] = useState<number | null>(null);
  // Review patch P2: surface clamp events inline so silent autocorrect
  // can't hide user input (Rule 7). Cleared whenever a successful nav fires.
  const [jumpError, setJumpError] = useState<string | null>(null);
  // Review patch P2: jump-input value held separately from pageNumber so
  // navigation fires on Enter (per AC #4), not on every keystroke.
  const [jumpInput, setJumpInput] = useState<string>('1');
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Story 14.1 pitfall #4: stabilize the `file` prop reference so react-pdf
  // doesn't re-parse the PDF on every render. For File/Blob/ArrayBuffer the
  // caller's reference is already stable; for URL strings useMemo collapses
  // identical strings to the same reference so a parent re-render with the
  // same URL doesn't trigger a re-fetch.
  const stableFile = useMemo(() => file, [file]);

  // Review patch P1: reset per-document state when the file prop changes so
  // stale pageNumber / numPages / loadError from a prior document don't
  // bleed into the next one (e.g., swap a 10-page PDF currently on page 7
  // for a 3-page PDF — without this, the new doc renders pageNumber=7).
  // Story 14.6: reset target is `clampedInitialPage` (NOT always 1) so a
  // deep-link to page 5 still lands on page 5 after a file swap.
  useEffect(() => {
    // Review patch P5 — only reset on FILE swap or numPages change. The
    // earlier inclusion of `clampedInitialPage` in the deps was conflating
    // "new file" with "new initialPage prop" — a parent re-render with a
    // changed `initialPage` would yank the viewer back, which is bad UX
    // when the user has been navigating pages manually after the initial
    // deep-link landed.
    const safe = Math.max(
      1,
      typeof initialPage === 'number' && Number.isFinite(initialPage)
        ? Math.trunc(initialPage)
        : 1,
    );
    const clamped =
      initialNumPages !== undefined ? Math.min(safe, initialNumPages) : safe;
    setPageNumber(clamped);
    setNumPages(initialNumPages ?? null);
    setLoadError(null);
    // Sync the jump-input to match the reset target so the toolbar shows
    // the deep-linked page number, not a stale "1".
    setJumpInput(String(clamped));
    setJumpError(null);
  }, [stableFile, initialNumPages]);

  // Story 14.1 AC #5: fit-width recomputes on viewport resize.
  useEffect(() => {
    if (zoom !== 'fit-width' || !containerRef.current) return undefined;
    const el = containerRef.current;
    setContainerWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setContainerWidth(entry.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [zoom, stableFile]);

  function goPrev() {
    setPageNumber((p) => {
      const next = Math.max(1, p - 1);
      setJumpInput(String(next));
      setJumpError(null);
      return next;
    });
  }
  function goNext() {
    setPageNumber((p) => {
      const next = numPages === null ? p : Math.min(numPages, p + 1);
      setJumpInput(String(next));
      setJumpError(null);
      return next;
    });
  }
  function goFirst() {
    setPageNumber(1);
    setJumpInput('1');
    setJumpError(null);
  }
  function goLast() {
    if (numPages !== null) {
      setPageNumber(numPages);
      setJumpInput(String(numPages));
      setJumpError(null);
    }
  }

  /**
   * Review patch P2: navigate on Enter (per AC #4), with Math.floor +
   * visible clamp message. Replaces the prior onChange-based silent clamp.
   */
  function commitJumpInput() {
    const raw = jumpInput.trim();
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      setJumpError(`"${raw}" is not a valid page number`);
      return;
    }
    const requested = Math.floor(parsed);
    if (requested < 1) {
      setJumpError(`Page ${requested} is out of range — minimum is 1`);
      return;
    }
    if (numPages !== null && requested > numPages) {
      setJumpError(`Page ${requested} is out of range — maximum is ${numPages}`);
      return;
    }
    setPageNumber(requested);
    setJumpInput(String(requested));
    setJumpError(null);
  }

  // Review patch P3: broadened guard. The original `tagName === 'INPUT'`
  // check missed BUTTON / SELECT / TEXTAREA / [contenteditable], letting
  // arrow keys hijack the MUI ToggleButton zoom selector. Now any focused
  // interactive control owns its own arrow-key semantics; the viewer-level
  // page nav only fires when focus is on the outer Box itself.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'SELECT') return;
    if (target.isContentEditable) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goPrev();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      goNext();
    } else if (e.key === 'Home') {
      e.preventDefault();
      goFirst();
    } else if (e.key === 'End') {
      e.preventDefault();
      goLast();
    }
  }

  if (stableFile === null) {
    return (
      <Box data-testid="pdf-viewer" {...rest} sx={{ my: 2 }}>
        <Skeleton variant="rectangular" height={typeof maxHeight === 'number' ? Math.min(maxHeight, 600) : 600} />
      </Box>
    );
  }

  const showingPageOf = numPages === null ? '…' : `${numPages}`;
  const prevDisabled = pageNumber <= 1;
  const nextDisabled = numPages === null ? true : pageNumber >= numPages;

  // Story 14.1 AC #5: scale (50/100) or width (fit-width) drives Page sizing.
  // Review patch P8: when in fit-width mode and the ResizeObserver hasn't
  // measured yet, render a Skeleton instead of falling through to scale:1.0
  // (the prior behavior briefly rendered at 100% then flashed to fit-width
  // — visible jank, also blew past maxHeight in the modal preview).
  const fitWidthAwaitingMeasure = zoom === 'fit-width' && containerWidth === null;
  const pageProps =
    zoom === 'fit-width' && containerWidth !== null
      ? { width: containerWidth }
      : { scale: zoom === '50' ? 0.5 : 1.0 };
  const skeletonHeight = typeof maxHeight === 'number' ? Math.min(maxHeight, 600) : 600;

  return (
    <Box
      ref={containerRef}
      data-testid="pdf-viewer"
      {...rest}
      tabIndex={0}
      onKeyDown={onKeyDown}
      sx={{
        my: 2,
        border: '1px solid var(--border-1, rgba(0,0,0,0.12))',
        borderRadius: 'var(--radius-md, 8px)',
        outline: 'none',
        '&:focus-visible': {
          outline: '2px solid var(--primary-40, #1976d2)',
          outlineOffset: 2,
        },
      }}
    >
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', p: 1, borderBottom: '1px solid var(--border-1, rgba(0,0,0,0.12))', flexWrap: 'wrap' }}
      >
        <Tooltip title="Previous page">
          <span>
            <IconButton
              size="small"
              onClick={goPrev}
              disabled={prevDisabled}
              aria-label="previous page"
              data-testid="pdf-viewer-prev"
            >
              <Icon name="chevron_left" style={{ fontSize: 20 }} />
            </IconButton>
          </span>
        </Tooltip>
        <Typography variant="body2" component="span" sx={{ fontFamily: 'var(--font-mono, monospace)' }}>
          Page
        </Typography>
        <TextField
          size="small"
          type="number"
          value={jumpInput}
          // Review patch P2: navigate on Enter (per AC #4), not on every
          // keystroke. Out-of-range or non-integer input surfaces an inline
          // clamp message via setJumpError below the toolbar (Rule 7).
          onChange={(e) => setJumpInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitJumpInput();
            }
          }}
          onBlur={commitJumpInput}
          slotProps={{
            htmlInput: {
              min: 1,
              max: numPages ?? undefined,
              'aria-label': 'jump to page',
              'data-testid': 'pdf-viewer-jump',
              style: { width: 60 },
            },
          }}
        />
        <Typography variant="body2" component="span" sx={{ fontFamily: 'var(--font-mono, monospace)' }}>
          of {showingPageOf}
        </Typography>
        <Tooltip title="Next page">
          <span>
            <IconButton
              size="small"
              onClick={goNext}
              disabled={nextDisabled}
              aria-label="next page"
              data-testid="pdf-viewer-next"
            >
              <Icon name="chevron_right" style={{ fontSize: 20 }} />
            </IconButton>
          </span>
        </Tooltip>
        <Box sx={{ flexGrow: 1 }} />
        <ToggleButtonGroup
          size="small"
          value={zoom}
          exclusive
          onChange={(_, next: ZoomMode | null) => {
            if (next !== null) setZoom(next);
          }}
          aria-label="zoom"
          data-testid="pdf-viewer-zoom"
        >
          <ToggleButton value="50" aria-label="50% zoom">50%</ToggleButton>
          <ToggleButton value="100" aria-label="100% zoom">100%</ToggleButton>
          <ToggleButton value="fit-width" aria-label="fit-width zoom">Fit</ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      {/* Review patch P2: inline clamp message — never silently rewrite the
          user's input (Rule 7). Cleared whenever a successful nav fires. */}
      {jumpError && (
        <Alert
          severity="warning"
          variant="outlined"
          data-testid="pdf-viewer-jump-error"
          sx={{ m: 1 }}
        >
          {jumpError}
        </Alert>
      )}

      <Box
        sx={{
          maxHeight: maxHeight ?? 'none',
          overflow: 'auto',
          display: 'flex',
          justifyContent: 'center',
          backgroundColor: 'var(--neutral-95, #f5f5f5)',
          p: 1,
        }}
      >
        {loadError ? (
          <Alert severity="error" variant="outlined" data-testid="pdf-viewer-load-error" sx={{ width: '100%' }}>
            Couldn&apos;t render this PDF: {loadError.message}
          </Alert>
        ) : fitWidthAwaitingMeasure ? (
          // Review patch P8: hold a Skeleton until ResizeObserver measures
          // the container; without this the Page renders at scale:1.0 for
          // one frame then re-renders at fit-width — visible size flash.
          <Skeleton variant="rectangular" height={skeletonHeight} width="100%" />
        ) : (
          <Document
            file={stableFile}
            onLoadSuccess={({ numPages: n }) => {
              setNumPages(n);
              setLoadError(null);
            }}
            onLoadError={(err: Error) => {
              setLoadError(err);
              setNumPages(null);
            }}
            loading={<Skeleton variant="rectangular" height={skeletonHeight} width="100%" />}
            data-testid="pdf-viewer-document"
          >
            <Page
              pageNumber={pageNumber}
              renderTextLayer={true}
              renderAnnotationLayer={false}
              {...pageProps}
            />
          </Document>
        )}
      </Box>
    </Box>
  );
}
