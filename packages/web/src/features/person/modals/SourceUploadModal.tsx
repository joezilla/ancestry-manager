import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  IconButton,
  TextField,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { ulid } from 'ulid';
// Story 13.7 review patch — web-side mirror of core's KIND_RULES (the web
// bundle cannot depend on `@ancestry-manager/core` at runtime; see
// `attachment-rules.ts` for the rationale and `attachment-rules.test.ts`
// for the structural parity guard).
import {
  KIND_RULES,
  kindForMime,
  type AttachmentKind,
} from './attachment-rules';
import {
  attachToEntity,
  createAttachment,
  createEvidence,
  createSource,
  uploadAttachment,
  type AttachmentRole,
} from '../../../api/entities';
import { newRequestId } from '../../../api';
import { Icon, PersonPicker, ProblemDetailsDisplay } from '../../../ui';
import { PDFViewer } from '../../attachments/PDFViewer';
import { invalidatePersonQueries } from '../person-query-keys';
import { usePersonName } from '../../source/use-person-name';
import { ModalShell } from './ModalShell';

/**
 * Story 12.7 AC2 — `<SourceUploadModal>`: 2-step wizard for adding a
 * Source (with optional first Evidence statement).
 *
 *   Step 1 — Upload & classify: drop-zone (≤50 MB; image/* + pdf + tiff) +
 *     9-tile source-kind picker + classify fields (title required, plus
 *     collection / repo / event_date / captured / call_number).
 *   Step 2 — First evidence (optional): textarea + subject chips
 *     pre-seeded with focal person. User can add more subjects via the
 *     inline PersonPicker (Story 12.6) or remove existing chips.
 *
 * Save flow:
 *   1. If file present: `uploadAttachment(file)` → returns `{image_local_path, exif?}`.
 *   2. `createSource({title, source_type, image_local_path?, exif?, tags?})`.
 *   3. If Step 2 statement non-empty:
 *      `createEvidence({target_source_id: <client-minted S-ULID>, statement, subject_refs})`.
 *      NOTE: the current `createSource` wrapper doesn't accept a
 *      client-minted source_id, so post-save navigation to the new
 *      source's page is not done here (Pitfall 5 in spec). The chained
 *      `createEvidence` instead resolves the source via the staged
 *      write's request_id-derived id at apply time — for v0.5 the
 *      modal simply closes and the user sees the new source in the
 *      ReviewQueueTab.
 */

// Story 13.7 AC #1: <input accept> attribute is derived from KIND_RULES so
// the modal advertises every supported MIME without a hardcoded duplicate
// list. Server validates the actual content via magic-byte sniff (Story 13.3).
const ACCEPT_ATTR = Object.values(KIND_RULES)
  .flatMap((r) => r.mimes)
  .join(',');

// Story 13.7 AC #4: role assigned by attach_to_entity for a Source target,
// keyed by the detected file kind. Source's allowlist (Story 13.5):
// primary_scan / supporting_scan / transcript / audio_clip / video_clip /
// gedcom_export / other.
const ROLE_FOR_SOURCE: Record<AttachmentKind, AttachmentRole> = {
  img: 'primary_scan',
  doc: 'primary_scan',
  audio: 'audio_clip',
  video: 'video_clip',
  text: 'transcript',
  gedcom: 'gedcom_export',
  bin: 'other',
};

// Story 13.7 AC #2: kind-specific icon for the non-image filename preview.
const ICON_FOR_KIND: Record<AttachmentKind, string> = {
  img: 'photo', // unused (img uses dataUrl preview), kept for completeness
  doc: 'picture_as_pdf',
  audio: 'audiotrack',
  video: 'videocam',
  text: 'description',
  gedcom: 'style',
  bin: 'insert_drive_file',
};

const KIND_LABEL: Record<AttachmentKind, string> = {
  img: 'image',
  doc: 'PDF / document',
  audio: 'audio',
  video: 'video',
  text: 'text / transcript',
  gedcom: 'GEDCOM',
  bin: 'binary',
};

