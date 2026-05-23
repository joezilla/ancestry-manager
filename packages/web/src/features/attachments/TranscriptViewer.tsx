import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import {
  Alert,
  Box,
  IconButton,
  Skeleton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { ProblemDetailsDisplay } from '../../ui';
import { useAttachmentDetail } from './use-attachment-detail';
import { useTranscriptText } from './use-transcript-text';

const LINES_PER_PAGE = 500;

export interface TranscriptViewerProps {
  readonly attachment_id: string;
  /** Optional per-page line count override (defaults to 500). */
  readonly linesPerPage?: number;
}

/**
 * Story 14.2 — inline transcript renderer for Attachments with kind === 'text'.
 *
 * Two-step fetch: (1) Attachment entity via `useAttachmentDetail` for the
 * filename caption; (2) the text bytes via `useTranscriptText` for the
 * content. Both have `staleTime: Infinity` (immutable). The text content
 * paginates by line count — default 500 lines/page; prev/next/jump-on-Enter
 * toolbar mirrors PDFViewer (with Story 14.1 review patch P2 burned in:
 * visible clamp message, no silent autocorrect).
 *
 * Renders in a `<pre>` block with `white-space: pre-wrap` and
 * `word-break: break-word` so long lines wrap. When the transcript fits in
 * one page, the toolbar is hidden.
 */
export function TranscriptViewer({ attachment_id, linesPerPage = LINES_PER_PAGE }: TranscriptViewerProps) {
  const detail = useAttachmentDetail(attachment_id);
  const text = useTranscriptText(attachment_id);
  const [pageNumber, setPageNumber] = useState(1);
  const [jumpInput, setJumpInput] = useState<string>('1');
  const [jumpError, setJumpError] = useState<string | null>(null);

  // Pages computed from the fetched content. Stable across re-renders so the
  // jump-input doesn't re-run the split on every keystroke.
  const pages = useMemo<string[]>(() => {
    if (text.data === undefined) return [];
    // Strip a single trailing newline before splitting. Unix-canonical text
    // files end with `\n`, which `split('\n')` would turn into an empty
    // 501st-line entry — yielding a spurious empty "Page 2" for a 500-line
    // transcript. The trailing newline is a file-terminator, not a line.
    const normalized = text.data.endsWith('\n') ? text.data.slice(0, -1) : text.data;
    const lines = normalized.split('\n');
    const out: string[] = [];
    for (let i = 0; i < lines.length; i += linesPerPage) {
      out.push(lines.slice(i, i + linesPerPage).join('\n'));
    }
    // An empty file → single empty page (preserves "transcript exists but empty" semantics).
    return out.length === 0 ? [''] : out;
  }, [text.data, linesPerPage]);

  const numPages = pages.length;

  // Story 14.1 P1: reset per-document state when the source changes.
  useEffect(() => {
    setPageNumber(1);
    setJumpInput('1');
    setJumpError(null);
  }, [attachment_id]);

  if (detail.isError) {
    return (
      <Box data-testid="transcript-viewer" data-attachment-id={attachment_id} sx={{ my: 2 }}>
        <ProblemDetailsDisplay error={detail.error} />
      </Box>
    );
  }
  if (text.isError) {
    return (
      <Box data-testid="transcript-viewer" data-attachment-id={attachment_id} sx={{ my: 2 }}>
        <ProblemDetailsDisplay error={text.error} />
      </Box>
    );
  }

  if (detail.isLoading || text.isLoading || text.data === undefined || !detail.data) {
    return (
      <Box data-testid="transcript-viewer" data-attachment-id={attachment_id} sx={{ my: 2 }}>
        <Skeleton variant="rectangular" height={400} />
      </Box>
    );
  }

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
      const next = Math.min(numPages, p + 1);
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
    setPageNumber(numPages);
    setJumpInput(String(numPages));
    setJumpError(null);
  }

  /** Mirrors PDFViewer's review patch P2: navigate on Enter; floor;
   *  visible clamp message; no silent autocorrect. */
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
    if (requested > numPages) {
      setJumpError(`Page ${requested} is out of range — maximum is ${numPages}`);
      return;
    }
    setPageNumber(requested);
    setJumpInput(String(requested));
    setJumpError(null);
  }

  /** Mirrors PDFViewer review patch P3: broadened guard. */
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

  const fm = detail.data.data.frontmatter;
  const prevDisabled = pageNumber <= 1;
  const nextDisabled = pageNumber >= numPages;
  const showToolbar = numPages > 1;
  const pageContent = pages[pageNumber - 1] ?? '';

  return (
    <Box
      data-testid="transcript-viewer"
      data-attachment-id={attachment_id}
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
      {showToolbar && (
        <Stack
          direction="row"
          spacing={1}
          sx={{
            alignItems: 'center',
            p: 1,
            borderBottom: '1px solid var(--border-1, rgba(0,0,0,0.12))',
            flexWrap: 'wrap',
          }}
        >
          <Tooltip title="Previous page">
            <span>
              <IconButton
                size="small"
                onClick={goPrev}
                disabled={prevDisabled}
                aria-label="previous page"
                data-testid="transcript-viewer-prev"
              >
                <ChevronLeftIcon fontSize="small" />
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
                max: numPages,
                'aria-label': 'jump to page',
                'data-testid': 'transcript-viewer-jump',
                style: { width: 60 },
              },
            }}
          />
          <Typography variant="body2" component="span" sx={{ fontFamily: 'var(--font-mono, monospace)' }}>
            of {numPages}
          </Typography>
          <Tooltip title="Next page">
            <span>
              <IconButton
                size="small"
                onClick={goNext}
                disabled={nextDisabled}
                aria-label="next page"
                data-testid="transcript-viewer-next"
              >
                <ChevronRightIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Box sx={{ flexGrow: 1 }} />
          {fm.original_filename && (
            <Typography variant="caption" sx={{ color: 'var(--fg-3)', fontFamily: 'var(--font-mono)' }}>
              {fm.original_filename}
            </Typography>
          )}
        </Stack>
      )}

      {jumpError && (
        <Alert
          severity="warning"
          variant="outlined"
          data-testid="transcript-viewer-jump-error"
          sx={{ m: 1 }}
        >
          {jumpError}
        </Alert>
      )}

      <Box
        component="pre"
        sx={{
          m: 0,
          p: 2,
          maxHeight: 600,
          overflow: 'auto',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          fontFamily: 'var(--font-mono, monospace)',
          fontSize: 14,
          lineHeight: 1.5,
          backgroundColor: 'var(--neutral-99, #fafafa)',
        }}
        data-testid="transcript-viewer-content"
      >
        {pageContent}
      </Box>
    </Box>
  );
}
