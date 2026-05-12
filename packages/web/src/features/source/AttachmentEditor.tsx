import { useEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
  type SelectChangeEvent,
} from '@mui/material';
import { ulid } from 'ulid';
import { SuretyBadge } from '../../ui';
import type { Region, RegionAttachment } from '../person/types';

/**
 * Story 3.3 — Surety levels a human-staged Evidence write may claim. The
 * `create_evidence` op rejects `'certain'` because Conclusion-level
 * certainty is a separate gesture (Conclusion promotion is human-only).
 * Narrow the editor's picker to the acceptable runtime set.
 */
type ClaimSurety = 'negligible' | 'low' | 'medium' | 'high';

/**
 * Story 3.3 — Attachment editor for a Source region.
 *
 * Three attachment kinds (mirroring `region.schema.json`):
 *   - transcription: verbatim text + optional BCP-47 language tag
 *   - claim:         structured Evidence (statement + surety; the parent
 *                    runs the two-step create_evidence + update_source_regions
 *                    flow because Evidence is its own entity)
 *   - note:          free-text annotation
 *
 * Save behavior:
 *   - For transcription / note: the editor produces an updated Region
 *     object with `attachment` set; the parent stages an
 *     `update_source_regions` write.
 *   - For claim: the editor passes the *claim payload* up (statement +
 *     surety + a client-minted evidence_id). The parent first stages a
 *     `create_evidence` write (carrying that evidence_id), then stages the
 *     region update with `attachment = { kind: 'claim', evidence_id }`.
 *     Both writes share the same evidence_id so the audit trail links them.
 *
 * Keyboard:
 *   - Esc closes (confirm-if-dirty handled by Dialog's hideBackdrop=false
 *     + we don't enforce; v0.5 dialog convention).
 *   - Cmd/Ctrl + Enter saves.
 *   - IME-composition guard matches Story 2.6's ReasoningEditor pattern.
 *
 * The dialog hides the type picker for a region that already has an
 * attachment until the user clicks "Replace attachment" — switching type
 * destroys the prior content; the explicit gesture is the user's consent
 * to that (matches AC6's confirm semantics with a softer UX).
 */

const SURETY_VALUES: ReadonlyArray<ClaimSurety> = ['negligible', 'low', 'medium', 'high'];
type AttachmentKind = 'transcription' | 'claim' | 'note';

export interface ClaimPayload {
  /** Client-minted `EV-<ULID>` so the two-step flow uses the same id end-to-end. */
  readonly evidence_id: string;
  readonly statement: string;
  readonly surety: ClaimSurety;
}

export interface AttachmentEditorProps {
  readonly region: Region;
  readonly open: boolean;
  readonly onClose: () => void;
  /**
   * Save handler. For transcription / note the editor produces the updated
   * region (caller stages one update_source_regions write). For claim, the
   * caller receives BOTH the updated region (with attachment ref) AND the
   * claim payload to be staged via create_evidence first.
   *
   * Code review P2 (2026-05-12) — also called with `region.attachment =
   * undefined` when the user clicks "Remove attachment". No claim payload
   * in that case.
   */
  readonly onSave: (next: {
    region: Region;
    claim?: ClaimPayload;
  }) => void | Promise<void>;
}

function newEvidenceIdClientSide(): string {
  // `EV-<ULID>` — same shape as core's `newEvidenceId`. The web package has
  // no runtime dep on core (architecture rule); minting client-side via
  // ulid() is the v0.5 contract for the two-step claim flow.
  return `EV-${ulid()}`;
}

function initialKind(region: Region): AttachmentKind {
  // Code review P2 (2026-05-12): if the region already has a claim
  // attachment, default the picker to 'transcription' (and the picker hides
  // the claim option for these regions — see render below). The v0.5
  // editor cannot safely re-edit a claim's content because there is no
  // `update_evidence` op; saving would mint a new Evidence and orphan the
  // existing one. Users must remove the attachment then create a new one.
  if (region.attachment?.kind === 'claim') return 'transcription';
  return region.attachment?.kind ?? 'transcription';
}