// Review patch (P15): drag-dropped .ged / .txt / .md files often arrive with
// `file.type === ''` because browsers don't register vendor-specific MIMEs by
// default. Derive an extension → kind map from KIND_RULES.exts so the
// fallback chain is MIME → extension → 'bin' instead of MIME → 'bin'.
const KIND_FOR_EXT: Record<string, AttachmentKind> = Object.fromEntries(
  (Object.entries(KIND_RULES) as Array<[AttachmentKind, (typeof KIND_RULES)[AttachmentKind]]>)
    .flatMap(([kind, rule]) => rule.exts.map((ext) => [ext.toLowerCase(), kind])),
);

function kindForExt(name: string): AttachmentKind | null {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = name.slice(dot).toLowerCase();
  return KIND_FOR_EXT[ext] ?? null;
}

/** Story 13.7 AC #4: detect AttachmentKind from a browser File. */
function kindForFile(file: File): AttachmentKind {
  if (file.type) {
    const k = kindForMime(file.type);
    if (k) return k;
  }
  // Browser couldn't (or didn't bother to) determine a type — fall back to
  // extension-based detection so drag-dropped .ged / .txt / .md / .pdf files
  // get the correct kind, cap, and preview label. Server's magic-byte sniff
  // still has final say.
  const fromExt = kindForExt(file.name);
  if (fromExt) return fromExt;
  return 'bin';
}

interface SourceKindOption {
  id: string;
  label: string;
  icon: string;
}

const SOURCE_KINDS: ReadonlyArray<SourceKindOption> = [
  { id: 'parish', label: 'Parish register', icon: 'menu_book' },
  { id: 'census', label: 'Census', icon: 'table_view' },
  { id: 'marriage', label: 'Marriage record', icon: 'favorite' },
  { id: 'death', label: 'Death record', icon: 'local_florist' },
  { id: 'ship', label: 'Passenger list', icon: 'directions_boat' },
  { id: 'newspaper', label: 'Newspaper', icon: 'newspaper' },
  { id: 'letter', label: 'Letter / diary', icon: 'mail' },
  { id: 'photo', label: 'Photograph', icon: 'photo_camera' },
  { id: 'other', label: 'Other', icon: 'description' },
];

export interface SourceUploadModalProps {
  open: boolean;
  onClose: () => void;
  focalPersonId: string;
  focalPersonName?: string | null;
}

