import {
  Box,
  Checkbox,
  Chip,
  Link as MuiLink,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { Link as RouterLink } from '../../ui/Link';
import { EntityLink, Icon, IdCopy, operationLabel } from '../../ui';
import type { StagedWriteRowDto } from '../../api/entities';
import { useReviewQueueSelectionStore } from './use-review-queue-selection-store';

/**
 * Story 7.3 — review-queue table. Renders one row per staged write with
 * `request_id` (monospace short), operation, target_entity (EntityLink),
 * proposed_by_agent (monospace), proposed_at (tooltip-wrapped relative
 * time), status chip, surety chip (when present), and an "Open" link
 * to the (Story 7.4) per-row detail page.
 */

export interface ReviewQueueTableProps {
  readonly rows: readonly StagedWriteRowDto[];
  readonly isLoading?: boolean;
}

const STATUS_COLOR: Record<StagedWriteRowDto['status'], 'default' | 'primary' | 'success' | 'error'> = {
  proposed: 'primary',
  approved: 'success',
  rejected: 'error',
};

export function relativeTime(isoString: string): string {
  const t = new Date(isoString).getTime();
  if (Number.isNaN(t)) return isoString;
  const diffMs = Date.now() - t;
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function ReviewQueueTable({ rows, isLoading = false }: ReviewQueueTableProps) {
  const selectedIds = useReviewQueueSelectionStore((s) => s.selectedIds);
  const toggle = useReviewQueueSelectionStore((s) => s.toggle);
  const setMany = useReviewQueueSelectionStore((s) => s.setMany);

  // Tri-state header math for the current page.
  const pageIds = rows.map((r) => r.request_id);
  const selectedOnPage = pageIds.filter((id) => selectedIds.has(id)).length;
  const allOnPageSelected = pageIds.length > 0 && selectedOnPage === pageIds.length;
  const someOnPageSelected = selectedOnPage > 0 && !allOnPageSelected;

  function onHeaderToggle() {
    if (allOnPageSelected) {
      setMany(pageIds, false);
    } else {
      setMany(pageIds, true);
    }
  }

  // Rootline 2.0, Story 32.5 (docs/ui/ui-rules.md §4.4): below `sm` the table becomes a list of cards.
  // Same value as theme.breakpoints.down('sm'); a plain query so it also works without a ThemeProvider.
  const narrow = useMediaQuery('(max-width: 599.98px)');
  if (narrow) {
    return (
      <Box component="ul" aria-label="review queue" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Box component="li" sx={{ display: 'flex', alignItems: 'center', px: 0.5 }}>
          <Checkbox
            size="small"
            checked={allOnPageSelected}
            indeterminate={someOnPageSelected}
            onChange={onHeaderToggle}
            slotProps={{ input: { 'aria-label': 'select all rows on this page' } }}
          />
          <Typography variant="body2" color="text.secondary">
            {selectedOnPage ? `${selectedOnPage} selected` : 'Select all on this page'}
          </Typography>
        </Box>
        {isLoading
          ? Array.from({ length: 3 }).map((_, i) => (
              <Box component="li" key={`skel-${i}`}>
                <Skeleton variant="rounded" height={84} />
              </Box>
            ))
          : rows.map((row) => {
              const picked = selectedIds.has(row.request_id);
              return (
                <Box
                  component="li"
                  key={row.request_id}
                  data-testid={`review-card-${row.request_id}`}
                  sx={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 0.5,
                    p: 1,
                    pr: 0.5,
                    borderRadius: 3,
                    bgcolor: 'var(--surface)',
                    border: picked ? '2px solid var(--primary-40)' : '1px solid var(--border-1)',
                  }}
                >
                  <Checkbox
                    size="small"
                    checked={picked}
                    onChange={() => toggle(row.request_id)}
                    slotProps={{ input: { 'aria-label': `select staged write ${row.request_id}` } }}
                  />
                  <Box sx={{ flex: 1, minWidth: 0, pt: 0.75 }}>
                    <MuiLink
                      component={RouterLink}
                      to={`/review-queue/${row.request_id}`}
                      underline="hover"
                      sx={{ fontWeight: 600, fontSize: 15, color: 'var(--fg-1)', display: 'block' }}
                      aria-label={`open staged write ${row.request_id} for review`}
                    >
                      {operationLabel(row.operation)}
                    </MuiLink>
                    <Box sx={{ fontSize: 14, mt: 0.25, overflowWrap: 'anywhere' }}>
                      {row.target_entity ? (
                        <EntityLink id={row.target_entity} displayName={row.target_name} />
                      ) : (
                        <Typography component="span" variant="body2" color="text.secondary">
                          New record
                        </Typography>
                      )}
                    </Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5, flexWrap: 'wrap', fontSize: 13, color: 'var(--fg-3)' }}>
                      <span>{relativeTime(row.proposed_at)}</span>
                      {row.status !== 'proposed' && <Chip label={row.status} color={STATUS_COLOR[row.status]} size="small" variant="outlined" />}
                      {row.surety && <Chip label={row.surety} size="small" variant="outlined" />}
                    </Box>
                  </Box>
                  <IdCopy id={row.request_id} size="medium" />
                </Box>
              );
            })}
      </Box>
    );
  }

  return (
    <TableContainer component={Box}>
      <Table size="small" aria-label="review queue">
        <TableHead>
          <TableRow>
            <TableCell padding="checkbox">
              <Checkbox
                size="small"
                checked={allOnPageSelected}
                indeterminate={someOnPageSelected}
                onChange={onHeaderToggle}
                slotProps={{
                  input: { 'aria-label': 'select all rows on this page' },
                }}
              />
            </TableCell>
            <TableCell>Change</TableCell>
            <TableCell>Target</TableCell>
            <TableCell>AI peer</TableCell>
            <TableCell>Proposed</TableCell>
            <TableCell>Status</TableCell>
            <TableCell>Surety</TableCell>
            <TableCell align="right">Action</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {isLoading
            ? Array.from({ length: 3 }).map((_, i) => (
                <TableRow key={`skel-${i}`}>
                  <TableCell colSpan={8}>
                    <Skeleton variant="text" width="80%" />
                  </TableCell>
                </TableRow>
              ))
            : rows.map((row) => (
                <TableRow
                  key={row.request_id}
                  hover
                  sx={{
                    backgroundColor: selectedIds.has(row.request_id)
                      ? 'action.selected'
                      : undefined,
                  }}
                >
                  <TableCell padding="checkbox">
                    <Checkbox
                      size="small"
                      checked={selectedIds.has(row.request_id)}
                      onChange={() => toggle(row.request_id)}
                      slotProps={{
                        input: {
                          'aria-label': `select staged write ${row.request_id}`,
                        },
                      }}
                    />
                  </TableCell>
                  {/* Rootline 2.0 (docs/ui/ui-rules.md §3): the change in words, its ID behind the tag icon. */}
                  <TableCell>
                    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                      <span title={row.operation}>{operationLabel(row.operation)}</span>
                      <IdCopy id={row.request_id} />
                    </Box>
                  </TableCell>
                  <TableCell>
                    {row.target_entity ? (
                      <EntityLink id={row.target_entity} displayName={row.target_name} showId />
                    ) : (
                      <Typography component="span" variant="caption" color="text.secondary">
                        (no target)
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: 11 }}>
                    {row.proposed_by_agent}
                  </TableCell>
                  <TableCell>
                    {/*
                      Story 7.3 review patch P8: wrap in `<time>` with an
                      aria-label of the absolute ISO so screen-reader and
                      keyboard users get the precise timestamp. tabIndex=0
                      makes the span focusable so the MUI Tooltip opens on
                      keyboard focus, not just hover.
                    */}
                    <Tooltip title={row.proposed_at}>
                      <Box
                        component="time"
                        dateTime={row.proposed_at}
                        tabIndex={0}
                        aria-label={`proposed at ${row.proposed_at}`}
                        sx={{ outline: 'none' }}
                      >
                        {relativeTime(row.proposed_at)}
                      </Box>
                    </Tooltip>
                  </TableCell>
                  <TableCell>
                    <Chip
                      label={row.status}
                      color={STATUS_COLOR[row.status]}
                      size="small"
                      variant={row.status === 'proposed' ? 'filled' : 'outlined'}
                    />
                  </TableCell>
                  <TableCell>
                    {row.surety ? (
                      <Chip label={row.surety} size="small" variant="outlined" />
                    ) : (
                      <Typography component="span" variant="caption" color="text.secondary">
                        —
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell align="right">
                    <MuiLink
                      component={RouterLink}
                      to={`/review-queue/${row.request_id}`}
                      underline="hover"
                      sx={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 0.25 }}
                      aria-label={`open staged write ${row.request_id} for review`}
                    >
                      Open
                      <Icon name="arrow_forward" style={{ fontSize: 16 }} />
                    </MuiLink>
                  </TableCell>
                </TableRow>
              ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
