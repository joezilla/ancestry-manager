import { MissingRecord } from '../../branch/MissingRecord';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChangeMark, useChangeMarker } from '../../ui/ChangeMark';
import {
  Box,
  Button,
  Divider,
  IconButton,
  Skeleton,
  Stack,
  ToggleButton,
  Tooltip,
  Typography,
} from '@mui/material';
import { useParams} from 'react-router';
import { useSourceDetail } from './use-source-detail';
import { SourceMetadata } from './SourceMetadata';
import { SourcePeoplePanel } from './SourcePeoplePanel';
import { SourceEvidenceList } from './SourceEvidenceList';
import { RegionAnnotator } from './RegionAnnotator';
import { useUpdateSourceRegions } from './use-update-source-regions';
import { mainDocumentId, mergeScanRegions, regionsForScan, useSourceScans } from './source-scans';
import { ScanFilmstrip } from './ScanFilmstrip';
import { BacklinksPanel } from '../backlinks';
import { EntityBodyContent } from '../entity-body';
import { AttachmentSlot, sortByRolePriority, useAttachmentDetail } from '../attachments';
import { TranscriptionPane } from '../attachments/TranscriptionPane';
import { useCan } from '../../auth/use-can';
import { PendingReviewChip } from '../person/PendingReviewChip';
import { ApiError, ERROR_TYPES, newRequestId, type RequestId } from '../../api';
import { Icon, ProblemDetailsDisplay, IdCopy } from '../../ui';
import type { Region, SourceFrontmatter } from '../person/types';
import { Can } from '../../auth/Can';
import { useUrlParams } from '../../ui/useUrlState';

const REGION_SAVE_DEBOUNCE_MS = 1000;

/**
 * Source Detail page.
 *
 * Wraps the image in `<RegionAnnotator>` so existing regions render
 * as a static overlay (read mode) and the user can switch to Annotate mode to
 * draw new rectangles. Saves debounce at 1s with one stable request_id per
 * debounce window so the server dedupes mid-window retries via
 * processed_requests (Top-10 Rule 8).
 */
export function SourceView() {
  const { id } = useParams<{ id: string }>();
  const { entityQuery, backlinksQuery } = useSourceDetail(id);
  // Consume `?attachment_id=AT-...&page=N` deep-link params
  // from the search results page. The matching AttachmentSlot below uses
  // the page hint to open its PDFViewer at that page.
  const { params: searchParams, set: setUrl } = useUrlParams();
  const deepLinkAttachmentId = searchParams.get('attachment_id');
  const deepLinkPageRaw = searchParams.get('page');
  const deepLinkPage =
    deepLinkPageRaw !== null && /^[1-9][0-9]*$/.test(deepLinkPageRaw)
      ? parseInt(deepLinkPageRaw, 10)
      : null;

  // Image attachments in the right column open in the main viewer.
  const showScan = useCallback(
    (attachmentId: string) => {
      setUrl({ scan: attachmentId }, 'replace');
      document.getElementById('source-main-image')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    },
    [setUrl],
  );

  if (entityQuery.isError) {
    const err = entityQuery.error;
    const apiErr = err instanceof ApiError ? err : null;
    if (apiErr && apiErr.problem.type === ERROR_TYPES.not_found) {
      return <MissingRecord id={id} fallback={<NotFoundSurface id={id} />} />;
    }
    return <ProblemDetailsDisplay error={err} />;
  }

  const source = entityQuery.data?.data.frontmatter;
  const isLoading = entityQuery.isLoading || !source;
  // P13: only render the spacer Divider before the backlinks panel when the
  // panel will actually surface content.
  const showBacklinksDivider =
    backlinksQuery.isLoading ||
    backlinksQuery.isError ||
    (backlinksQuery.data?.data.backlinks?.length ?? 0) > 0;

  return (
    <Box>
      {isLoading ? (
        <Box role="status" aria-busy="true" aria-label="Loading source">
          <Skeleton variant="text" width="50%" height={56} />
        </Box>
      ) : (
        <SourceHeading source={source!} />
      )}

      <Divider sx={{ my: 3 }} />

      <Box
        sx={{
          display: 'grid',
          // minmax(0, …): a wide child (a long filmstrip, a big scan) must not
          // push the right column off the page.
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 2fr) minmax(0, 1fr)' },
          gap: 4,
          alignItems: 'start',
        }}
      >
        <Box>
          {isLoading ? (
            <Box role="status" aria-busy="true" aria-label="Loading source image">
              <Skeleton variant="rectangular" width="100%" height={400} />
            </Box>
          ) : (
            <Box id="source-main-image" sx={{ scrollMarginTop: 80 }}>
              <SourceImageWithAnnotation source={source!} {...(deepLinkPage !== null ? { deepLink: { attachmentId: deepLinkAttachmentId, page: deepLinkPage } } : {})} />
            </Box>
          )}
          {source && <SourceEvidenceList evidence={source.evidence ?? []} />}
        </Box>
        <Box>
          {isLoading ? (
            <Box
              role="status"
              aria-busy="true"
              aria-label="Loading source metadata"
              sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}
            >
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} variant="text" width={`${80 - i * 5}%`} />
              ))}
            </Box>
          ) : (
            <SourceMetadata frontmatter={source!} />
          )}
          {source && <SourcePeoplePanel sourceId={source.id} />}
          {/* Render each attachment (PDFs inline via PDFViewer,
              other kinds as icon+filename rows). The
              legacy image_local_path/<img> rendering path above stays as the
              sole image source for Sources predating Epic 13. */}
          {/* Sort attachments[] by role priority so
              primary_scan renders first, then supporting_scan, transcript,
              audio_clip, video_clip, gedcom_export, portrait, other. */}
          {source && (
            <SourceAttachmentList
              source={source}
              onShowImage={showScan}
              deepLinkAttachmentId={deepLinkAttachmentId}
              deepLinkPage={deepLinkPage}
            />
          )}
          {/* Render body markdown w/ inline Smart Group embeds.
              Type-guard body at the boundary so a malformed server response
              (non-string body) can't crash EntityBodyContent's .trim call. */}
          <EntityBodyContent
            body={
              typeof entityQuery.data?.data.body === 'string'
                ? entityQuery.data.data.body
                : ''
            }
          />
          {showBacklinksDivider && <Divider sx={{ my: 3 }} />}
          <BacklinksPanel
            backlinks={backlinksQuery.data?.data.backlinks}
            isLoading={backlinksQuery.isLoading}
            error={backlinksQuery.error}
          />
        </Box>
      </Box>
    </Box>
  );
}