export function SourceUploadModal({
  open,
  onClose,
  focalPersonId,
  focalPersonName,
}: SourceUploadModalProps) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<1 | 2>(1);
  const [file, setFile] = useState<File | null>(null);
  // Review patch (P4): cache the detected kind in state instead of calling
  // `kindForFile(file)` three times per render. Set during `handleFile`.
  const [detectedKind, setDetectedKind] = useState<AttachmentKind | null>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [collection, setCollection] = useState('');
  const [repo, setRepo] = useState('');
  const [kind, setKind] = useState<string>('parish');
  const [eventDate, setEventDate] = useState('');
  const [captured, setCaptured] = useState('');
  const [callNumber, setCallNumber] = useState('');
  const [evStatement, setEvStatement] = useState('');
  const [evSubjects, setEvSubjects] = useState<string[]>([focalPersonId]);
  const [addingSubject, setAddingSubject] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [dragOver, setDragOver] = useState(false);

  // Review patch (HIGH-P5/P6): idempotency tracking — persist sourceId,
  // imagePath, per-op success across retries so partial-failure retry
  // doesn't duplicate upload/source/evidence ops.
  // Story 13.7 AC #9: extended set covers the chained pipeline:
  // 'upload' | 'createAttachment' | 'createSource' | 'attachToEntity' | 'createEvidence'.
  const stagedOpsRef = useRef<Set<string>>(new Set());
  const sourceIdRef = useRef<string | null>(null);
  const imagePathRef = useRef<string | null>(null);
  // Story 13.7 AC #4 + AC #9: persist upload-response fields across retries.
  const attachmentIdRef = useRef<string | null>(null);
  const uploadKindRef = useRef<AttachmentKind | null>(null);
  const uploadMimeRef = useRef<string | null>(null);
  const uploadShaRef = useRef<string | null>(null);
  const uploadSizeRef = useRef<number | null>(null);
  const uploadOriginalFilenameRef = useRef<string | null>(null);
  const batchIdRef = useRef<string | null>(null);
  // Story 13.7 AC #6: AbortController for in-flight upload cancellation.
  const abortControllerRef = useRef<AbortController | null>(null);
  const latestReadRef = useRef(0);
  useEffect(() => () => {
    latestReadRef.current = -1;
  }, []);

  // Review patch (P3): when the user replaces or removes the selected file,
  // all upload-pipeline refs must be cleared and the matching `stagedOpsRef`
  // entries dropped — otherwise a retry-after-partial-failure stages the new
  // file under the OLD upload's attachment_id / kind / path / sha. Source IDs
  // and batch IDs are also cleared so the new file gets a fresh chain.
  const clearUploadRefs = useCallback(() => {
    stagedOpsRef.current.delete('upload');
    stagedOpsRef.current.delete('createAttachment');
    stagedOpsRef.current.delete('createSource');
    stagedOpsRef.current.delete('attachToEntity');
    sourceIdRef.current = null;
    imagePathRef.current = null;
    attachmentIdRef.current = null;
    uploadKindRef.current = null;
    uploadMimeRef.current = null;
    uploadShaRef.current = null;
    uploadSizeRef.current = null;
    uploadOriginalFilenameRef.current = null;
    batchIdRef.current = null;
  }, []);

  const reset = useCallback(() => {
    setStep(1);
    setFile(null);
    setDetectedKind(null);
    setDataUrl(null);
    setTitle('');
    setCollection('');
    setRepo('');
    setKind('parish');
    setEventDate('');
    setCaptured('');
    setCallNumber('');
    setEvStatement('');
    setEvSubjects([focalPersonId]);
    setAddingSubject(false);
    setValidationError(null);
    setSubmitting(false);
    setSubmitError(null);
    setDragOver(false);
    stagedOpsRef.current = new Set();
    clearUploadRefs();
    abortControllerRef.current = null;
  }, [focalPersonId, clearUploadRefs]);

  // Story 13.7 AC #6: closing the modal during an in-flight upload aborts the
  // request. Previously, closing was BLOCKED while `submitting` — that left
  // the user stuck waiting on slow uploads with no escape. The new behavior
  // lets them cancel; the AbortController unwinds the fetch.
  const handleClose = useCallback(() => {
    if (submitting && abortControllerRef.current !== null) {
      abortControllerRef.current.abort();
    }
    reset();
    onClose();
  }, [submitting, reset, onClose]);

  const handleFile = useCallback(
    (next: File | undefined | null) => {
      if (!next) return;
      // Story 13.7 AC #10: per-kind upload cap. Sniff the kind from MIME (or
      // filename extension when MIME is empty), check size against that
      // kind's `KIND_RULES.hard_max`. Server re-enforces; this is fail-fast
      // before bytes go on the wire.
      const nextKind = kindForFile(next);
      const perKindMax = KIND_RULES[nextKind].hard_max;
      if (next.size > perKindMax) {
        // KIND_RULES uses MiB (1024*1024), so display MiB to match the
        // underlying constant (100 MB cap displays as "100 MB", not "105 MB").
        const mb = (perKindMax / (1024 * 1024)).toFixed(0);
        setValidationError(
          `That file is over the ${mb} MB cap for ${KIND_LABEL[nextKind]} uploads. Try compressing or splitting into parts.`,
        );
        // Review patch (P10): clear the input value so re-selecting the same
        // file (after the user shrinks / replaces it) re-fires `onChange`.
        if (inputRef.current) inputRef.current.value = '';
        return;
      }
      setValidationError(null);
      // Review patch (P3): a new file invalidates the previous upload's
      // pipeline. Drop the old refs + stagedOps so Step 1 re-uploads.
      clearUploadRefs();
      setFile(next);
      setDetectedKind(nextKind);
      // Best-effort: prefill title from filename.
      if (!title) {
        const guess = next.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        setTitle(guess.charAt(0).toUpperCase() + guess.slice(1));
      }
      if (nextKind === 'img') {
        const readId = ++latestReadRef.current;
        const reader = new FileReader();
        reader.onload = (e) => {
          if (latestReadRef.current !== readId) return; // stale or unmounted
          const result = e.target?.result;
          if (typeof result === 'string') setDataUrl(result);
        };
        reader.readAsDataURL(next);
      } else {
        setDataUrl(null);
      }
    },
    [title, clearUploadRefs],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragOver(false);
      handleFile(e.dataTransfer.files?.[0]);
    },
    [handleFile],
  );

  const canContinue = title.trim().length > 0;

  async function handleSave() {
    // Review patch (P2): assign the AbortController BEFORE flipping
    // `submitting` so handleClose never observes `submitting === true` with a
    // null controller ref. Trivial reorder; closes the only "tiny" race we
    // could construct between the two setters.
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setSubmitting(true);
    setSubmitError(null);
    try {
      // Story 13.7 AC #4 — mint a stable batch_id at submit start so all
      // chained staged writes share it. Held in a ref for retry idempotency.
      if (batchIdRef.current === null) {
        batchIdRef.current = ulid(); // BATCH_ID_PATTERN accepts any 1-100 alnum
      }
      const batchId = batchIdRef.current;

      // Story 13.7 AC #4 Step 1 — uploadAttachment (binary side-channel; not
      // a staged write but the binary write requires the batch_id so
      // downstream chained staged writes can claim the same batch).
      if (
        file &&
        attachmentIdRef.current === null &&
        !stagedOpsRef.current.has('upload')
      ) {
        const uploadResult = await uploadAttachment(
          file,
          newRequestId(),
          batchId,
          controller.signal,
        );
        attachmentIdRef.current = uploadResult.data.attachment_id;
        uploadKindRef.current = uploadResult.data.kind;
        uploadMimeRef.current = uploadResult.data.mime;
        uploadShaRef.current = uploadResult.data.sha256;
        uploadSizeRef.current = uploadResult.data.size_bytes;
        uploadOriginalFilenameRef.current = uploadResult.data.original_filename;
        imagePathRef.current = uploadResult.data.local_path;
        stagedOpsRef.current.add('upload');
      }

      // Mint S-<ULID> client-side; create_source accepts source_id
      // (Story 12.7 review HIGH patch).
      if (sourceIdRef.current === null) {
        sourceIdRef.current = `S-${ulid()}`;
      }
      const sourceId = sourceIdRef.current;

      // Story 13.7 AC #4 Step 2 — createAttachment (staged write).
      if (
        file &&
        attachmentIdRef.current !== null &&
        !stagedOpsRef.current.has('createAttachment')
      ) {
        await createAttachment(
          {
            attachment_id: attachmentIdRef.current,
            kind: uploadKindRef.current!,
            mime: uploadMimeRef.current!,
            local_path: imagePathRef.current!,
            sha256: uploadShaRef.current!,
            size_bytes: uploadSizeRef.current!,
            ...(uploadOriginalFilenameRef.current !== null
              ? { original_filename: uploadOriginalFilenameRef.current }
              : {}),
            _batch_id: batchId,
          },
          newRequestId(),
          controller.signal,
        );
        stagedOpsRef.current.add('createAttachment');
      }

      // Story 13.7 AC #4 Step 3 — createSource. For img kinds we also set
      // `image_local_path` for back-compat with EvidencePeek's existing
      // reader (Story 14.x migrates EvidencePeek to consume attachments[]).
      // Dual-population triggers a dual-write WARNING (not error) per
      // Story 13.1's dual-write-check; that's accepted during the migration.
      if (!stagedOpsRef.current.has('createSource')) {
        const includeLegacyImagePath =
          uploadKindRef.current === 'img' && imagePathRef.current !== null;
        const sourceArgs: Parameters<typeof createSource>[0] = {
          title: title.trim(),
          source_type: kind,
          source_id: sourceId,
          ...(includeLegacyImagePath
            ? { image_local_path: imagePathRef.current! }
            : {}),
          ...(repo.trim() ? { author: repo.trim() } : {}),
        };
        await createSource(sourceArgs, newRequestId());
        stagedOpsRef.current.add('createSource');
      }

      // Story 13.7 AC #4 Step 4 — attachToEntity binds the Attachment to
      // the Source's attachments[] frontmatter array. Skipped when no
      // file was uploaded (Source-only flow).
      if (
        attachmentIdRef.current !== null &&
        uploadKindRef.current !== null &&
        !stagedOpsRef.current.has('attachToEntity')
      ) {
        await attachToEntity(
          {
            target_entity: sourceId,
            attachment_id: attachmentIdRef.current,
            role: ROLE_FOR_SOURCE[uploadKindRef.current],
            _batch_id: batchId,
          },
          newRequestId(),
          controller.signal,
        );
        stagedOpsRef.current.add('attachToEntity');
      }

      // Step 5 (existing) — optional createEvidence. Not part of the
      // chained pipeline; uses its own request_id and no batch_id.
      if (evStatement.trim().length > 0 && !stagedOpsRef.current.has('createEvidence')) {
        await createEvidence(
          {
            target_source_id: sourceId,
            statement: evStatement.trim(),
            subject_refs: evSubjects,
            surety: 'medium',
          },
          newRequestId(),
        );
        stagedOpsRef.current.add('createEvidence');
      }
      invalidatePersonQueries(queryClient, focalPersonId);
      void queryClient.invalidateQueries({
        queryKey: ['person-backlinks', focalPersonId],
      });
      void queryClient.invalidateQueries({
        queryKey: ['staged-writes', 'by-target', focalPersonId, 'proposed'],
      });
      reset();
      onClose();
    } catch (err) {
      // Story 13.7 AC #6: if the upload/chain was aborted (typically via
      // handleClose), swallow the rejection silently. Detect by either error
      // name OR the controller's `signal.aborted` flag — `apiPost` may wrap
      // the native AbortError in an `ApiError`, so a `DOMException` check
      // alone is too narrow (review patch P6). Either way, reset `submitting`
      // explicitly so the modal isn't stuck spinning if the abort came from
      // somewhere other than handleClose (e.g., a programmatic cancel)
      // (review patch P4).
      const isAbort =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      if (isAbort) {
        setSubmitting(false);
        return;
      }
      setSubmitError(err);
      setSubmitting(false);
    }
  }

  const sizeKB = file ? Math.round(file.size / 1024) : 0;

  return (
    <ModalShell
      open={open}
      onClose={handleClose}
      overline="Add source"
      title="Cite a new piece of evidence"
      subtitle="Sources are the foundation of every claim. Upload the original (scan, PDF, photo), tell Rootline what it is, and optionally extract a first evidence statement linking it to people."
      testId="source-upload-modal"
      maxWidth="lg"
      footer={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ flex: 1, color: 'var(--fg-3)', fontSize: 12 }}>
            added by you · will join {focalPersonName ?? 'this person'}&apos;s source list
          </Box>
          {step === 2 && (
            <Button
              onClick={() => setStep(1)}
              disabled={submitting}
              data-testid="source-upload-back"
            >
              ← Back
            </Button>
          )}
          {/* Review patch (P6 sibling): Cancel is intentionally NOT disabled
              during submit. handleClose aborts the in-flight upload via the
              AbortController so the user can escape a slow multi-format
              upload (audio / video / large PDF) without being blocked. */}
          <Button onClick={handleClose} data-testid="source-upload-cancel">
            Cancel
          </Button>
          {step === 1 ? (
            <Button
              variant="contained"
              onClick={() => setStep(2)}
              disabled={!canContinue}
              endIcon={<Icon name="arrow_forward" />}
              data-testid="source-upload-continue"
              sx={{
                backgroundColor: 'var(--primary-40)',
                '&:hover': { backgroundColor: 'var(--primary-30)' },
              }}
            >
              Continue
            </Button>
          ) : (
            <Button
              variant="contained"
              startIcon={<Icon name="check" />}
              onClick={() => void handleSave()}
              disabled={submitting}
              data-testid="source-upload-save"
              sx={{
                backgroundColor: 'var(--primary-40)',
                '&:hover': { backgroundColor: 'var(--primary-30)' },
              }}
            >
              {submitting
                ? 'Saving…'
                : evStatement.trim().length > 0
                  ? 'Save source & evidence'
                  : 'Save source'}
            </Button>
          )}
        </Box>
      }
    >
      {/* Stepper */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          mb: 1,
        }}
        data-testid="source-upload-stepper"
      >
        <StepperPill
          n={1}
          label="Upload & classify"
          active={step === 1}
          done={step > 1}
          onClick={() => setStep(1)}
        />
        <Box sx={{ flex: 0, width: 24, height: 1, backgroundColor: 'var(--border-1)' }} />
        <StepperPill
          n={2}
          label="First evidence"
          optional
          active={step === 2}
          done={false}
          onClick={() => canContinue && setStep(2)}
          disabled={!canContinue}
        />
      </Box>

      {step === 1 ? (
        <>
          {/* File zone */}
          {!file ? (
            <Box
              data-testid="source-upload-dropzone"
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
              sx={{
                border: `2px dashed ${dragOver ? 'var(--primary-40)' : 'var(--border-2, var(--border-1))'}`,
                borderRadius: 'var(--radius-lg, 16px)',
                backgroundColor: dragOver ? 'var(--primary-95)' : 'var(--neutral-99)',
                p: 4,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 1,
                textAlign: 'center',
                cursor: 'pointer',
              }}
            >
              <Box sx={{ color: 'var(--primary-40)', fontSize: 28, display: 'inline-flex' }}>
                <Icon name="upload_file" />
              </Box>
              <Typography variant="body1" sx={{ fontWeight: 600 }}>
                Drop the source here
              </Typography>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                or
              </Typography>
              <Button variant="outlined" startIcon={<Icon name="folder_open" />}>
                Choose a file
              </Button>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)', fontSize: 11 }}>
                Images, PDFs, audio, video, transcripts, GEDCOM · per-kind size caps · multi-page scans welcome
              </Typography>
            </Box>
          ) : (
            <Box
              data-testid="source-upload-file-row"
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1.5,
                p: 1.5,
                backgroundColor: 'var(--neutral-99)',
                border: '1px solid var(--border-1)',
                borderRadius: 'var(--radius-md, 12px)',
              }}
            >
              <Box
                sx={{
                  width: 48,
                  height: 48,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: 'var(--primary-95)',
                  borderRadius: 'var(--radius-sm, 8px)',
                  color: 'var(--primary-30)',
                  overflow: 'hidden',
                }}
              >
                {dataUrl ? (
                  <Box
                    component="img"
                    src={dataUrl}
                    alt=""
                    sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  // Story 13.7 AC #2: non-image preview icon picked from the
                  // detected AttachmentKind (PDF → picture_as_pdf, audio →
                  // audiotrack, …). `detectedKind` is set during handleFile
                  // (review patch P4 — cached in state instead of recomputing).
                  <Icon name={ICON_FOR_KIND[detectedKind ?? 'bin']} />
                )}
              </Box>
              <Box
                sx={{ flex: 1, minWidth: 0 }}
                data-testid="source-upload-file-preview"
                data-kind={detectedKind ?? 'bin'}
              >
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {file.name}
                </Typography>
                <Typography
                  variant="caption"
                  sx={{ color: 'var(--fg-3)', fontFamily: 'var(--font-mono)' }}
                >
                  {sizeKB.toLocaleString()} KB · {KIND_LABEL[detectedKind ?? 'bin']}
                  {file.type ? ` · ${file.type}` : ''}
                </Typography>
              </Box>
              <Button
                size="small"
                onClick={() => inputRef.current?.click()}
                startIcon={<Icon name="restart_alt" />}
              >
                Replace
              </Button>
              <IconButton
                size="small"
                onClick={() => {
                  // Review patch (P3 + P10): wipe upload-pipeline refs AND
                  // clear the input value so re-selecting the same file
                  // fires a fresh `onChange` event.
                  setFile(null);
                  setDetectedKind(null);
                  setDataUrl(null);
                  setValidationError(null);
                  clearUploadRefs();
                  if (inputRef.current) inputRef.current.value = '';
                }}
                aria-label="Remove file"
              >
                <Icon name="close" />
              </IconButton>
            </Box>
          )}
          {/* Story 14.1 AC #9: when the user picks a PDF, render an inline
              preview of the first page client-side (URL.createObjectURL — no
              server round-trip needed; they haven't clicked Save yet). The
              picture_as_pdf icon in the file-row above remains as the
              compact visual cue; the full preview lives here. */}
          {file && detectedKind === 'doc' && (
            <PDFViewer file={file} initialZoom="fit-width" maxHeight={360} />
          )}
          {validationError && (
            <Alert severity="error" data-testid="source-upload-validation-error">
              {validationError}
            </Alert>
          )}

          {/* Kind picker */}
          <Box>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mb: 1 }}>
              Source type
            </Typography>
            <Box
              data-testid="source-upload-kinds"
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 1,
              }}
            >
              {SOURCE_KINDS.map((k) => {
                const isActive = kind === k.id;
                return (
                  <Box
                    key={k.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setKind(k.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') setKind(k.id);
                    }}
                    data-testid={`source-kind-${k.id}`}
                    data-active={isActive ? 'true' : undefined}
                    aria-pressed={isActive}
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1,
                      px: 1.5,
                      py: 1,
                      borderRadius: 'var(--radius-sm, 8px)',
                      border: '1px solid var(--border-1)',
                      backgroundColor: isActive ? 'var(--primary-95)' : 'var(--neutral-99)',
                      color: isActive ? 'var(--primary-30)' : 'var(--fg-2)',
                      cursor: 'pointer',
                      fontSize: 13,
                      fontWeight: isActive ? 600 : 500,
                      transition: 'all 120ms ease',
                    }}
                  >
                    <Icon name={k.icon} />
                    {k.label}
                  </Box>
                );
              })}
            </Box>
          </Box>

          {/* Classify fields */}
          <TextField
            label="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder='e.g. "Massachusetts Marriage Records, 1916"'
            helperText="how Rootline will list it"
            required
            size="small"
            fullWidth
          />
          <Box sx={{ display: 'flex', gap: 1.5 }}>
            <TextField
              label="Collection"
              value={collection}
              onChange={(e) => setCollection(e.target.value)}
              placeholder='e.g. "Massachusetts Vital Records"'
              size="small"
              fullWidth
            />
            <TextField
              label="Repository / archive"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder='e.g. "Massachusetts State Archives"'
              size="small"
              fullWidth
            />
          </Box>
          <Box sx={{ display: 'flex', gap: 1.5 }}>
            <TextField
              label="Date of the event"
              value={eventDate}
              onChange={(e) => setEventDate(e.target.value)}
              placeholder="YYYY or YYYY-MM-DD"
              size="small"
              fullWidth
            />
            <TextField
              label="Date captured / filed"
              value={captured}
              onChange={(e) => setCaptured(e.target.value)}
              placeholder="YYYY or YYYY-MM-DD"
              size="small"
              fullWidth
            />
          </Box>
          <TextField
            label="Call number / accession"
            value={callNumber}
            onChange={(e) => setCallNumber(e.target.value)}
            placeholder='e.g. "Vol. 5, p. 412"'
            helperText="optional — how it's filed in the archive"
            size="small"
            fullWidth
          />
        </>
      ) : (
        <>
          {/* Step 2 intro */}
          <Box
            sx={{
              display: 'flex',
              gap: 1,
              p: 1.5,
              backgroundColor: 'var(--secondary-95)',
              borderRadius: 'var(--radius-sm, 8px)',
            }}
          >
            <Box sx={{ color: 'var(--secondary-30)', display: 'inline-flex' }}>
              <Icon name="format_quote" />
            </Box>
            <Box sx={{ fontSize: 12, color: 'var(--fg-2)' }}>
              <Box component="b" sx={{ display: 'block', color: 'var(--fg-1)' }}>
                Evidence is the claim &ldquo;as observed in&rdquo; the source.
              </Box>
              Add one short, faithful transcription. Surety stays inherent — you can
              add the Conclusion (your interpretation) later.
            </Box>
          </Box>

          {/* Preview (image only) */}
          {dataUrl && (
            <Box data-testid="source-upload-step2-preview" sx={{ display: 'flex', gap: 1.5 }}>
              <Box
                component="img"
                src={dataUrl}
                alt={file?.name ?? ''}
                sx={{
                  width: 120,
                  height: 120,
                  objectFit: 'cover',
                  borderRadius: 'var(--radius-md, 8px)',
                  border: '1px solid var(--border-1)',
                }}
              />
              <Box
                sx={{
                  flex: 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.75,
                  px: 1.5,
                  py: 1,
                  border: '1px dashed var(--border-2, var(--border-1))',
                  borderRadius: 'var(--radius-sm, 8px)',
                  color: 'var(--fg-3)',
                  fontSize: 12,
                  fontStyle: 'italic',
                }}
              >
                <Icon name="crop_free" />
                Click an area later to anchor this evidence to a region (future)
              </Box>
            </Box>
          )}

          <TextField
            label="Evidence statement"
            value={evStatement}
            onChange={(e) => setEvStatement(e.target.value)}
            multiline
            minRows={4}
            placeholder={'e.g. "Margaret Walsh, daughter of Daniel Walsh and Brigid née O\'Donovan, baptised 19 March 1894…"'}
            helperText="transcribe verbatim — Rootline keeps both the literal and your normalized interpretation"
            size="small"
            fullWidth
            slotProps={{ htmlInput: { 'data-testid': 'source-upload-statement' } }}
          />

          {/* Subjects */}
          <Box>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mb: 1 }}>
              People this evidence concerns
            </Typography>
            <Box
              data-testid="source-upload-subjects"
              sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}
            >
              {evSubjects.map((sid) => (
                <SubjectChip
                  key={sid}
                  personId={sid}
                  onRemove={() => setEvSubjects(evSubjects.filter((s) => s !== sid))}
                />
              ))}
              {!addingSubject ? (
                <Button
                  size="small"
                  startIcon={<Icon name="add" />}
                  onClick={() => setAddingSubject(true)}
                  data-testid="source-upload-tag-person"
                >
                  Tag a person
                </Button>
              ) : (
                <Box sx={{ minWidth: 240 }}>
                  <PersonPicker
                    value={null}
                    exclude={evSubjects}
                    onChange={(id) => {
                      if (id !== null && !evSubjects.includes(id)) {
                        setEvSubjects([...evSubjects, id]);
                      }
                      setAddingSubject(false);
                    }}
                  />
                </Box>
              )}
            </Box>
          </Box>

          <Box
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.75,
              p: 1,
              color: 'var(--fg-3)',
              fontSize: 12,
              fontStyle: 'italic',
            }}
          >
            <Icon name="tips_and_updates" />
            Skip this step and Rootline will add the source unanchored — you can
            extract evidence statements any time from the Evidence tab.
          </Box>

          {submitError != null && (
            <Box data-testid="source-upload-submit-error">
              <ProblemDetailsDisplay error={submitError} />
            </Box>
          )}
        </>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTR}
        style={{ display: 'none' }}
        data-testid="source-upload-file-input"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
    </ModalShell>
  );
}

