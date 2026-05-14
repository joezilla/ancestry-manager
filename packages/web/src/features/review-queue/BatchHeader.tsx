import {
  Box,
  Card,
  Chip,
  IconButton,
  LinearProgress,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '../../api/client';
import { listStagedWrites } from '../../api/entities';

/**
 * Story 7.5 — `<BatchHeader>` (AC15).
 *
 * Renders a sticky info card above the review-queue table when the filter
 * is scoped to a SINGLE batch. Shows batch id, description, started-by /
 * started-at, and a counts breakdown over proposed/approved/rejected. The
 * progress bar derives from (approved + rejected) / total.
 *
 * v0.5 reuses the existing `/api/list_batches` route plus three
 * `list_staged_writes` fetches; no new server route is added.
 */

export interface BatchHeaderProps {
  /** The current `filter.batchId`. When empty, the component renders nothing. */
  readonly batchId: string;
}

interface BatchRowShape {
  batch_id: string;
  description: string | null;
  started_by_agent: string;
  started_at: string;
  finished_at: string | null;
  total_writes: number;
}

interface ListBatchesResult {
  batches: BatchRowShape[];
  total: number;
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

export function BatchHeader({ batchId }: BatchHeaderProps) {
  // Fetch the batch row via list_batches({status:'all'}); v0.5 has no
  // dedicated get_batch route. v1.0 may add one.
  const batchQuery = useQuery<ListBatchesResult>({
    queryKey: ['batch-header-list', batchId, 'all', 500],
    queryFn: async () => {
      const r = await apiGet<ListBatchesResult>('/api/list_batches?status=all&limit=500');
      return r.data;
    },
    enabled: batchId.length > 0,
    staleTime: 60_000,
  });

  const countsQuery = useQuery({
    queryKey: ['batch-header-counts', batchId],
    queryFn: async () => {
      const [proposed, approved, rejected] = await Promise.all([
        listStagedWrites({ batch_id: batchId, status: ['proposed'], limit: 500 }),
        listStagedWrites({ batch_id: batchId, status: ['approved'], limit: 500 }),
        listStagedWrites({ batch_id: batchId, status: ['rejected'], limit: 500 }),
      ]);
      return {
        proposed: proposed.data.total,
        approved: approved.data.total,
        rejected: rejected.data.total,
      };
    },
    enabled: batchId.length > 0,
    staleTime: 30_000,
  });

  if (batchId.length === 0) return null;

  const batch = batchQuery.data?.batches.find((b) => b.batch_id === batchId);
  const batchMissing = batchQuery.isSuccess && batch === undefined;
  const hasCountError = countsQuery.isError;
  const counts = countsQuery.data;
  const total = counts ? counts.proposed + counts.approved + counts.rejected : 0;
  const completed = counts ? counts.approved + counts.rejected : 0;
  const progress = total > 0 ? Math.round((completed / total) * 100) : 0;

  const copyToClipboard = () => {
    if (typeof navigator !== 'undefined' && 'clipboard' in navigator) {
      void navigator.clipboard?.writeText(batchId);
    }
  };

  return (
    <Card
      role="region"
      aria-label={`batch ${batchId} header`}
      sx={{
        position: 'sticky',
        top: 0,
        zIndex: 1,
        mb: 2,
        p: 2,
      }}
    >
      <Stack spacing={1.25}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography
            variant="body2"
            sx={{ fontFamily: 'monospace', fontSize: 13 }}
            title={batchId}
          >
            {batchId}
          </Typography>
          <Tooltip title="Copy batch id">
            <IconButton size="small" onClick={copyToClipboard} aria-label="copy batch id">
              <Box component="span" sx={{ fontSize: 14 }}>
                ⧉
              </Box>
            </IconButton>
          </Tooltip>
        </Stack>
        {batchMissing ? (
          <Typography variant="caption" color="text.secondary">
            (batch metadata unavailable — batch may be outside the first 500)
          </Typography>
        ) : (
          <>
            {batch?.description && (
              <Typography variant="body2">{batch.description}</Typography>
            )}
            {batch && (
              <Stack direction="row" spacing={2} sx={{ alignItems: 'baseline' }}>
                <Typography variant="caption" color="text.secondary">
                  Started by{' '}
                  <Box
                    component="span"
                    sx={{ fontFamily: 'monospace', fontSize: 11 }}
                  >
                    {batch.started_by_agent}
                  </Box>
                </Typography>
                <Tooltip title={batch.started_at}>
                  <Box
                    component="time"
                    dateTime={batch.started_at}
                    tabIndex={0}
                    aria-label={`started at ${batch.started_at}`}
                    sx={{ fontSize: 11, color: 'text.secondary' }}
                  >
                    {relativeTime(batch.started_at)}
                  </Box>
                </Tooltip>
              </Stack>
            )}
          </>
        )}
        {hasCountError ? (
          <Typography variant="caption" color="text.secondary">
            (counts unavailable — refresh to retry)
          </Typography>
        ) : (
          <>
            {counts && (
              <Stack direction="row" spacing={1}>
                <Chip
                  size="small"
                  variant="outlined"
                  label={`${counts.proposed} proposed`}
                  color="primary"
                />
                <Chip
                  size="small"
                  variant="outlined"
                  label={`${counts.approved} approved`}
                  color="success"
                />
                <Chip
                  size="small"
                  variant="outlined"
                  label={`${counts.rejected} rejected`}
                  color="error"
                />
                <Chip size="small" label={`${total} total`} />
              </Stack>
            )}
            {counts && total > 0 && (
              <Box>
                <LinearProgress
                  variant="determinate"
                  value={progress}
                  aria-label={`batch progress: ${progress}%`}
                />
                <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
                  {completed} of {total} processed ({progress}%)
                </Typography>
              </Box>
            )}
          </>
        )}
      </Stack>
    </Card>
  );
}