interface HeadingProps {
  source: SourceFrontmatter;
}

/**
 * The Source's attachments in the side column (PDFs, audio, files…). The
 * document already shown in the main viewer (mainDocumentId) is left out.
 */
function SourceAttachmentList({
  source,
  onShowImage,
  deepLinkAttachmentId,
  deepLinkPage,
}: {
  source: SourceFrontmatter;
  onShowImage: (attachmentId: string) => void;
  deepLinkAttachmentId: string | null;
  deepLinkPage: number | null;
}) {
  const main = mainDocumentId(useSourceScans(source));
  return (
    <>
      {sortByRolePriority(source.attachments ?? [])
        .filter((ref) => ref.attachment_id !== main)
        .map((ref) => (
          <AttachmentSlot
            key={ref.attachment_id}
            attachment_id={ref.attachment_id}
            {...(ref.caption ? { caption: ref.caption } : {})}
            onShowImage={onShowImage}
            hideImage
            {...(deepLinkAttachmentId === ref.attachment_id && deepLinkPage !== null ? { initialPage: deepLinkPage } : {})}
          />
        ))}
    </>
  );
}

function SourceHeading({ source }: HeadingProps) {
  const title = source.title?.trim() ? source.title : 'Untitled Source';
  // Wraps only with a marker, so a long title keeps its IdCopy beside it otherwise.
  const marked = useChangeMarker(source.id) !== null;
  return (
    <>
      {/* Page title in the display serif (design system: page titles). */}
      {/* Otlet 2.0 (docs/ui/ui-rules.md §3): the ID behind the tag icon next to the title. */}
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: marked ? 'wrap' : 'nowrap', gap: 0.5 }}>
        <Typography
          variant="h4"
          component="h1"
          sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: { xs: 'var(--text-headline)', md: 'var(--text-display-sm)' }, lineHeight: 1.1 }}
        >
          {title}
        </Typography>
        <IdCopy id={source.id} size="medium" />
        <ChangeMark id={source.id} focusable testId="record-change-mark" />
      </Box>
    </>
  );
}

/**
 * Image + Annotate toggle + RegionAnnotator + debounced save.
 *
 * Owns the region edit state (`regions`), the debounce timer (`saveTimerRef`),
 * the current debounce-window request_id (`pendingRequestIdRef`), and the
 * pending-review chip state (`pendingRequestId` once the server acknowledges
 * the staged write).
 *
 * Debounce strategy:
 *   - Every onChange from RegionAnnotator updates local `regions` and schedules
 *     a save 1000ms later via `setTimeout`. New onChanges within that window
 *     clear the timer and re-schedule.
 *   - The window's `request_id` is allocated once at the FIRST onChange of the
 *     window and reused for every retry inside the same window — so a flaky
 *     network during a drag produces one staged write.
 *   - When the save fires, the window is closed; the next onChange opens a
 *     fresh window with a new ULID.
 */
