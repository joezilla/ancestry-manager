import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { ulid } from 'ulid';
import {
  attachToEntity,
  createArtifact,
  createAttachment,
  updateArtifactMetadata,
  uploadAttachment,
  type AttachmentRole,
} from '../../../api/entities';
import { newRequestId } from '../../../api';
import { Icon, PersonPicker, ProblemDetailsDisplay } from '../../../ui';
import { invalidatePersonQueries } from '../person-query-keys';
import type { AcquisitionMethod, AcquisitionRecord, CustodyChainEntry } from '../types';
import { ModalShell } from './ModalShell';
import { KIND_RULES, type AttachmentKind } from './attachment-rules';
import {
  ACCEPT_ATTR,
  ICON_FOR_KIND,
  KIND_LABEL,
  kindForFile,
} from './upload-helpers';

// Story 14.5 — role assigned by attach_to_entity for an Artifact target,
// keyed by the detected file kind. Review patch (CRITICAL #2): Artifact
// targets allow ONLY {primary_scan, supporting_scan, other} per the server's
// ROLES_BY_TARGET_TYPE.artifact set in attach-to-entity.ts:90. Source
// targets allow the broader audio_clip/video_clip/transcript/gedcom_export
// roles, but Artifacts are scoped tighter. Mapping non-{img,doc} kinds to
// 'other' so the chained pipeline doesn't fail at Step 6.
//
// Sentinel type `ArtifactAllowedRole` is a compile-time guard — if anyone
// adds a kind whose role drifts outside the server's Artifact allowlist,
// the `satisfies` clause fails at typecheck.
type ArtifactAllowedRole = Extract<AttachmentRole, 'primary_scan' | 'supporting_scan' | 'other'>;
const ROLE_FOR_ARTIFACT = {
  img: 'primary_scan',
  doc: 'supporting_scan',
  audio: 'other',
  video: 'other',
  text: 'other',
  gedcom: 'other',
  bin: 'other',
} as const satisfies Record<AttachmentKind, ArtifactAllowedRole>;

/**
 * Story 12.7 AC3 — `<ArtifactUploadModal>`: single-step person-centric
 * heirloom-creation modal with custody chain pre-seeded around the focal
 * person.
 *
 * Layout:
 *   - Top: 200×200 dropzone (tinted by kind) + identity column (title +
 *     9-tile kind picker).
 *   - Middle: description + inscription.
 *   - Custody chain: 3-node vertical timeline:
 *       1. Origin: year + From (PersonPicker, excludes focal) + How
 *          (inherited/gifted/bought/made/unknown).
 *       2. Margaret's hold span: auto-rendered (focal-person avatar +
 *          span derived from origin → currentlyHeld/passed_year).
 *       3. Destination: 2-tile toggle. On "Passed on": year + To
 *          (PersonPicker, "You" sentinel becomes focalPersonId on save).
 *
 * Save flow:
 *   1. If photo present: `uploadAttachment(file)`.
 *   2. `createArtifact({display_name, description, current_custodian_id,
 *      artifact_type, artifact_id: ulid('A-')})`.
 *   3. `updateArtifactMetadata({artifact_id, frontmatter: {acquisition_records,
 *      custody_chain, attachment_id?}})`.
 *   Pitfall 6: v0.5 `create_artifact` doesn't accept `attachment_id`, so
 *   the photo path is set via the follow-up `updateArtifactMetadata` call.
 */

interface ArtifactKindOption {
  id: string;
  label: string;
  icon: string;
  tint: 'primary' | 'secondary' | 'tertiary' | 'neutral';
}

const ARTIFACT_KINDS: ReadonlyArray<ArtifactKindOption> = [
  { id: 'book', label: 'Book / bible', icon: 'menu_book', tint: 'primary' },
  { id: 'photo', label: 'Photo / image', icon: 'photo_camera', tint: 'tertiary' },
  { id: 'jewelry', label: 'Jewelry', icon: 'circle', tint: 'secondary' },
  { id: 'letter', label: 'Letter / doc', icon: 'mail', tint: 'neutral' },
  { id: 'medal', label: 'Medal / award', icon: 'military_tech', tint: 'secondary' },
  { id: 'clothing', label: 'Clothing', icon: 'checkroom', tint: 'primary' },
  { id: 'tool', label: 'Tool / craft', icon: 'build', tint: 'neutral' },
  { id: 'furniture', label: 'Furniture', icon: 'chair', tint: 'primary' },
  { id: 'other', label: 'Other', icon: 'inventory_2', tint: 'neutral' },
];

