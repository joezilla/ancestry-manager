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
import {
  createEvidence,
  createSource,
  uploadAttachment,
} from '../../../api/entities';
import { newRequestId } from '../../../api';
import { Icon, PersonPicker, ProblemDetailsDisplay } from '../../../ui';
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

const MAX_SOURCE_BYTES = 50 * 1024 * 1024;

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
  const stagedOpsRef = useRef<Set<string>>(new Set());
  const sourceIdRef = useRef<string | null>(null);
  const imagePathRef = useRef<string | null>(null);
  const latestReadRef = useRef(0);
  useEffect(() => () => {
    latestReadRef.current = -1;
  }, []);

  const reset = useCallback(() => {
    setStep(1);
    setFile(null);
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
    sourceIdRef.current = null;
    imagePathRef.current = null;
  }, [focalPersonId]);

  const handleClose = useCallback(() => {
    if (submitting) return;
    reset();
    onClose();
  }, [submitting, reset, onClose]);

  const handleFile = useCallback(
    (next: File | undefined | null) => {
      if (!next) return;
      if (next.size > MAX_SOURCE_BYTES) {
        setValidationError(
          'That file is over 50 MB. Try compressing or splitting into parts.',
        );
        return;
      }
      setValidationError(null);
      setFile(next);
      // Best-effort: prefill title from filename.
      if (!title) {
        const guess = next.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        setTitle(guess.charAt(0).toUpperCase() + guess.slice(1));
      }
      if (next.type.startsWith('image/')) {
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
    [title],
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
    setSubmitting(true);
    setSubmitError(null);
    try {
      // Review patch (HIGH-P5/P6): persist imagePath + sourceId across
      // retries; skip already-staged ops.
      if (file && imagePathRef.current === null && !stagedOpsRef.current.has('upload')) {
        const uploadResult = await uploadAttachment(file, newRequestId());
        imagePathRef.current = uploadResult.data.image_local_path;
        stagedOpsRef.current.add('upload');
      }
      if (sourceIdRef.current === null) {
        // Mint S-<ULID> client-side; create_source now accepts source_id
        // (Story 12.7 review HIGH patch — extends entities.ts +
        // create-source.ts server-side). The chained createEvidence's
        // target_source_id references this same id, fixing the orphan
        // evidence Pitfall 5 in spec.
        sourceIdRef.current = `S-${ulid()}`;
      }
      const sourceId = sourceIdRef.current;
      if (!stagedOpsRef.current.has('createSource')) {
        const sourceArgs: Parameters<typeof createSource>[0] = {
          title: title.trim(),
          source_type: kind,
          source_id: sourceId,
          ...(imagePathRef.current !== null ? { image_local_path: imagePathRef.current } : {}),
          ...(repo.trim() ? { author: repo.trim() } : {}),
        };
        await createSource(sourceArgs, newRequestId());
        stagedOpsRef.current.add('createSource');
      }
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
          <Button
            onClick={handleClose}
            disabled={submitting}
            data-testid="source-upload-cancel"
          >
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
                JPG, PNG, PDF, TIFF · up to 50 MB · multi-page scans welcome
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
                  <Icon
                    name={file.type.includes('pdf') ? 'picture_as_pdf' : 'description'}
                  />
                )}
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {file.name}
                </Typography>
                <Typography
                  variant="caption"
                  sx={{ color: 'var(--fg-3)', fontFamily: 'var(--font-mono)' }}
                >
                  {sizeKB.toLocaleString()} KB · {file.type || 'unknown'}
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
                  setFile(null);
                  setDataUrl(null);
                }}
                aria-label="Remove file"
              >
                <Icon name="close" />
              </IconButton>
            </Box>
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
        accept="image/*,application/pdf,.tiff"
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
