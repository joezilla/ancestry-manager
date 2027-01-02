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
  AcquisitionMethod,
  AcquisitionRecord,
  CustodyChainEntry,
  DateValue,
} from '../person/types';
import { PersonPicker } from './PersonPicker';

/**
 * Story 4.3 — single-record editor for `acquisition_records[]`. Used for
 * both add and edit modes. Optional `custody_chain_link` references one of
 * the artifact's existing `custody_chain[]` entry ids.
 */

export interface AcquisitionRecordEditorProps {
  readonly open: boolean;
  readonly initialRecord?: AcquisitionRecord | undefined;
  readonly custodyChain: CustodyChainEntry[];
  readonly onCancel: () => void;
  readonly onSubmit: (record: AcquisitionRecord) => void;
  /** See `CustodyChainEditorProps.isSaving`. */
  readonly isSaving?: boolean;
}

const METHOD_VALUES: { value: AcquisitionMethod; label: string }[] = [
  { value: 'gift', label: 'Gift' },
  { value: 'inheritance', label: 'Inheritance' },
  { value: 'purchase', label: 'Purchase' },
  { value: 'commission', label: 'Commission' },
  { value: 'found', label: 'Found' },
  { value: 'loan', label: 'Loan' },
  { value: 'unknown', label: 'Unknown' },
];

function emptyRecord(): AcquisitionRecord {
  return {
    // ACQ- IDs are minted client-side (same rationale as REL-).
    id: `ACQ-${ulid()}`,
    method: 'inheritance',
    created: new Date().toISOString(),
    created_by: { kind: 'human' },
  };
}

export function AcquisitionRecordEditor({
  open,
  initialRecord,
  custodyChain,
  onCancel,
  onSubmit,
  isSaving = false,
}: AcquisitionRecordEditorProps) {
  const [record, setRecord] = useState<AcquisitionRecord>(() => initialRecord ?? emptyRecord());
  const [isComposing, setIsComposing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitDisabled = isSubmitting || isSaving;

  useEffect(() => {
    if (open) {
      const next = initialRecord ?? emptyRecord();
      // Clear a stale custody_chain_link if the linked REL was removed
      // from the chain between save and reopen.
      if (
        next.custody_chain_link &&
        !custodyChain.some((c) => c.id === next.custody_chain_link)
      ) {
        const { custody_chain_link, ...rest } = next;
        void custody_chain_link;
        setRecord(rest as AcquisitionRecord);
      } else {
        setRecord(next);
      }
      setIsSubmitting(false);
    }
  }, [open, initialRecord, custodyChain]);

  function handleSubmit(): void {
    if (submitDisabled) return;
    // Build a clean payload — same rationale as CustodyChainEditor.
    const clean: AcquisitionRecord = {
      id: record.id,
      method: record.method,
      created: record.created,
      created_by: record.created_by,
      ...(record.from_person_id ? { from_person_id: record.from_person_id } : {}),
      ...(record.date ? { date: record.date } : {}),
      ...(record.location ? { location: record.location } : {}),
      ...(record.price ? { price: record.price } : {}),
      ...(record.backstory ? { backstory: record.backstory } : {}),
      ...(record.custody_chain_link
        ? { custody_chain_link: record.custody_chain_link }
        : {}),
    };
    setIsSubmitting(true);
    onSubmit(clean);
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
      aria-labelledby="acquisition-record-editor-title"
    >
      <DialogTitle id="acquisition-record-editor-title">
        {initialRecord ? 'Edit acquisition record' : 'Add acquisition record'}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            select
            size="small"
            label="Method"
            value={record.method}
            onChange={(e) =>
              setRecord({ ...record, method: e.target.value as AcquisitionMethod })
            }
          >
            {METHOD_VALUES.map((m) => (
              <MenuItem key={m.value} value={m.value}>
                {m.label}
              </MenuItem>
            ))}
          </TextField>

          <PersonPicker
            value={record.from_person_id ?? null}
            onChange={(id) =>
              setRecord({ ...record, from_person_id: id ?? undefined })
            }
            label="From (prior custodian)"
            helperText="Optional. The Person this artifact was acquired from."
          />

          <DateInput
            label="Date"
            value={(record.date as DateValue | undefined) ?? null}
            onChange={(v) => setRecord({ ...record, date: v ?? undefined })}
            size="small"
          />

          <TextField
            size="small"
            label="Location"
            value={record.location ?? ''}
            onChange={(e) =>
              setRecord({
                ...record,
                location: e.target.value.length > 0 ? e.target.value : undefined,
              })
            }
            helperText="Free text — e.g., 'Berlin estate sale'."
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
          />

          <TextField
            size="small"
            label="Price"
            value={record.price ?? ''}
            onChange={(e) =>
              setRecord({
                ...record,
                price: e.target.value.length > 0 ? e.target.value : undefined,
              })
            }
            helperText="Verbatim string — e.g., '£200', '$50 in 1923', '5 sheep'. No currency conversion."
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
          />

          <TextField
            size="small"
            label="Backstory"
            value={record.backstory ?? ''}
            onChange={(e) =>
              setRecord({
                ...record,
                backstory: e.target.value.length > 0 ? e.target.value : undefined,
              })
            }
            multiline
            minRows={3}
            helperText="Markdown. Inline citations via [[source:S-...]] or [[person:P-...]]."
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
          />

          {custodyChain.length > 0 && (
            <TextField
              select
              size="small"
              label="Related custody-chain entry"
              value={record.custody_chain_link ?? ''}
              onChange={(e) =>
                setRecord({
                  ...record,
                  custody_chain_link: e.target.value.length > 0 ? e.target.value : undefined,
                })
              }
              helperText="Optional. Link this acquisition record to a specific transition."
            >
              <MenuItem value="">
                <em>(none)</em>
              </MenuItem>
              {custodyChain.map((c) => (
                <MenuItem key={c.id} value={c.id}>
                  {c.kind} — {c.id}
                </MenuItem>
              ))}
            </TextField>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" onClick={handleSubmit} disabled={submitDisabled}>
          {initialRecord ? 'Save changes' : 'Add record'}
        </Button>
      </DialogActions>
    </AppDialog>
  );
}