const TINT_TO_VAR: Record<ArtifactKindOption['tint'], string> = {
  primary: 'var(--primary-90)',
  secondary: 'var(--secondary-90)',
  tertiary: 'var(--tertiary-90)',
  neutral: 'var(--neutral-90)',
};

const ACQUIRED_HOW_OPTIONS: ReadonlyArray<{ value: AcquisitionMethod; label: string }> = [
  { value: 'inheritance', label: 'Inherited' },
  { value: 'gift', label: 'Gifted' },
  { value: 'purchase', label: 'Bought' },
  { value: 'commission', label: 'Made / received' },
  { value: 'unknown', label: 'Unknown' },
];

export interface ArtifactUploadModalProps {
  open: boolean;
  onClose: () => void;
  focalPersonId: string;
  focalPersonName?: string | null;
  focalPersonInitials?: string;
}

export function ArtifactUploadModal({
  open,
  onClose,
  focalPersonId,
  focalPersonName,
  focalPersonInitials,
}: ArtifactUploadModalProps) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<string>('book');
  const [summary, setSummary] = useState('');
  const [inscription, setInscription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  // Story 14.5 — detectedKind drives per-kind validation, preview, and the
  // attach_to_entity role assignment. Distinct from the existing `kind`
  // state above which is the ARTIFACT_TYPE (book/photo/jewelry/...).
  const [detectedKind, setDetectedKind] = useState<AttachmentKind | null>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [acquiredYear, setAcquiredYear] = useState('');
  const [acquiredFrom, setAcquiredFrom] = useState<string | null>(null);
  const [acquiredHow, setAcquiredHow] = useState<AcquisitionMethod>('inheritance');
  const [currentlyHeld, setCurrentlyHeld] = useState(true);
  const [passedYear, setPassedYear] = useState('');
  const [passedTo, setPassedTo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  // Review patch (HIGH-P7): idempotency tracking — persist minted
  // artifactId + per-op success across retries.
  const stagedOpsRef = useRef<Set<string>>(new Set());
  const artifactIdRef = useRef<string | null>(null);
  // Story 14.5 — chained-pipeline state. Stash the AT-<ULID> + uploadAttachment
  // response so a retry doesn't re-upload the binary or re-register the
  // Attachment entity. `batchIdRef` ties all 6 chained writes together
  // (Story 13.6 _batch_id pattern).
  const attachmentIdRef = useRef<string | null>(null);
  const uploadResponseRef = useRef<{
    attachment_id: string;
    sha256: string;
    kind: AttachmentKind;
    mime: string;
    /** Story 26.4b — git uploads only (blob uploads have none). */
    local_path: string | undefined;
    storage: 'blob' | 'git' | undefined;
    size_bytes: number;
    original_filename: string | undefined;
  } | null>(null);
  const batchIdRef = useRef<string | null>(null);

  // Review patch (MED-P12): FileReader cleanup — track latest read so a
  // stale onload doesn't overwrite a newer file's dataUrl.
  const latestReadRef = useRef(0);
  // Cleanup on unmount.
  useEffect(() => () => {
    latestReadRef.current = -1;
  }, []);

  const kindMeta = ARTIFACT_KINDS.find((k) => k.id === kind) ?? ARTIFACT_KINDS[0]!;

  const reset = useCallback(() => {
    setTitle('');
    setKind('book');
    setSummary('');
    setInscription('');
    setFile(null);
    setDetectedKind(null);
    setDataUrl(null);
    setAcquiredYear('');
    setAcquiredFrom(null);
    setAcquiredHow('inheritance');
    setCurrentlyHeld(true);
    setPassedYear('');
    setPassedTo(null);
    setSubmitting(false);
    setSubmitError(null);
    setValidationError(null);
    setDragOver(false);
    stagedOpsRef.current = new Set();
    artifactIdRef.current = null;
    attachmentIdRef.current = null;
    uploadResponseRef.current = null;
    batchIdRef.current = null;
  }, []);

  const handleClose = useCallback(() => {
    if (submitting) return;
    reset();
    onClose();
  }, [submitting, reset, onClose]);

  // Story 14.5 — generalized from image-only to all 7 AttachmentKinds.
  // Mirrors SourceUploadModal's handleFile pattern: kind sniff → per-kind
  // hard_max cap check → kind-specific error → dataURL preview for img,
  // icon-row for other kinds.
  const handleFile = useCallback((next: File | undefined | null) => {
    if (!next) return;
    const nextKind = kindForFile(next);
    const perKindMax = KIND_RULES[nextKind].hard_max;
    if (next.size > perKindMax) {
      const mb = (perKindMax / (1024 * 1024)).toFixed(0);
      setValidationError(
        `That file is over the ${mb} MB cap for ${KIND_LABEL[nextKind]} uploads. Try compressing or splitting into parts.`,
      );
      // Clear input value so re-selecting the same file after a shrink
      // re-fires onChange (Story 13.7 review patch P10 pattern).
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    setValidationError(null);
    // A new file invalidates the previous upload's pipeline. Drop refs +
    // stagedOps so the upload re-runs (Story 13.7 review patch P3 pattern).
    attachmentIdRef.current = null;
    uploadResponseRef.current = null;
    batchIdRef.current = null;
    stagedOpsRef.current.delete('upload');
    stagedOpsRef.current.delete('createAttachment');
    stagedOpsRef.current.delete('attachToEntity');
    setFile(next);
    setDetectedKind(nextKind);
    setDataUrl(null);
    if (nextKind === 'img') {
      const readId = ++latestReadRef.current;
      const reader = new FileReader();
      reader.onload = (e) => {
        if (latestReadRef.current !== readId) return; // stale or unmounted
        const result = e.target?.result;
        if (typeof result === 'string') setDataUrl(result);
      };
      reader.readAsDataURL(next);
    }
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
    if (title.trim().length === 0) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      // Story 14.5 — chained-pipeline (mirrors SourceUploadModal Story
      // 13.7). Mint a stable batch_id once; all chained staged writes
      // (upload + create_attachment + attach_to_entity) share it. Held in
      // a ref so retries reuse the same id (Story 13.6 idempotency).
      if (batchIdRef.current === null) {
        batchIdRef.current = ulid();
      }
      const batchId = batchIdRef.current;

      // Step 1 — uploadAttachment (binary side-channel; not a staged
      // write itself, but the binary write carries batch_id so downstream
      // chained staged writes can claim the same batch).
      if (
        file &&
        attachmentIdRef.current === null &&
        !stagedOpsRef.current.has('upload')
      ) {
        const uploadResult = await uploadAttachment(file, newRequestId(), batchId);
        attachmentIdRef.current = uploadResult.data.attachment_id;
        uploadResponseRef.current = {
          attachment_id: uploadResult.data.attachment_id,
          sha256: uploadResult.data.sha256,
          kind: uploadResult.data.kind,
          mime: uploadResult.data.mime,
          local_path: uploadResult.data.local_path,
          storage: uploadResult.data.storage,
          size_bytes: uploadResult.data.size_bytes,
          original_filename: uploadResult.data.original_filename,
        };
        stagedOpsRef.current.add('upload');
      }

      // Step 2 — createAttachment (staged write — registers the
      // Attachment entity from the just-uploaded binary).
      if (
        uploadResponseRef.current !== null &&
        !stagedOpsRef.current.has('createAttachment')
      ) {
        const ur = uploadResponseRef.current;
        await createAttachment(
          {
            attachment_id: ur.attachment_id,
            kind: ur.kind,
            mime: ur.mime,
            ...(ur.storage === 'blob' ? { storage: 'blob' as const } : { local_path: ur.local_path }),
            sha256: ur.sha256,
            size_bytes: ur.size_bytes,
            ...(ur.original_filename !== undefined
              ? { original_filename: ur.original_filename }
              : {}),
            _batch_id: batchId,
          },
          newRequestId(),
        );
        stagedOpsRef.current.add('createAttachment');
      }

      if (artifactIdRef.current === null) {
        // Story 14.5 review patch (CRITICAL #1) — mint the migrated `AR-`
        // prefix (post-Story-13.2 canonical). The legacy single-char `A-`
        // failed at attach_to_entity's TARGET_ENTITY_PATTERN /^(P|S|AR|E|PL)-/
        // and the entire chained pipeline died at Step 6.
        artifactIdRef.current = `AR-${ulid()}`;
      }
      const artifactId = artifactIdRef.current;

      // Review patch (HIGH-P4): correct custody encoding. Determine
      // current_custodian_id and per-entry kinds based on whether the
      // focal still holds it.
      const currentCustodian =
        !currentlyHeld && passedTo !== null ? passedTo : focalPersonId;

      if (!stagedOpsRef.current.has('createArtifact')) {
        await createArtifact(
          {
            display_name: title.trim(),
            description: summary.trim().length > 0 ? summary.trim() : title.trim(),
            current_custodian_id: currentCustodian,
            artifact_type: kind,
            artifact_id: artifactId,
          },
          newRequestId(),
        );
        stagedOpsRef.current.add('createArtifact');
      }

      // Build custody chain + acquisition records.
      const nowIso = new Date().toISOString();
      const provenance = { kind: 'human' as const };
      const acquisitions: AcquisitionRecord[] = [];
      const chain: CustodyChainEntry[] = [];

      // Origin acquisition record. Review patch (HIGH-P3): ID prefix
      // must match server regex `ACQ-<ULID>` (was `AC-`).
      if (acquiredFrom !== null || acquiredYear.length > 0) {
        acquisitions.push({
          id: `ACQ-${ulid()}`,
          method: acquiredHow,
          ...(acquiredFrom !== null ? { from_person_id: acquiredFrom } : {}),
          ...(acquiredYear.length > 0
            ? { date: { precision: 'circa', value: acquiredYear, surety: 'medium' } }
            : {}),
          created: nowIso,
          created_by: provenance,
        });
      }

      // Focal-person custody entry.
      // Review patch (HIGH-P2): ID prefix must match `REL-<ULID>`.
      // Review patch (HIGH-P4): if passed on, focal is no longer
      // currently-held-by — encode as `owned-by` (or `inherited-by` if
      // applicable) with a `to` date. The server explicitly rejects
      // `currently-held-by` entries that have a `to` date.
      const focalKind = !currentlyHeld ? 'owned-by' : 'currently-held-by';
      chain.push({
        id: `REL-${ulid()}`,
        kind: focalKind,
        surety: 'medium',
        person_id: focalPersonId,
        ...(acquiredYear.length > 0
          ? { from: { precision: 'circa', value: acquiredYear, surety: 'medium' } }
          : {}),
        ...(!currentlyHeld && passedYear.length > 0
          ? { to: { precision: 'circa', value: passedYear, surety: 'medium' } }
          : {}),
        created: nowIso,
        created_by: provenance,
      });

      // If passed on to someone else, add the destination as the new
      // currently-held-by (without a `to` date).
      if (!currentlyHeld && passedTo !== null) {
        chain.push({
          id: `REL-${ulid()}`,
          kind: 'currently-held-by',
          surety: 'medium',
          person_id: passedTo,
          ...(passedYear.length > 0
            ? { from: { precision: 'circa', value: passedYear, surety: 'medium' } }
            : {}),
          created: nowIso,
          created_by: provenance,
        });
      }

      if (!stagedOpsRef.current.has('updateMetadata')) {
        // Story 14.5 — drop the legacy `attachment_id` write. Attachment
        // binding now goes through `attach_to_entity` (Step 6 below),
        // which populates `attachments[]`. ArtifactView still falls back
        // to the legacy `attachment_id` for pre-13.2-migration entities.
        await updateArtifactMetadata(
          {
            artifact_id: artifactId,
            frontmatter: {
              ...(inscription.trim().length > 0 ? { condition_notes: inscription.trim() } : {}),
              ...(chain.length > 0 ? { custody_chain: chain } : {}),
              ...(acquisitions.length > 0 ? { acquisition_records: acquisitions } : {}),
            },
          },
          newRequestId(),
        );
        stagedOpsRef.current.add('updateMetadata');
      }

      // Step 6 — attach_to_entity binds the Attachment to the Artifact's
      // attachments[] frontmatter array. Skipped when no file was uploaded
      // (text-only artifact creation flow).
      if (
        attachmentIdRef.current !== null &&
        uploadResponseRef.current !== null &&
        !stagedOpsRef.current.has('attachToEntity')
      ) {
        await attachToEntity(
          {
            target_entity: artifactId,
            attachment_id: attachmentIdRef.current,
            role: ROLE_FOR_ARTIFACT[uploadResponseRef.current.kind],
            _batch_id: batchId,
          },
          newRequestId(),
        );
        stagedOpsRef.current.add('attachToEntity');
      }

      invalidatePersonQueries(queryClient, focalPersonId);
      void queryClient.invalidateQueries({
        queryKey: ['artifacts-list'],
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

  return (
    <ModalShell
      open={open}
      onClose={handleClose}
      overline="Add heirloom"
      title={`What did ${focalPersonName ?? 'this person'} keep?`}
      subtitle="An Artifact is a physical object with a custody chain — who held it, when, and why. Add one, then trace where it came from and where it's gone since."
      testId="artifact-upload-modal"
      maxWidth="lg"
      footer={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box sx={{ flex: 1, color: 'var(--fg-3)', fontSize: 12 }}>
            added by you · joins {focalPersonName ?? 'this person'}&apos;s heirloom shelf
          </Box>
          <Button onClick={handleClose} disabled={submitting} data-testid="artifact-upload-cancel">
            Cancel
          </Button>
          <Button
            variant="contained"
            startIcon={<Icon name="check" />}
            onClick={() => void handleSave()}
            disabled={submitting || title.trim().length === 0}
            data-testid="artifact-upload-save"
            sx={{
              backgroundColor: 'var(--primary-40)',
              '&:hover': { backgroundColor: 'var(--primary-30)' },
            }}
          >
            {submitting ? 'Saving…' : 'Save heirloom'}
          </Button>
        </Box>
      }
    >
      {/* Top: dropzone + identity */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'auto 1fr' }, gap: 2.5 }}>
        <Box
          data-testid="artifact-upload-dropzone"
          data-tint={kindMeta.tint}
          role="button"
          tabIndex={0}
          aria-label="Upload heirloom file: image, PDF, audio, video, transcript, or GEDCOM"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click();
          }}
          sx={{
            width: 200,
            height: 200,
            borderRadius: 'var(--radius-md, 14px)',
            border: `2px dashed ${dragOver ? 'var(--primary-40)' : 'var(--border-2, var(--border-1))'}`,
            backgroundColor: TINT_TO_VAR[kindMeta.tint],
            position: 'relative',
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            transition: 'all 120ms ease',
          }}
        >
          {dataUrl ? (
            <Box
              component="img"
              src={dataUrl}
              alt={title || 'Heirloom'}
              sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : file && detectedKind && detectedKind !== 'img' ? (
            // Story 14.5 — non-image kinds get an icon-row preview (no
            // bytes-to-dataURL waste; the file isn't on the server yet so
            // we can't use <AttachmentSlot>).
            <Box
              data-testid="artifact-upload-nonimage-preview"
              data-detected-kind={detectedKind}
              sx={{ textAlign: 'center', color: 'var(--fg-2)', px: 1 }}
            >
              <Box sx={{ fontSize: 36, mb: 0.5 }}>
                <Icon name={ICON_FOR_KIND[detectedKind]} />
              </Box>
              <Typography
                variant="body2"
                sx={{
                  fontWeight: 500,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {file.name}
              </Typography>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                {KIND_LABEL[detectedKind]} · {(file.size / (1024 * 1024)).toFixed(1)} MB
              </Typography>
            </Box>
          ) : (
            <Box sx={{ textAlign: 'center', color: 'var(--fg-2)' }}>
              <Box sx={{ fontSize: 28, mb: 0.5 }}>
                <Icon name="add_a_photo" />
              </Box>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                Add a photo of it
              </Typography>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                drag or click
              </Typography>
            </Box>
          )}
        </Box>
        {validationError && (
          <Alert severity="error" data-testid="artifact-upload-validation-error" sx={{ gridColumn: '1 / -1' }}>
            {validationError}
          </Alert>
        )}

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <TextField
            label="Name the heirloom"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={'e.g. "Walsh family bible" · "Gold claddagh ring"'}
            helperText="how it's known in the family"
            required
            size="small"
            fullWidth
          />
          <Box>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mb: 1 }}>
              What kind of object
            </Typography>
            <Box
              data-testid="artifact-upload-kinds"
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 0.75,
              }}
            >
              {ARTIFACT_KINDS.map((k) => {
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
                    data-testid={`artifact-kind-${k.id}`}
                    data-active={isActive ? 'true' : undefined}
                    aria-pressed={isActive}
                    sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 0.75,
                      px: 1,
                      py: 0.75,
                      borderRadius: 'var(--radius-sm, 8px)',
                      border: '1px solid var(--border-1)',
                      backgroundColor: isActive ? TINT_TO_VAR[k.tint] : 'var(--neutral-99)',
                      color: isActive ? 'var(--fg-1)' : 'var(--fg-2)',
                      fontSize: 12,
                      fontWeight: isActive ? 600 : 500,
                      cursor: 'pointer',
                    }}
                  >
                    <Icon name={k.icon} />
                    {k.label}
                  </Box>
                );
              })}
            </Box>
          </Box>
        </Box>
      </Box>

      {/* Description + inscription */}
      <Box sx={{ display: 'flex', gap: 1.5 }}>
        <TextField
          label="Short description"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder={'e.g. "Leather-bound, marked in pencil with her hand."'}
          multiline
          minRows={2}
          size="small"
          fullWidth
        />
        <TextField
          label="Inscription or marking"
          value={inscription}
          onChange={(e) => setInscription(e.target.value)}
          placeholder={'e.g. "M.W. 1916" inside band'}
          size="small"
          fullWidth
        />
      </Box>

      {/* Custody chain — 3-node timeline */}
      <Box
        data-testid="artifact-upload-custody-chain"
        sx={{
          p: 2,
          backgroundColor: 'var(--neutral-99)',
          border: '1px solid var(--border-1)',
          borderRadius: 'var(--radius-md, 12px)',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, mb: 1.5 }}>
          <Icon name="timeline" />
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              Custody chain
            </Typography>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
              The trail of who held this object across time. Start with how{' '}
              {focalPersonName ?? 'this person'} got it.
            </Typography>
          </Box>
        </Box>

        {/* Origin */}
        <Box data-testid="custody-origin" sx={{ display: 'flex', gap: 1.5, mb: 2 }}>
          <Box
            sx={{
              width: 12,
              height: 12,
              borderRadius: '50%',
              backgroundColor: 'var(--neutral-70)',
              mt: 1,
              flexShrink: 0,
            }}
          />
          <Box sx={{ flex: 1 }}>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mb: 0.75 }}>
              How {focalPersonName ?? 'this person'} came to have it
            </Typography>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              <TextField
                label="In year"
                value={acquiredYear}
                onChange={(e) => setAcquiredYear(e.target.value)}
                placeholder="e.g. 1916"
                size="small"
                sx={{ width: 120 }}
              />
              <Box sx={{ flex: 1, minWidth: 200 }}>
                <PersonPicker
                  value={acquiredFrom}
                  onChange={setAcquiredFrom}
                  exclude={[focalPersonId]}
                  placeholder="From whom?"
                />
              </Box>
              <TextField
                label="How"
                value={acquiredHow}
                onChange={(e) => setAcquiredHow(e.target.value as AcquisitionMethod)}
                select
                size="small"
                sx={{ width: 150 }}
              >
                {ACQUIRED_HOW_OPTIONS.map((o) => (
                  <MenuItem key={o.value} value={o.value}>
                    {o.label}
                  </MenuItem>
                ))}
              </TextField>
            </Box>
          </Box>
        </Box>

        {/* Hold span */}
        <Box data-testid="custody-hold" sx={{ display: 'flex', gap: 1.5, mb: 2 }}>
          <Box
            sx={{
              width: 12,
              height: 12,
              borderRadius: '50%',
              backgroundColor: 'var(--primary-40)',
              mt: 1,
              flexShrink: 0,
            }}
          />
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              px: 1,
              py: 0.5,
              backgroundColor: 'var(--primary-95)',
              borderRadius: 'var(--radius-sm, 8px)',
            }}
          >
            <Avatar
              sx={{
                width: 24,
                height: 24,
                fontSize: 11,
                bgcolor: 'var(--primary-40)',
                color: '#fff',
              }}
            >
              {focalPersonInitials ?? '?'}
            </Avatar>
            <Typography variant="body2" sx={{ color: 'var(--fg-1)', fontWeight: 500 }}>
              {focalPersonName ?? 'This person'} held it
            </Typography>
            <Typography
              variant="caption"
              sx={{
                color: 'var(--fg-3)',
                fontFamily: 'var(--font-mono, monospace)',
                ml: 0.5,
              }}
            >
              {acquiredYear || '?'} – {currentlyHeld ? 'present' : passedYear || '?'}
            </Typography>
          </Box>
        </Box>

        {/* Destination */}
        <Box data-testid="custody-destination" sx={{ display: 'flex', gap: 1.5 }}>
          <Box
            sx={{
              width: 12,
              height: 12,
              borderRadius: '50%',
              backgroundColor: 'var(--neutral-70)',
              mt: 1,
              flexShrink: 0,
            }}
          />
          <Box sx={{ flex: 1 }}>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mb: 0.75 }}>
              Where it went next
            </Typography>
            <Box sx={{ display: 'flex', gap: 1, mb: 1 }}>
              <Box
                role="button"
                tabIndex={0}
                onClick={() => setCurrentlyHeld(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setCurrentlyHeld(false);
                }}
                data-testid="custody-destination-passed"
                aria-pressed={!currentlyHeld}
                data-active={!currentlyHeld ? 'true' : undefined}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.5,
                  px: 1.5,
                  py: 0.75,
                  borderRadius: 'var(--radius-sm, 8px)',
                  border: '1px solid var(--border-1)',
                  backgroundColor: !currentlyHeld ? 'var(--primary-95)' : 'var(--neutral-99)',
                  color: !currentlyHeld ? 'var(--primary-30)' : 'var(--fg-2)',
                  fontSize: 12,
                  fontWeight: !currentlyHeld ? 600 : 500,
                  cursor: 'pointer',
                }}
              >
                <Icon name="arrow_forward" />
                Passed on to someone
              </Box>
              <Box
                role="button"
                tabIndex={0}
                onClick={() => {
                  setCurrentlyHeld(true);
                  // Review patch (MED-P15): clear destination state so
                  // a re-toggle back to "Passed on" doesn't carry stale
                  // year/person.
                  setPassedYear('');
                  setPassedTo(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    setCurrentlyHeld(true);
                    setPassedYear('');
                    setPassedTo(null);
                  }
                }}
                data-testid="custody-destination-unknown"
                aria-pressed={currentlyHeld}
                data-active={currentlyHeld ? 'true' : undefined}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.5,
                  px: 1.5,
                  py: 0.75,
                  borderRadius: 'var(--radius-sm, 8px)',
                  border: '1px solid var(--border-1)',
                  backgroundColor: currentlyHeld ? 'var(--primary-95)' : 'var(--neutral-99)',
                  color: currentlyHeld ? 'var(--primary-30)' : 'var(--fg-2)',
                  fontSize: 12,
                  fontWeight: currentlyHeld ? 600 : 500,
                  cursor: 'pointer',
                }}
              >
                <Icon name="help" />
                Don&apos;t know yet
              </Box>
            </Box>
            {!currentlyHeld && (
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <TextField
                  label="In year"
                  value={passedYear}
                  onChange={(e) => setPassedYear(e.target.value)}
                  placeholder="e.g. 1972"
                  size="small"
                  sx={{ width: 120 }}
                />
                <Box sx={{ flex: 1, minWidth: 200 }}>
                  <PersonPicker
                    value={passedTo}
                    onChange={setPassedTo}
                    exclude={[focalPersonId]}
                    placeholder="To whom?"
                  />
                </Box>
              </Box>
            )}
          </Box>
        </Box>
      </Box>

      {submitError != null && (
        <Box data-testid="artifact-upload-submit-error">
          <ProblemDetailsDisplay error={submitError} />
        </Box>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTR}
        style={{ display: 'none' }}
        data-testid="artifact-upload-file-input"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
    </ModalShell>
  );
}

