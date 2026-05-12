import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from '@mui/material';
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
}: CustodyChainEditorProps) {
  const [entry, setEntry] = useState<CustodyChainEntry>(() => initialEntry ?? emptyEntry());
  const [evidenceRefText, setEvidenceRefText] = useState<string>(
    initialEntry?.evidence_refs?.join('\n') ?? '',
  );
  const [evidenceRefError, setEvidenceRefError] = useState<string | null>(null);
  const [isComposing, setIsComposing] = useState(false);

  useEffect(() => {
    if (open) {
      const next = initialEntry ?? emptyEntry();
      setEntry(next);
      setEvidenceRefText(next.evidence_refs?.join('\n') ?? '');
      setEvidenceRefError(null);
    }
  }, [open, initialEntry]);

  const isCurrentlyHeldBy = entry.kind === 'currently-held-by';

  function parseEvidenceRefs(): string[] | null {
    const lines = evidenceRefText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    for (const l of lines) {
      if (!EVIDENCE_REF_PATTERN.test(l)) {
        setEvidenceRefError(`"${l}" doesn't match S-<ULID>#EV-<ULID>`);
        return null;
      }
    }
    setEvidenceRefError(null);
    return lines;
  }

  function handleSubmit(): void {
    const refs = parseEvidenceRefs();
    if (refs === null) return;
    const next: CustodyChainEntry = {
      ...entry,
      // currently-held-by may not have a `to` — strip it.
      to: isCurrentlyHeldBy ? undefined : entry.to,
      evidence_refs: refs.length > 0 ? refs : undefined,
    };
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
    <Dialog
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
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" onClick={handleSubmit}>
          {initialEntry ? 'Save changes' : 'Add to chain'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

