import { useEffect, useState } from 'react';
import {
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { ulid } from 'ulid';
import { DateInput } from '../../ui';
import type {
  CustodyChainEntry,
  CustodyChainKind,
  DateValue,
  Surety,
} from '../person/types';
import { PersonPicker } from './PersonPicker';

/**
 * Story 4.2 — single-entry editor for a `custody_chain[]` link. Used for
 * both add and edit modes by `<CustodyChainTimeline>`. Replace-semantics on
 * the array is enforced by the parent: this dialog returns ONE entry and
 * the parent merges it into the chain array.
 */

export interface CustodyChainEditorProps {
  readonly open: boolean;
  readonly initialEntry?: CustodyChainEntry | undefined;
  readonly onCancel: () => void;
  readonly onSubmit: (entry: CustodyChainEntry) => void;
  /**
   * When true, the Save button is disabled (parent is mid-save). Belt-and-
   * braces with the editor's own `isSubmitting` guard: parent flag handles
   * the multi-mutation case (saving record A then chain B); local flag
   * handles the same-dialog double-click. Story 3.4 P5 lesson.
   */
  readonly isSaving?: boolean;
}

const KIND_VALUES: { value: CustodyChainKind; label: string }[] = [
  { value: 'made-by', label: 'Made by' },
  { value: 'owned-by', label: 'Owned by' },
  { value: 'inherited-by', label: 'Inherited by' },
  { value: 'currently-held-by', label: 'Currently held by' },
  { value: 'loaned-to', label: 'Loaned to' },
  { value: 'lost', label: 'Lost (unknown custodian)' },
  { value: 'sold-to', label: 'Sold to' },
  { value: 'donated-to', label: 'Donated to' },
];
const SURETY_VALUES: Surety[] = ['negligible', 'low', 'medium', 'high', 'certain'];

const EVIDENCE_REF_PATTERN = /^S-[0-9A-HJKMNP-TV-Z]{26}#EV-[0-9A-HJKMNP-TV-Z]{26}$/;
const SOURCE_ID_PATTERN = /^S-[0-9A-HJKMNP-TV-Z]{26}$/;

function emptyEntry(): CustodyChainEntry {
  return {
    // REL- IDs are minted client-side (mirrors EV-/CO- pattern). The web
    // package can't import @ancestry-manager/core (architecture rule), so we
    // reach for `ulid` directly — the server validates the prefix + body.
    id: `REL-${ulid()}`,
    kind: 'owned-by',
    surety: 'medium',
    created: new Date().toISOString(),
    created_by: { kind: 'human' },
  };
}

export function CustodyChainEditor({
  open,
  initialEntry,
  onCancel,
  onSubmit,
  isSaving = false,
}: CustodyChainEditorProps) {
  const [entry, setEntry] = useState<CustodyChainEntry>(() => initialEntry ?? emptyEntry());
  const [evidenceRefText, setEvidenceRefText] = useState<string>(
    initialEntry?.evidence_refs?.join('\n') ?? '',
  );
  const [evidenceRefError, setEvidenceRefError] = useState<string | null>(null);
  const [photosText, setPhotosText] = useState<string>(
    initialEntry?.photos?.join('\n') ?? '',
  );
  const [photosError, setPhotosError] = useState<string | null>(null);
  const [isComposing, setIsComposing] = useState(false);
  // Local guard against double-click / repeated Cmd+Enter (Story 3.4 P5).
  // The dialog typically closes before the parent's mutation settles, so
  // this guard's window is the time between the first click and the parent
  // closing the dialog — small but real.
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitDisabled = isSubmitting || isSaving;

  useEffect(() => {
    if (open) {
      const next = initialEntry ?? emptyEntry();
      setEntry(next);
      setEvidenceRefText(next.evidence_refs?.join('\n') ?? '');
      setEvidenceRefError(null);
      setPhotosText(next.photos?.join('\n') ?? '');
      setPhotosError(null);
      setIsSubmitting(false);
    }
  }, [open, initialEntry]);

  const isCurrentlyHeldBy = entry.kind === 'currently-held-by';

  function parseLines(
    raw: string,
    pattern: RegExp,
    label: string,
    setError: (e: string | null) => void,
  ): string[] | null {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    for (const l of lines) {
      if (!pattern.test(l)) {
        setError(`"${l}" doesn't match ${label}`);
        return null;
      }
    }
    setError(null);
    return lines;
  }

  function handleSubmit(): void {
    if (submitDisabled) return;
    const refs = parseLines(
      evidenceRefText,
      EVIDENCE_REF_PATTERN,
      'S-<ULID>#EV-<ULID>',
      setEvidenceRefError,
    );
    if (refs === null) return;
    const photos = parseLines(photosText, SOURCE_ID_PATTERN, 'S-<ULID>', setPhotosError);
    if (photos === null) return;
    // Build a clean entry without `undefined`-valued keys so the on-wire
    // payload matches the in-memory state. Spreading `{...entry, foo: x ?? undefined}`
    // leaves `foo: undefined` in the object; JSON.stringify drops it,
    // diverging in-memory and wire shapes.
    const next: CustodyChainEntry = {
      id: entry.id,
      kind: entry.kind,
      surety: entry.surety,
      created: entry.created,
      created_by: entry.created_by,
      ...(entry.person_id ? { person_id: entry.person_id } : {}),
      ...(entry.person_name_freeform
        ? { person_name_freeform: entry.person_name_freeform }
        : {}),
      ...(entry.from ? { from: entry.from } : {}),
      ...(isCurrentlyHeldBy ? {} : entry.to ? { to: entry.to } : {}),
      ...(refs.length > 0 ? { evidence_refs: refs } : {}),
      ...(photos.length > 0 ? { photos: photos } : {}),
      ...(entry.acquisition ? { acquisition: entry.acquisition } : {}),
    };
    setIsSubmitting(true);
    onSubmit(next);
  }

  function handleKeyDown(e: React.KeyboardEvent): void {
    if (isComposing) return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  }

  return (
    <AppDialog
      open={open}
      onClose={onCancel}
      maxWidth="sm"
      fullWidth
      onKeyDown={handleKeyDown}
      aria-labelledby="custody-chain-editor-title"
    >
      <DialogTitle id="custody-chain-editor-title">
        {initialEntry ? 'Edit custody-chain entry' : 'Add custody-chain entry'}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            select
            size="small"
            label="Relationship"
            value={entry.kind}
            onChange={(e) =>
              setEntry({ ...entry, kind: e.target.value as CustodyChainKind })
            }
          >
            {KIND_VALUES.map((k) => (
              <MenuItem key={k.value} value={k.value}>
                {k.label}
              </MenuItem>
            ))}
          </TextField>

          <PersonPicker
            value={entry.person_id ?? null}
            onChange={(id) =>
              setEntry({ ...entry, person_id: id ?? undefined })
            }
            label="Person"
            helperText={
              entry.person_id ? undefined : 'Optional — leave empty for unknown/freeform name'
            }
          />

          <TextField
            size="small"
            label="Or, freeform name (if not a Person entity)"
            value={entry.person_name_freeform ?? ''}
            onChange={(e) =>
              setEntry({
                ...entry,
                person_name_freeform: e.target.value.length > 0 ? e.target.value : undefined,
              })
            }
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
          />

          <TextField
            select
            size="small"
            label="Surety"
            value={entry.surety}
            onChange={(e) => setEntry({ ...entry, surety: e.target.value as Surety })}
          >
            {SURETY_VALUES.map((s) => (
              <MenuItem key={s} value={s}>
                {s}
              </MenuItem>
            ))}
          </TextField>

          <DateInput
            label="From (date)"
            value={(entry.from as DateValue | undefined) ?? null}
            onChange={(v) => setEntry({ ...entry, from: v ?? undefined })}
            size="small"
          />

          {!isCurrentlyHeldBy && (
            <DateInput
              label="To (date)"
              value={(entry.to as DateValue | undefined) ?? null}
              onChange={(v) => setEntry({ ...entry, to: v ?? undefined })}
              size="small"
            />
          )}

          <TextField
            size="small"
            label="Evidence refs (one per line: S-<ULID>#EV-<ULID>)"
            value={evidenceRefText}
            onChange={(e) => setEvidenceRefText(e.target.value)}
            multiline
            minRows={2}
            error={evidenceRefError !== null}
            helperText={evidenceRefError ?? 'Optional. Cite supporting Evidence rows.'}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
          />

          <TextField
            size="small"
            label="Photos (one per line: S-<ULID>)"
            value={photosText}
            onChange={(e) => setPhotosText(e.target.value)}
            multiline
            minRows={2}
            error={photosError !== null}
            helperText={
              photosError ??
              'Optional. Source IDs of photos showing the artifact during this custody period.'
            }
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" onClick={handleSubmit} disabled={submitDisabled}>
          {initialEntry ? 'Save changes' : 'Add to chain'}
        </Button>
      </DialogActions>
    </AppDialog>
  );
}

