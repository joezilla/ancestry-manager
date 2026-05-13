import {
  Box,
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
} from '@mui/material';
import { Link as RouterLink } from 'react-router';
import { EntityLink } from '../../ui';
import type { StagedWriteRowDto } from '../../api/entities';

/**
 * Story 7.3 — review-queue table. Renders one row per staged write with
 * `request_id` (monospace short), operation, target_entity (EntityLink),
 * proposed_by_agent (monospace), proposed_at (tooltip-wrapped relative
 * time), status chip, surety chip (when present), and an "Open →" link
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

function shortId(id: string): string {
  // Render the last 6 characters of a 26-char ULID for compactness.
  // The full id is still in the row's title attribute.
  return id.length > 6 ? `…${id.slice(-6)}` : id;
}

function relativeTime(isoString: string): string {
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
  return (
    <TableContainer component={Box}>
      <Table size="small" aria-label="review queue">
        <TableHead>
          <TableRow>
            <TableCell>Request</TableCell>
            <TableCell>Operation</TableCell>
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
                <TableRow key={row.request_id} hover>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }} title={row.request_id}>
                    {shortId(row.request_id)}
                  </TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>
                    {row.operation}
                  </TableCell>
                  <TableCell>
                    {row.target_entity ? (
                      <EntityLink id={row.target_entity} />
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
                      sx={{ fontSize: 13 }}
                      aria-label={`open staged write ${row.request_id} for review`}
                    >
                      Open →
                    </MuiLink>
                  </TableCell>
                </TableRow>
              ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