function SourceImageWithAnnotation({ source, deepLink }: HeadingProps & { deepLink?: { attachmentId: string | null; page: number } }) {
  const updateRegions = useUpdateSourceRegions();

  // Server-derived regions become the initial local state. We mutate `regions`
  // locally on Annotorious events; cache invalidation re-derives this when the
  // server approves the staged write.
  const serverRegions = source.regions ?? [];
  const [regions, setRegions] = useState<Region[]>(serverRegions);

  // Keep a ref of regions for the toggle-off flush
  // (which reads the latest value without going through the closure-captured
  // `regions` snapshot).
  const regionsRef = useRef<Region[]>(regions);
  regionsRef.current = regions;

  // Sync local state when the server regions change (e.g., after approval).
  useEffect(() => {
    setRegions(source.regions ?? []);
  }, [source.regions]);

  const [annotateMode, setAnnotateMode] = useState(false);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // request_id lifecycle is bound to the DEBOUNCE WINDOW.
  // Allocated when a new window opens (first onChange with no active window),
  // captured by the timer callback, and nulled at mutation-issuance time —
  // NOT in onSuccess. New edits arriving while a mutate is in flight DO mint
  // a fresh window's id (preventing the silent-dedupe lost-update race the
  // review HIGH flagged).
  const pendingRequestIdRef = useRef<RequestId | null>(null);

  // Clear any pending timer on unmount AND when source.id
  // changes (defensive — if the parent ever reuses the component across IDs,
  // a stale timer would otherwise fire against the wrong Source).
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [source.id]);

  // Single allocation site. Called with the regions
  // payload to flush AND the request_id allocated at handleRegionsChange time
  // (passed explicitly so the timer's closure captures the right value).
  const flushSave = useCallback(
    (nextRegions: Region[], requestId: RequestId) => {
      // Null the ref at issuance — the next onChange (during in-flight) will
      // mint a fresh window id. Server's processed_requests dedupes this
      // request_id specifically if a retry fires inside the same window.
      pendingRequestIdRef.current = null;
      updateRegions.mutate(
        { args: { entity_id: source.id, regions: nextRegions }, requestId },
        {
          onSuccess: (data) => {
            setPendingRequestId(data.data.request_id);
          },
          // No onError handler — surfacing via updateRegions.isError below.
        },
      );
    },
    [updateRegions, source.id],
  );

  // Which scan is on screen; the annotator edits only its regions.
  const scanInfo = useSourceScans(source);
  const { scans, loading: scansLoading, externalPage } = scanInfo;
  const mainDoc = mainDocumentId(scanInfo);
  // The chosen scan lives in the URL (`?scan=AT-…`) so the attachment list on
  // the right can switch it, and a link can point at a specific scan.
  const { params: scanParams, set: setScanUrl } = useUrlParams();
  // `?attachment_id=` (search deep links) also selects an image scan.
  const scanKey = scanParams.get('scan') ?? scanParams.get('attachment_id');
  const setScanKey = useCallback(
    (key: string) =>
      setScanUrl({ scan: key }, 'replace'),
    [setScanUrl],
  );
  const scan = scans.find((s) => s.key === scanKey) ?? scans.find((s) => s.isDefault) ?? scans[0];

  // The annotator re-pushes its annotations whenever `regions` is a new array,
  // so keep the filtered view's identity when its members haven't changed.
  const lastScanRegionsRef = useRef<Region[]>([]);
  const scanRegions = useMemo(() => {
    const next = regionsForScan(regions, scan);
    const prev = lastScanRegionsRef.current;
    if (prev.length === next.length && prev.every((r, i) => r === next[i])) return prev;
    lastScanRegionsRef.current = next;
    return next;
  }, [regions, scan]);

  const handleRegionsChange = useCallback(
    (nextForScan: Region[]) => {
      lastScanRegionsRef.current = nextForScan;
      const next = mergeScanRegions(regionsRef.current, scan, nextForScan);
      setRegions(next);
      // Allocation happens here only. flushSave captures
      // the id via closure into the timer callback.
      if (!pendingRequestIdRef.current) {
        pendingRequestIdRef.current = newRequestId();
      }
      const requestId = pendingRequestIdRef.current;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        flushSave(next, requestId);
      }, REGION_SAVE_DEBOUNCE_MS);
    },
    [flushSave, scan],
  );

  // Toggle-off flushes any pending save AND clears
  // request_id reservation. Reads regionsRef.current so it never sees a stale
  // closure snapshot. Skip flush when there's no pending window (toggle without
  // edits is a no-op — no pointless saves).
  const handleAnnotateToggle = useCallback(() => {
    setAnnotateMode((prev) => {
      const next = !prev;
      if (prev) {
        const hasPendingWindow = saveTimerRef.current !== null || pendingRequestIdRef.current !== null;
        if (hasPendingWindow && saveTimerRef.current !== null) {
          // Pending timer: cancel + flush immediately.
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
          const requestId = pendingRequestIdRef.current ?? newRequestId();
          flushSave(regionsRef.current, requestId);
        }
        // If pendingRequestIdRef is set but no timer (mutation in-flight),
        // we leave it — that mutate will resolve on its own.
      }
      return next;
    });
  }, [flushSave]);

  const handleResolved = useCallback(() => {
    // PendingReviewChip now dispatches the right
    // entity-type invalidation (via scope prop) — we only need to clear the
    // local pending state here. The chip's mutation hook calls
    // `invalidateSourceQueries(qc, source.id)` for us.
    setPendingRequestId(null);
  }, []);

  // Image: the chosen scan. Legacy precedence is kept inside
  // useSourceScans: local → external → none, plus image attachments.
  const imageUrl = scan?.imageUrl;
  const baseAlt = source.title ? `Image of ${source.title}` : `Image of Source ${source.id}`;
  const alt = scans.length > 1 && scan ? `${baseAlt} — ${scan.label}` : baseAlt;

  // No image → no Annotate toggle, no annotator. Preserve the
  // "(no image attached)" placeholder behavior.
  if (!imageUrl) {
    if (scansLoading) {
      return <Skeleton variant="rectangular" height={360} sx={{ borderRadius: 'var(--radius-lg)' }} />;
    }
    // A document without scan images (a letter as a PDF): page through it
    // here. A stored copy wins over an external link, which then shows as a
    // small "also on …" link under it.
    if (mainDoc) {
      const host = externalPage ? hostOf(externalPage) : null;
      return (
        <Box data-testid="source-main-document">
          <AttachmentSlot attachment_id={mainDoc} {...(deepLink && deepLink.attachmentId === mainDoc ? { initialPage: deepLink.page } : {})} />
          {externalPage ? (
            <Button
              data-testid="source-external-link"
              size="small"
              component="a"
              href={externalPage}
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<Icon name="open_in_new" />}
              sx={{ mt: 1 }}
            >
              Also on {host ?? 'an external site'}
            </Button>
          ) : null}
          <DocumentTranscription attachmentId={mainDoc} />
        </Box>
      );
    }
    // The image lives on an archive's own viewer (e.g. ArkivDigital): link to
    // it rather than trying to show a web page as an image.
    if (externalPage) {
      const host = hostOf(externalPage);
      return (
        <Box
          data-testid="source-external-image"
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 1.5,
            minHeight: 240,
            p: 3,
            textAlign: 'center',
            borderRadius: 'var(--radius-lg)',
            backgroundColor: 'var(--neutral-94)',
          }}
        >
          <Icon name="image_search" />
          <Typography variant="body1" sx={{ fontWeight: 600 }}>
            The image is on {host ?? 'an external site'}
          </Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', maxWidth: '48ch' }}>
            This source links to the archive's own viewer rather than a stored scan. Upload the scan to keep a copy and mark regions on it.
          </Typography>
          <Button
            variant="outlined"
            component="a"
            href={externalPage}
            target="_blank"
            rel="noopener noreferrer"
            endIcon={<Icon name="open_in_new" />}
          >
            Open on {host ?? 'the external site'}
          </Button>
        </Box>
      );
    }
    return (
      <Box
        sx={{
          py: 4,
          px: 2,
          border: 1,
          borderColor: 'divider',
          borderStyle: 'dashed',
          textAlign: 'center',
          color: 'text.secondary',
        }}
      >
        <Typography variant="body2">(no image attached)</Typography>
      </Box>
    );
  }

  const index = Math.max(0, scans.findIndex((sc) => sc.key === scan?.key));
  const step = (delta: number) => {
    if (scans.length < 2) return;
    const next = scans[(index + delta + scans.length) % scans.length];
    if (next) setScanKey(next.key);
  };

  return (
    <Box component="section" aria-label="Scans">
      {/* Toolbar: annotate, position + prev/next, full size. */}
      <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}>
        <Can cap="write">
          <Tooltip
            title={annotateMode ? 'Click image to draw, drag to resize' : 'Enter annotate mode to draw regions'}
            describeChild
          >
            <ToggleButton
              value="annotate"
              size="small"
              selected={annotateMode}
              onChange={handleAnnotateToggle}
              aria-pressed={annotateMode}
              aria-label={annotateMode ? 'exit annotate mode' : 'enter annotate mode'}
            >
              <Icon name="edit" style={{ fontSize: 20, marginRight: 4 }} />
              {annotateMode ? 'Annotating' : 'Annotate'}
            </ToggleButton>
          </Tooltip>
        </Can>
        {scans.length > 1 && (
          <Stack direction="row" sx={{ alignItems: 'center' }} data-testid="scan-pager">
            <IconButton size="small" aria-label="Previous scan" onClick={() => step(-1)}>
              <Icon name="chevron_left" />
            </IconButton>
            <Typography variant="body2" sx={{ color: 'var(--fg-2)', fontVariantNumeric: 'tabular-nums', minWidth: 96, textAlign: 'center' }}>
              Scan {index + 1} of {scans.length}
            </Typography>
            <IconButton size="small" aria-label="Next scan" onClick={() => step(1)}>
              <Icon name="chevron_right" />
            </IconButton>
          </Stack>
        )}
        {pendingRequestId && (
          <PendingReviewChip
            requestId={pendingRequestId}
            scope={{ entityType: 'source', entityId: source.id }}
            proposedReasoning={`${regions.length} region${regions.length === 1 ? '' : 's'} on this Source`}
            onResolved={handleResolved}
          />
        )}
        <Box sx={{ flex: 1 }} />
        <Button
          size="small"
          component="a"
          href={imageUrl}
          target="_blank"
          rel="noopener noreferrer"
          endIcon={<Icon name="open_in_new" />}
        >
          Full size
        </Button>
      </Stack>

      {/* Stage: the scan, centred on a quiet ground; arrow keys page. */}
      <Box
        tabIndex={scans.length > 1 ? 0 : -1}
        aria-label={scans.length > 1 ? 'Scan viewer: left and right arrow keys change the scan' : undefined}
        onKeyDown={(e) => {
          if (annotateMode) return;
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            step(-1);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            step(1);
          }
        }}
        sx={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          minHeight: 360,
          p: { xs: 1, md: 2 },
          borderRadius: 'var(--radius-lg)',
          backgroundColor: 'var(--neutral-94)',
          '&:focus-visible': { outline: 'none', boxShadow: 'var(--ring)' },
        }}
      >
        <RegionAnnotator
          key={scan?.key ?? 'none'}
          imageUrl={imageUrl}
          alt={alt}
          regions={scanRegions}
          annotateMode={annotateMode}
          onChange={handleRegionsChange}
          {...(scan?.attachmentId ? { newRegionFields: { attachment_id: scan.attachmentId } } : {})}
        />
      </Box>

      {scan?.caption && (
        <Typography variant="body2" sx={{ mt: 1, color: 'var(--fg-2)', maxWidth: '75ch' }} data-testid="scan-caption">
          {scan.caption}
        </Typography>
      )}

      {scans.length > 1 && <ScanFilmstrip scans={scans} currentKey={scan?.key} onSelect={setScanKey} />}

      {updateRegions.isError && (
        <Box sx={{ mt: 1 }}>
          <ProblemDetailsDisplay error={updateRegions.error} />
        </Box>
      )}
    </Box>
  );
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function NotFoundSurface({ id }: { id: string | undefined }) {
  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        Source not found
      </Typography>
      <Typography variant="body1" color="text.secondary">
        No Source entity exists for id {id ?? '(missing)'} in the archive.
      </Typography>
    </Box>
  );
}

/**
 * The transcription (and translations) of the document shown in the main
 * viewer, e.g. the typed text of a handwritten letter. Shown when there is
 * one; people who can edit also see it empty, to add one.
 */
function DocumentTranscription({ attachmentId }: { attachmentId: string }) {
  const detail = useAttachmentDetail(attachmentId);
  const canWrite = useCan('write');
  const fm = detail.data?.data.frontmatter;
  const body = detail.data?.data.body ?? '';
  if (!fm) return null;
  const translations = fm.translations ?? [];
  if (!body.trim() && translations.length === 0 && !canWrite) return null;
  return (
    <Box component="section" aria-label="Transcription" data-testid="source-transcription" sx={{ mt: 3 }}>
      <TranscriptionPane attachmentId={attachmentId} text={body} language={fm.transcription_language ?? null} translations={translations} />
    </Box>
  );
}
