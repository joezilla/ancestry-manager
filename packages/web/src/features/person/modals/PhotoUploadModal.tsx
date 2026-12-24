import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  TextField,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import {
  attachPortraitToPerson,
  attachToEntity,
  createAttachment,
  createAttachmentFieldsFromUpload,
  getAttachmentEntity,
  getPersonById,
  isBlobUpload,
  uploadAttachment,
  type UploadAttachmentResponse,
} from '../../../api/entities';
import { newRequestId } from '../../../api';
import { Icon, ProblemDetailsDisplay } from '../../../ui';
import { invalidatePersonQueries } from '../person-query-keys';
import { ModalShell } from './ModalShell';

/**
 * Story 12.7 AC1 — `<PhotoUploadModal>`: drag-drop or browse a portrait
 * photo, validate MIME + ≤25 MB client-side, optionally fire
 * `attach_portrait_to_person` after `upload_attachment`.
 *
 * Two body states:
 *   - drop-zone (no file) — drag/drop OR click-to-browse with 3 tips.
 *   - preview (file loaded) — image preview + caption + year + optional
 *     link-to-source dropdown (deferred for v0.5 polish) + "Use as
 *     primary portrait" checkbox (default checked).
 *
 * Save flow:
 *   1. `uploadAttachment(file)` → returns `{image_local_path}`.
 *   2. If primary checked: `attachPortraitToPerson({person_id, attachment_id: basename(image_local_path)})`.
 *      NOTE: `attachment_id` is the relative BASENAME, not the full path
 *      (Pitfall 1 in spec).
 *   3. Invalidate `['person', id]` + `['staged-writes', 'by-target', id, 'proposed']`.
 *   4. Close.
 */

const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
// Review patch (MED-P13): restrict MIME accept to the set the server
// allows on apply (jpg/png/heic/tiff). Image/* was too permissive; webp,
// gif, svg etc. would pass client validation but fail at apply time.
const ALLOWED_PHOTO_MIME = /^image\/(jpeg|png|heic|heif|tiff)$/i;
const ACCEPT_ATTR = 'image/jpeg,image/png,image/heic,image/heif,image/tiff';

export interface PhotoUploadModalProps {
  open: boolean;
  onClose: () => void;
  focalPersonId: string;
  focalPersonName?: string | null;
}