function StepperPill({
  n,
  label,
  active,
  done,
  optional,
  onClick,
  disabled,
}: {
  n: number;
  label: string;
  active: boolean;
  done: boolean;
  optional?: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Box
      role="button"
      tabIndex={disabled ? -1 : 0}
      onClick={() => {
        if (!disabled) onClick();
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'Enter' || e.key === ' ') onClick();
      }}
      data-testid={`source-upload-step-${n}`}
      data-active={active ? 'true' : undefined}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        px: 1.5,
        py: 0.75,
        borderRadius: 999,
        backgroundColor: active ? 'var(--primary-95)' : 'transparent',
        color: active ? 'var(--primary-30)' : done ? 'var(--fg-2)' : 'var(--fg-3)',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        fontSize: 13,
        fontWeight: 600,
      }}
    >
      <Box
        component="span"
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 22,
          height: 22,
          borderRadius: '50%',
          backgroundColor: active
            ? 'var(--primary-40)'
            : done
              ? 'var(--primary-60)'
              : 'var(--neutral-90)',
          color: active || done ? '#fff' : 'var(--fg-3)',
          fontSize: 11,
        }}
      >
        {done ? '✓' : n}
      </Box>
      {label}
      {optional && (
        <Box component="span" sx={{ fontSize: 11, color: 'var(--fg-3)', fontWeight: 400 }}>
          optional
        </Box>
      )}
    </Box>
  );
}

function SubjectChip({
  personId,
  onRemove,
}: {
  personId: string;
  onRemove: () => void;
}) {
  const name = usePersonName(personId);
  const label = name ?? personId;
  const initial = (name ?? personId).charAt(0).toUpperCase();
  return (
    <Box
      data-testid={`source-upload-subject-${personId.slice(0, 12)}`}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        px: 1,
        py: 0.25,
        borderRadius: 999,
        backgroundColor: 'var(--primary-95)',
        color: 'var(--primary-30)',
        fontSize: 12,
        fontWeight: 500,
      }}
    >
      <Avatar
        sx={{
          width: 20,
          height: 20,
          fontSize: 10,
          bgcolor: 'var(--primary-90)',
          color: 'var(--primary-30)',
        }}
      >
        {initial}
      </Avatar>
      {label}
      <IconButton
        size="small"
        onClick={onRemove}
        aria-label={`Remove ${label}`}
        sx={{ p: 0.25, color: 'inherit' }}
      >
        <Icon name="close" />
      </IconButton>
    </Box>
  );
}
