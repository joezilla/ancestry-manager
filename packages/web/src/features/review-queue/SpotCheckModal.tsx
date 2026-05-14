import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import {
  listStagedWrites,
  type ListStagedWritesResponse,
  type StagedWriteRowDto,
} from '../../api/entities';
import { EntityLink, ProblemDetailsDisplay, useListKeyboard } from '../../ui';
import { ApiError } from '../../api';
import type { ReviewQueueFilter } from './use-review-queue-filter-store';

const SAMPLE_SIZE = 30;
const FETCH_LIMIT = 500;

/**
 * Story 7.5 — informational spot-check modal (AC6).
 *
 * Samples up to 30 rows from the CURRENT FILTER (not the selection). Marks
 * are per-row local state; closing discards. The parent decides what to do
 * next (typically click Approve in `<BulkActionBar>`).
 */
export interface SpotCheckModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly filter: ReviewQueueFilter;
  /**
   * Optional shuffle override for tests. Returns the input array randomly
   * reordered; defaults to a Fisher-Yates pass using Math.random().
   */
  readonly shuffleFn?: <T>(arr: readonly T[]) => T[];
}

function defaultShuffle<T>(arr: readonly T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

function relativeTime(isoString: string): string {
  const t = new Date(isoString).getTime();
  if (Number.isNaN(t)) return isoString;
  const diff = Math.floor((Date.now() - t) / 1000);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86_400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86_400)}d ago`;
}

function previewPayload(row: StagedWriteRowDto): string {
  // The list endpoint doesn't carry the payload; we render a small operation
  // + target chip preview here. Full diff lives on the detail page.
  return `${row.operation}${row.target_entity ? ` → ${row.target_entity}` : ''}`;
}

export function SpotCheckModal({
  open,
  onClose,
  filter,
  shuffleFn = defaultShuffle,
}: SpotCheckModalProps) {
  const filterArgs = useMemo(
    () => ({
      status: filter.status.length > 0 ? filter.status : undefined,
      batch_id: filter.batchId.length > 0 ? filter.batchId : undefined,
      proposed_by_agent:
        filter.proposedByAgent.length > 0 ? filter.proposedByAgent : undefined,
      entity_type: filter.entityType === 'any' ? undefined : filter.entityType,
      surety: filter.surety === 'any' ? undefined : filter.surety,
      limit: FETCH_LIMIT,
    }),
    [filter],
  );

  const query = useQuery<ListStagedWritesResponse, ApiError>({
    queryKey: ['review-queue-spotcheck', filterArgs],
    queryFn: async () => {
      const r = await listStagedWrites(filterArgs);
      return r.data;
    },
    staleTime: 0,
    gcTime: 0,
    enabled: open,
  });

  // Snapshot the first successful result for the open session into a ref so
  // background refetches (e.g. tab focus) don't re-shuffle the visible sample
  // out from under the user. Reset on close transition.
  const allRowsRef = useRef<StagedWriteRowDto[]>([]);
  const [snapshotVersion, setSnapshotVersion] = useState(0);
  useEffect(() => {
    if (open && allRowsRef.current.length === 0 && query.data?.rows && query.data.rows.length > 0) {
      allRowsRef.current = query.data.rows;
      setSnapshotVersion((v) => v + 1);
    }
    if (!open) {
      if (allRowsRef.current.length !== 0) {
        allRowsRef.current = [];
        setSnapshotVersion(0);
      }
    }
  }, [open, query.data?.rows]);

  // Shuffle + slice exactly once per open session — keyed on snapshotVersion
  // so the order is deterministic for the modal's open lifetime.
  const sampleRows = useMemo(() => {
    if (!open || allRowsRef.current.length === 0) return [];
    return shuffleFn(allRowsRef.current).slice(0, SAMPLE_SIZE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, snapshotVersion]);

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [marks, setMarks] = useState<Map<string, 'ok' | 'question'>>(() => new Map());
  useEffect(() => {
    if (open) {
      setSelectedIndex(0);
      setMarks(new Map());
    }
  }, [open]);

  useListKeyboard({
    items: sampleRows,
    selectedIndex,
    onSelect: setSelectedIndex,
    enabled: open,
  });

  // Local listener for Space (toggle ✓), Shift+Space (toggle ✗), Esc (close).
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent): void {
      if (e.target instanceof Element) {
        if (
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) ||
          e.target.closest('[contenteditable=""], [contenteditable="true"]') !== null
        ) {
          return;
        }
      }
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key === ' ') {
        const row = sampleRows[selectedIndex];
        if (!row) return;
        e.preventDefault();
        setMarks((prev) => {
          const next = new Map(prev);
          const want = e.shiftKey ? 'question' : 'ok';
          if (next.get(row.request_id) === want) {
            next.delete(row.request_id);
          } else {
            next.set(row.request_id, want);
          }
          return next;
        });
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, sampleRows, selectedIndex, onClose]);

  const total = query.data?.total ?? 0;
  const headerSuffix =
    total < SAMPLE_SIZE
      ? ` (${total} total in filter)`
      : ` (${SAMPLE_SIZE} of ${total})`;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>
        Spot-check sample{headerSuffix}
      </DialogTitle>
      <DialogContent dividers>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mb: 1 }}
        >
          Marks are informational — close to take action.
        </Typography>
        {query.isLoading && <LinearProgress aria-label="loading spot-check sample" />}
        {query.isError && <ProblemDetailsDisplay error={query.error} />}
        {!query.isLoading && !query.isError && sampleRows.length === 0 && (
          <Alert severity="info">No items match the current filter.</Alert>
        )}
        {sampleRows.length > 0 && (
          <Stack spacing={0.5}>
            {sampleRows.map((row, i) => {
              const isSelected = i === selectedIndex;
              const mark = marks.get(row.request_id);
              return (
                <Box
                  key={row.request_id}
                  data-testid={`spot-check-row-${row.request_id}`}
                  sx={{
                    px: 1,
                    py: 1,
                    borderRadius: 1,
                    backgroundColor: isSelected ? 'action.selected' : undefined,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                  }}
                  onClick={() => setSelectedIndex(i)}
                >
                  <Box sx={{ flex: 1 }}>
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline' }}>
                      <Typography
                        variant="body2"
                        sx={{ fontFamily: 'monospace', fontSize: 12 }}
                      >
                        {row.operation}
                      </Typography>
                      {row.target_entity && <EntityLink id={row.target_entity} />}
                      {row.surety && (
                        <Chip label={row.surety} size="small" variant="outlined" />
                      )}
                    </Stack>
                    <Tooltip title={row.proposed_at}>
                      <Box
                        component="time"
                        dateTime={row.proposed_at}
                        tabIndex={0}
                        aria-label={`proposed at ${row.proposed_at}`}
                        sx={{ fontSize: 11, color: 'text.secondary' }}
                      >
                        {relativeTime(row.proposed_at)} · {row.batch_id}
                      </Box>
                    </Tooltip>
                    <Typography variant="caption" color="text.secondary">
                      {previewPayload(row)}
                    </Typography>
                  </Box>
                  <IconButton
                    size="small"
                    aria-label={`mark ${row.request_id} ok`}
                    color={mark === 'ok' ? 'success' : 'default'}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMarks((prev) => {
                        const next = new Map(prev);
                        if (next.get(row.request_id) === 'ok') {
                          next.delete(row.request_id);
                        } else {
                          next.set(row.request_id, 'ok');
                        }
                        return next;
                      });
                    }}
                  >
                    ✓
                  </IconButton>
                  <IconButton
                    size="small"
                    aria-label={`mark ${row.request_id} questionable`}
                    color={mark === 'question' ? 'error' : 'default'}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMarks((prev) => {
                        const next = new Map(prev);
                        if (next.get(row.request_id) === 'question') {
                          next.delete(row.request_id);
                        } else {
                          next.set(row.request_id, 'question');
                        }
                        return next;
                      });
                    }}
                  >
                    ✗
                  </IconButton>
                </Box>
              );
            })}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close and run bulk action</Button>
      </DialogActions>
    </Dialog>
  );
}
