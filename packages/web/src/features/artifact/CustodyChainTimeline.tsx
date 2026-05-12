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
import type { CustodyChainEntry, CustodyChainKind, DateValue } from '../person/types';
import { CustodyChainEditor } from './CustodyChainEditor';

/**
 * Story 4.2 — read-side timeline for `custody_chain[]`. Sorts entries by
 * `from` (open-ended sorts to the start), with `kind`'s natural order as
 * tiebreaker. Hosts the `<CustodyChainEditor>` dialog for add/edit and a
 * confirm dialog for delete.
 *
 * The component is "controlled-ish" — it owns the dialog state but never
 * mutates the chain. All changes are reported up via `onChainChange` and
 * the parent stages the write.
 */

export interface CustodyChainTimelineProps {
  readonly chain: CustodyChainEntry[];
  readonly onChainChange: (nextChain: CustodyChainEntry[]) => void;
  readonly disabled?: boolean;
}

const KIND_ORDER: Record<CustodyChainKind, number> = {
  'made-by': 0,
  'owned-by': 1,
  'inherited-by': 2,
  'currently-held-by': 3,
  'loaned-to': 4,
  'sold-to': 5,
  'donated-to': 6,
  lost: 7,
};

const KIND_LABEL: Record<CustodyChainKind, string> = {
  'made-by': 'Made by',
  'owned-by': 'Owned by',
  'inherited-by': 'Inherited by',
  'currently-held-by': 'Currently held by',
  'loaned-to': 'Loaned to',
  lost: 'Lost',
  'sold-to': 'Sold to',
  'donated-to': 'Donated to',
};

function sortKey(e: CustodyChainEntry): string {
  // Open-ended `from` sorts to the start (empty string < any date string).
  const f = (e.from as DateValue | undefined);
  if (!f) return `0::${KIND_ORDER[e.kind]}::${e.id}`;
  // Use precision-appropriate string; for YYYY/YYYY-MM/YYYY-MM-DD lex order works.
  const v =
    f.precision === 'between' ? f.from : (f as { value: string }).value;
  return `1::${v}::${KIND_ORDER[e.kind]}::${e.id}`;
}

export function CustodyChainTimeline({
  chain,
  onChainChange,
  disabled = false,
}: CustodyChainTimelineProps) {
  const [editing, setEditing] = useState<CustodyChainEntry | null>(null);
  const [adding, setAdding] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const sorted = useMemo(
    () => [...chain].sort((a, b) => sortKey(a).localeCompare(sortKey(b))),
    [chain],
  );

  function handleSubmit(entry: CustodyChainEntry): void {
    if (editing) {
      onChainChange(chain.map((e) => (e.id === entry.id ? entry : e)));
    } else {
      onChainChange([...chain, entry]);
    }
    setAdding(false);
    setEditing(null);
  }

  function handleConfirmDelete(): void {
    if (!pendingDeleteId) return;
    onChainChange(chain.filter((e) => e.id !== pendingDeleteId));
    setPendingDeleteId(null);
  }

  if (chain.length === 0) {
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
            No custody chain recorded yet. Use &quot;Add custody link&quot; to record who made,
            owned, inherited, or currently holds this artifact.
          </Typography>
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={() => setAdding(true)}
            disabled={disabled}
          >
            Add custody link
          </Button>
        </Box>
        <CustodyChainEditor
          open={adding}
          onCancel={() => setAdding(false)}
          onSubmit={handleSubmit}
        />
      </Box>
    );
  }

  return (
    <Box>
      <Stack spacing={1.5}>
        {sorted.map((e) => (
          <Box
            key={e.id}
            sx={{
              p: 2,
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: 1,
              backgroundColor: 'var(--elev-1, transparent)',
            }}
          >
            <Stack
              direction="row"
              spacing={1}
              sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}
            >
              <Chip label={KIND_LABEL[e.kind]} size="small" color="primary" variant="outlined" />
              {e.person_id ? (
                <EntityLink id={e.person_id} />
              ) : e.person_name_freeform ? (
                <Typography variant="body2" sx={{ fontStyle: 'italic' }}>
                  {e.person_name_freeform}
                </Typography>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  (unknown custodian)
                </Typography>
              )}
              <Box sx={{ flexGrow: 1 }} />
              <Tooltip title={`Added ${e.created}`}>
                <Box component="span">
                  <ProvenanceBadge by={e.created_by} />
                </Box>
              </Tooltip>
              <IconButton
                size="small"
                aria-label={`edit custody-chain entry ${e.id}`}
                onClick={() => setEditing(e)}
                disabled={disabled}
              >
                <EditIcon fontSize="small" />
              </IconButton>
              <IconButton
                size="small"
                aria-label={`remove custody-chain entry ${e.id}`}
                onClick={() => setPendingDeleteId(e.id)}
                disabled={disabled}
              >
                <DeleteIcon fontSize="small" />
              </IconButton>
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {e.from ? formatPreciseDate(e.from as DateValue) : '(no start date)'}
              {' – '}
              {e.kind === 'currently-held-by'
                ? 'present'
                : e.to
                  ? formatPreciseDate(e.to as DateValue)
                  : '(open)'}
              {' · '}
              <Box component="span" sx={{ textTransform: 'capitalize' }}>
                {e.surety} surety
              </Box>
            </Typography>
            {(e.evidence_refs?.length ?? 0) > 0 && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                Evidence: {e.evidence_refs!.join(', ')}
              </Typography>
            )}
          </Box>
        ))}
      </Stack>

      <Box sx={{ mt: 2 }}>
        <Button
          startIcon={<AddIcon />}
          onClick={() => setAdding(true)}
          disabled={disabled}
        >
          Add custody link
        </Button>
      </Box>

      <CustodyChainEditor
        open={adding || editing !== null}
        initialEntry={editing ?? undefined}
        onCancel={() => {
          setAdding(false);
          setEditing(null);
        }}
        onSubmit={handleSubmit}
      />

      <Dialog open={pendingDeleteId !== null} onClose={() => setPendingDeleteId(null)}>
        <DialogTitle>Remove this custody-chain entry?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            It will no longer appear on the timeline but the Persons and Sources it
            references remain unchanged.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingDeleteId(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={handleConfirmDelete}>
            Remove from chain
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
