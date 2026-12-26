import { useMemo, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import AddIcon from '@mui/icons-material/Add';
import { EntityLink, ProvenanceBadge } from '../../ui';
import { formatPreciseDate } from '../../ui/format-precise-date';
import { renderCitations } from '../../ui/render-citations';
import type {
  AcquisitionMethod,
  AcquisitionRecord,
  CustodyChainEntry,
  DateValue,
} from '../person/types';
import { AcquisitionRecordEditor } from './AcquisitionRecordEditor';
import { Can } from '../../auth/Can';

/**
 * Story 4.3 — read-side list for `acquisition_records[]`. Sorts by `date`
 * (open-ended `date` sorts to the bottom); within same-date, by `id`.
 * Hosts the `<AcquisitionRecordEditor>` dialog for add/edit and a confirm
 * dialog for delete. Backstory renders as plain text in v0.5 (markdown
 * substitution is deferred per the story's open-question 1).
 */

export interface AcquisitionRecordsListProps {
  readonly records: AcquisitionRecord[];
  readonly custodyChain: CustodyChainEntry[];
  readonly onRecordsChange: (next: AcquisitionRecord[]) => void;
  readonly disabled?: boolean;
}

const METHOD_LABEL: Record<AcquisitionMethod, string> = {
  gift: 'Gift',
  inheritance: 'Inheritance',
  purchase: 'Purchase',
  found: 'Found',
  loan: 'Loan',
  commission: 'Commission',
  unknown: 'Unknown',
};

function sortKey(r: AcquisitionRecord): string {
  const d = r.date as DateValue | undefined;
  if (!d) return `9::${r.id}`;
  const v = d.precision === 'between' ? d.from : (d as { value: string }).value;
  return `0::${v}::${r.id}`;
}

export function AcquisitionRecordsList({
  records,
  custodyChain,
  onRecordsChange,
  disabled = false,
}: AcquisitionRecordsListProps) {
  const [editing, setEditing] = useState<AcquisitionRecord | null>(null);
  const [adding, setAdding] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  // De-duplicate by id — defensive (see CustodyChainTimeline rationale).
  const sorted = useMemo(() => {
    const seen = new Map<string, AcquisitionRecord>();
    for (const r of records) if (!seen.has(r.id)) seen.set(r.id, r);
    return [...seen.values()].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  }, [records]);

  function openAdd(): void {
    setEditing(null);
    setAdding(true);
  }
  function openEdit(r: AcquisitionRecord): void {
    setAdding(false);
    setEditing(r);
  }

  function handleSubmit(record: AcquisitionRecord): void {
    if (editing) {
      onRecordsChange(records.map((r) => (r.id === record.id ? record : r)));
    } else {
      onRecordsChange([...records, record]);
    }
    setAdding(false);
    setEditing(null);
  }

  function handleConfirmDelete(): void {
    if (!pendingDeleteId) return;
    onRecordsChange(records.filter((r) => r.id !== pendingDeleteId));
    setPendingDeleteId(null);
  }

  if (records.length === 0) {
    return (
      <Box>
        <Box
          sx={{
            py: 3,
            px: 2,
            border: '1px dashed',
            borderColor: 'divider',
            borderRadius: 1,
            textAlign: 'center',
          }}
        >
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            No acquisition records yet. Add one to capture how this artifact came into
            the family&apos;s hands.
          </Typography>
          <Can cap="write">
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={openAdd}
              disabled={disabled}
            >
              Add acquisition record
            </Button>
          </Can>
        </Box>
        <AcquisitionRecordEditor
          open={adding}
          custodyChain={custodyChain}
          onCancel={() => setAdding(false)}
          onSubmit={handleSubmit}
          isSaving={disabled}
        />
      </Box>
    );
  }

  return (
    <Box>
      <Stack spacing={1.5}>
        {sorted.map((r) => (
          <Box
            key={r.id}
            id={r.id}
            sx={{
              p: 2,
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: 1,
              backgroundColor: 'var(--elev-1, transparent)',
              // Smooth target highlight when navigated to via the
              // chain-entry adjacency badge (CSS :target pseudo-class).
              '&:target': {
                outline: '2px solid',
                outlineColor: 'primary.main',
                outlineOffset: 2,
              },
            }}
          >
            <Stack
              direction="row"
              spacing={1}
              sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}
            >
              <Chip
                label={METHOD_LABEL[r.method]}
                size="small"
                color="primary"
                variant="outlined"
              />
              {r.from_person_id && (
                <>
                  <Typography variant="body2" color="text.secondary">
                    from
                  </Typography>
                  <EntityLink id={r.from_person_id} />
                </>
              )}
              <Box sx={{ flexGrow: 1 }} />
              <Tooltip title={`Added ${r.created}`}>
                <Box component="span">
                  <ProvenanceBadge by={r.created_by} />
                </Box>
              </Tooltip>
              <Can cap="write">
                <IconButton
                  size="small"
                  aria-label={`edit acquisition record ${r.id}`}
                  onClick={() => openEdit(r)}
                  disabled={disabled}
                >
                  <EditIcon fontSize="small" />
                </IconButton>
              </Can>
              <Can cap="write">
                <IconButton
                  size="small"
                  aria-label={`remove acquisition record ${r.id}`}
                  onClick={() => setPendingDeleteId(r.id)}
                  disabled={disabled}
                >
                  <DeleteIcon fontSize="small" />
                </IconButton>
              </Can>
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {r.date ? formatPreciseDate(r.date as DateValue) : '(no date recorded)'}
              {r.location ? ` · ${r.location}` : ''}
              {r.price ? ` · ${r.price}` : ''}
            </Typography>
            {r.backstory && (
              <Typography
                variant="body2"
                sx={{ mt: 1, whiteSpace: 'pre-wrap' }}
              >
                {renderCitations(r.backstory)}
              </Typography>
            )}
            {r.custody_chain_link && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                → linked to custody-chain entry {r.custody_chain_link}
              </Typography>
            )}
          </Box>
        ))}
      </Stack>

      <Box sx={{ mt: 2 }}>
        <Can cap="write">
          <Button
            startIcon={<AddIcon />}
            onClick={() => setAdding(true)}
            disabled={disabled}
          >
            Add acquisition record
          </Button>
        </Can>
      </Box>

      <AcquisitionRecordEditor
        open={adding || editing !== null}
        initialRecord={editing ?? undefined}
        custodyChain={custodyChain}
        onCancel={() => {
          setAdding(false);
          setEditing(null);
        }}
        onSubmit={handleSubmit}
        isSaving={disabled}
      />

      <Dialog open={pendingDeleteId !== null} onClose={() => setPendingDeleteId(null)}>
        <DialogTitle>Remove this acquisition record?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            The backstory and citations will be lost.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingDeleteId(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={handleConfirmDelete}>
            Remove record
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