export function PhotoUploadModal({
  open,
  onClose,
  focalPersonId,
  focalPersonName,
}: PhotoUploadModalProps) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [year, setYear] = useState('');
  const [primary, setPrimary] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);

  // Review patch (HIGH-P5): idempotency tracking. Persist uploaded
  // imagePath + per-op success across retries so a partial-failure
  // retry doesn't re-upload or re-attach.
  const stagedOpsRef = useRef<Set<string>>(new Set());
  const imagePathRef = useRef<string | null>(null);
  // Story 26.4b — a blob upload has no path: keep the whole response for retries.
  const uploadRef = useRef<UploadAttachmentResponse | null>(null);
  // Review patch (MED-P12): FileReader cleanup guard.
  const latestReadRef = useRef(0);
  useEffect(() => () => {
    latestReadRef.current = -1;
  }, []);

  const reset = useCallback(() => {
    setFile(null);
    setDataUrl(null);
    setCaption('');
    setYear('');
    setPrimary(true);
    setDragOver(false);
    setValidationError(null);
    setSubmitting(false);
    setSubmitError(null);
    stagedOpsRef.current = new Set();
    imagePathRef.current = null;
    uploadRef.current = null;
  }, []);

  const handleClose = useCallback(() => {
    if (submitting) return;
    reset();
    onClose();
  }, [submitting, reset, onClose]);

  const handleFile = useCallback((next: File | undefined | null) => {
    if (!next) return;
    if (!ALLOWED_PHOTO_MIME.test(next.type)) {
      // Review patch (MED-P18): clear previous file + preview on
      // validation failure so the user doesn't see stale-preview-plus-
      // error confusion when replacing a good file with a bad one.
      setFile(null);
      setDataUrl(null);
      setValidationError("That doesn't look like an image. Try JPG, PNG, HEIC, or TIFF.");
      return;
    }
    if (next.size > MAX_PHOTO_BYTES) {
      setFile(null);
      setDataUrl(null);
      setValidationError('That file is over 25 MB. Try compressing it first.');
      return;
    }
    setValidationError(null);
    setFile(next);
    setDataUrl(null);
    const readId = ++latestReadRef.current;
    const reader = new FileReader();
    reader.onload = (e) => {
      if (latestReadRef.current !== readId) return; // stale or unmounted
      const result = e.target?.result;
      if (typeof result === 'string') setDataUrl(result);
    };
    reader.readAsDataURL(next);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragOver(false);
      handleFile(e.dataTransfer.files?.[0]);
    },
    [handleFile],
  );

  async function handleSave() {
    if (!file) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      // Review patch (HIGH-P5): persist imagePath across retries.
      if (imagePathRef.current === null && !stagedOpsRef.current.has('upload')) {
        const uploadResult = await uploadAttachment(file, newRequestId());
        // Story 13.3: prefer canonical `local_path` over the optional
        // back-compat `image_local_path` alias.
        uploadRef.current = uploadResult.data;
        imagePathRef.current = uploadResult.data.local_path ?? null;
        stagedOpsRef.current.add('upload');
      }
      const up = uploadRef.current;
      if (up && isBlobUpload(up)) {
        // Story 26.4b — a blob image has no file under attachments/img/ for the
        // filename portrait: create its record and add it to the person — as the
        // portrait when "primary" is ticked (the server demotes the old portrait
        // and clears an older filename one), else to the gallery ("Save to
        // gallery"; without a record the blob would be cleaned up as unused).
        // Applied at once. A retried step whose effect already landed (a lost
        // response) is detected and skipped instead of failing for ever.
        if (!stagedOpsRef.current.has('create')) {
          try {
            await createAttachment({ ...createAttachmentFieldsFromUpload(up), original_filename: up.original_filename, direct_execute: true }, newRequestId());
          } catch (err) {
            const exists = await getAttachmentEntity(up.attachment_id).then(() => true, () => false);
            if (!exists) throw err;
          }
          stagedOpsRef.current.add('create');
        }
        if (!stagedOpsRef.current.has('attach')) {
          try {
            await attachToEntity({ target_entity: focalPersonId, attachment_id: up.attachment_id, role: primary ? 'portrait' : 'other', direct_execute: true }, newRequestId());
          } catch (err) {
            const attached = await getPersonById(focalPersonId).then(
              (r) => (r.data.frontmatter.attachments ?? []).some((a) => a.attachment_id === up.attachment_id),
              () => false,
            );
            if (!attached) throw err;
          }
          stagedOpsRef.current.add('attach');
        }
      } else if (primary && !stagedOpsRef.current.has('attach')) {
        const imagePath = imagePathRef.current!;
        const attachmentId = imagePath.split('/').pop() ?? imagePath;
        // Story 12.7 portrait-fix: direct_execute=true so the portrait
        // appears immediately on the page (no review-queue round-trip).
        await attachPortraitToPerson(
          {
            person_id: focalPersonId,
            attachment_id: attachmentId,
            direct_execute: true,
          },
          newRequestId(),
        );
        stagedOpsRef.current.add('attach');
      }
      invalidatePersonQueries(queryClient, focalPersonId);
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

  const headerTitle = file
    ? 'Confirm new photo'
    : `A photo of ${focalPersonName ?? 'this person'}`;

  const sizeKB = file ? Math.round(file.size / 1024) : 0;

  return (
    <ModalShell
      open={open}
      onClose={handleClose}
      overline="Portrait"
      title={headerTitle}
      subtitle="Portraits appear on the tree node, profile header, and family cards. You can replace it later — every version is kept in history."
      testId="photo-upload-modal"
      footer={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ flex: 1, display: 'inline-flex', alignItems: 'center', gap: 0.75, color: 'var(--fg-3)', fontSize: 12 }}>
            <Icon name="shield" />
            Stored privately · only visible to your tree&apos;s collaborators
          </Box>
          <Button onClick={handleClose} disabled={submitting} data-testid="photo-upload-cancel">
            Cancel
          </Button>
          <Button
            variant="contained"
            startIcon={<Icon name="check" />}
            onClick={() => void handleSave()}
            disabled={!file || submitting}
            data-testid="photo-upload-save"
            sx={{
              backgroundColor: 'var(--primary-40)',
              '&:hover': { backgroundColor: 'var(--primary-30)' },
            }}
          >
            {submitting
              ? 'Saving…'
              : primary
                ? 'Set as primary'
                : 'Save to gallery'}
          </Button>
        </Box>
      }
    >
      {!file ? (
        <>
          <Box
            data-testid="photo-upload-dropzone"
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
              p: 5,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 1.5,
              textAlign: 'center',
              cursor: 'pointer',
              transition: 'all 120ms ease',
              '&:focus-visible': {
                outline: '2px solid var(--primary-40)',
                outlineOffset: '2px',
              },
            }}
          >
            <Box
              component="span"
              sx={{
                color: 'var(--primary-40)',
                fontSize: 32,
                display: 'inline-flex',
              }}
            >
              <Icon name="cloud_upload" />
            </Box>
            <Typography variant="body1" sx={{ fontWeight: 600, color: 'var(--fg-1)' }}>
              Drag a photo here
            </Typography>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
              or
            </Typography>
            <Button variant="outlined" startIcon={<Icon name="folder_open" />}>
              Choose a file
            </Button>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)', fontSize: 11 }}>
              JPG, PNG, HEIC, TIFF · up to 25 MB · scans welcome
            </Typography>
          </Box>
          {validationError && (
            <Alert severity="error" data-testid="photo-upload-validation-error">
              {validationError}
            </Alert>
          )}
        </>
      ) : (
        <>
          {/* Stage: preview + how-it-will-appear mocks */}
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: '2fr 3fr' },
              gap: 2,
              alignItems: 'flex-start',
            }}
          >
            <Box sx={{ position: 'relative' }}>
              {dataUrl && (
                // eslint-disable-next-line jsx-a11y/img-redundant-alt
                <Box
                  component="img"
                  src={dataUrl}
                  alt="Preview"
                  data-testid="photo-upload-preview"
                  sx={{
                    width: '100%',
                    aspectRatio: '1 / 1',
                    objectFit: 'cover',
                    borderRadius: 'var(--radius-md, 12px)',
                    border: '1px solid var(--border-1)',
                  }}
                />
              )}
              <Button
                size="small"
                onClick={() => {
                  // Review patch (LOW-P26): clear stale validation error
                  // when user explicitly initiates a replace.
                  setValidationError(null);
                  inputRef.current?.click();
                }}
                startIcon={<Icon name="restart_alt" />}
                sx={{ mt: 1 }}
              >
                Replace
              </Button>
            </Box>
            <Box>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mb: 1 }}>
                How it will appear
              </Typography>
              <Box
                data-testid="photo-upload-mocks"
                sx={{ display: 'flex', gap: 2, alignItems: 'flex-end' }}
              >
                <Box sx={{ textAlign: 'center' }}>
                  {dataUrl && (
                    <Box
                      component="img"
                      src={dataUrl}
                      alt=""
                      sx={{
                        width: 48,
                        height: 48,
                        objectFit: 'cover',
                        borderRadius: 'var(--radius-sm, 6px)',
                      }}
                    />
                  )}
                  <Typography variant="caption" sx={{ display: 'block', color: 'var(--fg-3)', mt: 0.5 }}>
                    Tree node
                  </Typography>
                </Box>
                <Box sx={{ textAlign: 'center' }}>
                  {dataUrl && (
                    <Avatar
                      src={dataUrl}
                      sx={{ width: 64, height: 64, mx: 'auto' }}
                    />
                  )}
                  <Typography variant="caption" sx={{ display: 'block', color: 'var(--fg-3)', mt: 0.5 }}>
                    Profile header
                  </Typography>
                </Box>
                <Box sx={{ textAlign: 'center' }}>
                  {dataUrl && (
                    <Avatar
                      src={dataUrl}
                      sx={{ width: 28, height: 28, mx: 'auto' }}
                    />
                  )}
                  <Typography variant="caption" sx={{ display: 'block', color: 'var(--fg-3)', mt: 0.5 }}>
                    Avatar / list
                  </Typography>
                </Box>
              </Box>
            </Box>
          </Box>

          {/* Caption + Year */}
          <Box sx={{ display: 'flex', gap: 1.5 }}>
            <TextField
              label="Caption"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="e.g. Tintype portrait, Skibbereen"
              size="small"
              sx={{ flex: 2 }}
            />
            <TextField
              label="Year taken"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              placeholder="e.g. c. 1912"
              size="small"
              sx={{ flex: 1 }}
            />
          </Box>

          {/* Primary toggle */}
          <FormControlLabel
            control={
              <Checkbox
                checked={primary}
                onChange={(e) => setPrimary(e.target.checked)}
                data-testid="photo-upload-primary"
              />
            }
            label={
              <Box>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  Use as primary portrait
                </Typography>
                <Typography variant="caption" sx={{ color: 'var(--fg-2)' }}>
                  Shows on the tree, profile header, and family cards. Existing
                  portrait moves to the gallery.
                </Typography>
              </Box>
            }
            sx={{ alignItems: 'flex-start', m: 0 }}
          />

          {/* File info chip */}
          <Box
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 1,
              px: 1.5,
              py: 0.75,
              backgroundColor: 'var(--neutral-94)',
              borderRadius: 'var(--radius-sm, 8px)',
              fontSize: 12,
              color: 'var(--fg-2)',
            }}
          >
            <Icon name="image" />
            <Box component="span" sx={{ flex: 1 }}>
              {file.name}
            </Box>
            <Box component="span" sx={{ fontFamily: 'var(--font-mono)', color: 'var(--fg-3)' }}>
              {sizeKB.toLocaleString()} KB
            </Box>
          </Box>

          {submitError != null && (
            <Box data-testid="photo-upload-submit-error">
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
        data-testid="photo-upload-file-input"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
    </ModalShell>
  );
}