function initialTranscriptionText(region: Region): string {
  return region.attachment?.kind === 'transcription' ? region.attachment.text : '';
}
function initialNoteText(region: Region): string {
  return region.attachment?.kind === 'note' ? region.attachment.text : '';
}
function initialLanguage(region: Region): string {
  return region.attachment?.kind === 'transcription' ? region.attachment.language ?? '' : '';
}

export function AttachmentEditor({ region, open, onClose, onSave }: AttachmentEditorProps) {
  const [kind, setKind] = useState<AttachmentKind>(() => initialKind(region));
  const [transcriptionText, setTranscriptionText] = useState(() => initialTranscriptionText(region));
  const [language, setLanguage] = useState(() => initialLanguage(region));
  const [noteText, setNoteText] = useState(() => initialNoteText(region));
  const [statement, setStatement] = useState('');
  const [surety, setSurety] = useState<ClaimSurety>('medium');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Reset internal state when the editor is reopened on a different region.
  const lastRegionIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!open) return;
    if (lastRegionIdRef.current === region.id) return;
    lastRegionIdRef.current = region.id;
    setKind(initialKind(region));
    setTranscriptionText(initialTranscriptionText(region));
    setLanguage(initialLanguage(region));
    setNoteText(initialNoteText(region));
    setStatement('');
    setSurety('medium');
  }, [open, region]);

  function handleKindChange(e: SelectChangeEvent<AttachmentKind>): void {
    setKind(e.target.value as AttachmentKind);
  }

  async function handleSave(): Promise<void> {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      if (kind === 'transcription') {
        const text = transcriptionText.trim();
        if (text.length === 0) {
          setIsSubmitting(false);
          return;
        }
        const attachment: RegionAttachment = {
          kind: 'transcription',
          text,
          ...(language.trim().length > 0 ? { language: language.trim() } : {}),
        };
        await onSave({ region: { ...region, attachment } });
      } else if (kind === 'note') {
        const text = noteText.trim();
        if (text.length === 0) {
          setIsSubmitting(false);
          return;
        }
        const attachment: RegionAttachment = { kind: 'note', text };
        await onSave({ region: { ...region, attachment } });
      } else {
        // claim
        const trimmed = statement.trim();
        if (trimmed.length === 0) {
          setIsSubmitting(false);
          return;
        }
        const evidence_id = newEvidenceIdClientSide();
        const attachment: RegionAttachment = { kind: 'claim', evidence_id };
        await onSave({
          region: { ...region, attachment },
          claim: { evidence_id, statement: trimmed, surety },
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRemove(): Promise<void> {
    // Code review P2 (2026-05-12) — remove path. Clears the region's
    // `attachment` field (sets to undefined). If the removed attachment was
    // a claim, the underlying Evidence stays on the Source (it has its own
    // surety + provenance + subject_refs and may surface elsewhere). A
    // future story can add explicit Evidence deletion.
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const { attachment: _drop, ...rest } = region;
      void _drop;
      await onSave({ region: rest as Region });
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void handleSave();
      return;
    }
    // Escape: do NOT call onClose here. MUI <Dialog> already fires its own
    // onClose on Escape — duplicating would call onClose twice. We only
    // capture Cmd/Ctrl+Enter at this layer; Esc is the framework's job.
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" onKeyDown={handleKeyDown}>
      <DialogTitle>
        Edit region attachment
        <Typography variant="caption" component="div" color="text.secondary" sx={{ fontFamily: 'var(--font-mono)' }}>
          {region.id}
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {/*
            Code review P2 (2026-05-12) — when the region already has a claim
            attachment, surface a notice + hide the "Claim" option from the
            type picker. Re-editing a claim through this v0.5 editor would
            silently mint a new Evidence (no `update_evidence` op exists),
            orphaning the original. Users replace by Remove → recreate.
          */}
          {region.attachment?.kind === 'claim' && (
            <Box
              role="status"
              sx={{
                p: 1.5,
                border: '1px solid var(--border-2)',
                borderRadius: 'var(--radius-sm, 8px)',
                background: 'var(--surface-variant)',
              }}
            >
              <Typography variant="caption" component="div" color="text.secondary">
                This region already has a claim attachment (Evidence{' '}
                <Box component="code" sx={{ fontFamily: 'var(--font-mono)' }}>
                  {region.attachment.evidence_id.slice(0, 12)}…
                </Box>
                ). To edit the claim&apos;s content, first remove this attachment,
                then create a new one. To replace with a different type
                (transcription or note), select the new type below and save —
                the original Evidence remains on this Source but disconnects
                from this region.
              </Typography>
            </Box>
          )}
          <Box>
            <Typography variant="overline" component="label" htmlFor="attachment-kind">
              Type
            </Typography>
            <Select
              id="attachment-kind"
              value={kind}
              onChange={handleKindChange}
              fullWidth
              size="small"
              slotProps={{ input: { 'aria-label': 'attachment kind' } }}
            >
              <MenuItem value="transcription">Transcription</MenuItem>
              {/* Hide the "Claim" option when the region already has a claim
                  attachment — see review comment above. */}
              {region.attachment?.kind !== 'claim' && (
                <MenuItem value="claim">Claim (Evidence)</MenuItem>
              )}
              <MenuItem value="note">Note</MenuItem>
            </Select>
          </Box>

          {kind === 'transcription' && (
            <>
              <TextField
                label="Verbatim text"
                multiline
                minRows={4}
                value={transcriptionText}
                onChange={(e) => setTranscriptionText(e.target.value)}
                helperText="Preserve original spelling, abbreviations, and capitalization."
                required
              />
              <TextField
                label="Language (BCP-47, optional)"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                placeholder="e.g., de, la, de-Latf"
                size="small"
              />
            </>
          )}

          {kind === 'claim' && (
            <>
              <TextField
                label="Evidence statement"
                multiline
                minRows={3}
                value={statement}
                onChange={(e) => setStatement(e.target.value)}
                helperText="The claim observed in this region (e.g., 'Otto Reppot, age 43, born Cologne')."
                required
              />
              <Box>
                <Typography variant="overline" component="label" htmlFor="claim-surety">
                  Surety
                </Typography>
                <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', mt: 0.5 }}>
                  {SURETY_VALUES.map((s) => (
                    <Box
                      key={s}
                      role="button"
                      aria-pressed={surety === s}
                      tabIndex={0}
                      onClick={() => setSurety(s)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSurety(s);
                        }
                      }}
                      sx={{
                        cursor: 'pointer',
                        outline: surety === s ? '2px solid var(--primary-40)' : 'none',
                        borderRadius: 999,
                      }}
                    >
                      <SuretyBadge surety={s} />
                    </Box>
                  ))}
                </Stack>
                <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
                  Defaults to medium per project-context.md (Top 10 Rule 6).
                </Typography>
              </Box>
            </>
          )}

          {kind === 'note' && (
            <TextField
              label="Note"
              multiline
              minRows={4}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              helperText="A free-text annotation. No verbatim-accuracy claim."
              required
            />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        {/* Code review P2 (2026-05-12) — Remove attachment button only when
            an attachment exists. Left-aligned to separate it visually from
            Cancel/Save. */}
        {region.attachment !== undefined && (
          <Button
            color="error"
            onClick={() => void handleRemove()}
            disabled={isSubmitting}
            aria-label="remove attachment"
            sx={{ mr: 'auto' }}
          >
            Remove attachment
          </Button>
        )}
        <Button onClick={onClose} aria-label="cancel attachment edit">
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={() => void handleSave()}
          disabled={isSubmitting}
          aria-label="save attachment"
        >
          Save (⌘↵)
        </Button>
      </DialogActions>
    </Dialog>
  );
}
