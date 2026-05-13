import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  LinearProgress,
  Pagination,
  Stack,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import {
  listStagedWrites,
  type ListStagedWritesResponse,
} from '../../api/entities';
import { ProblemDetailsDisplay } from '../../ui';
import { ReviewQueueFilterBar } from './ReviewQueueFilterBar';
import { ReviewQueueTable } from './ReviewQueueTable';
import {
  parsePageFromSearchParams,
  useReviewQueueFilterStore,
  type ReviewQueueFilter,
} from './use-review-queue-filter-store';
import { useReviewQueueUrlSync } from './use-review-queue-url-sync';

/**
 * Story 7.3 — review queue page. Composes the filter bar (AC2), the
 * paginated table (AC1), and the URL ↔ store sync (AC3). Default pagination
 * = 50 rows per page; total drives MUI's `<Pagination>`.
 *
 * Filter changes invalidate the TanStack query (which is keyed on the
 * filter object), so the list refetches automatically.
 */

const PAGE_SIZE = 50;

function filterToHttpArgs(filter: ReviewQueueFilter, page: number) {
  return {
    status: filter.status.length > 0 ? filter.status : undefined,
    batch_id: filter.batchId.length > 0 ? filter.batchId : undefined,
    proposed_by_agent:
      filter.proposedByAgent.length > 0 ? filter.proposedByAgent : undefined,
    entity_type: filter.entityType === 'any' ? undefined : filter.entityType,
    surety: filter.surety === 'any' ? undefined : filter.surety,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  } as const;
}

export function ReviewQueueView() {
  // Story 7.3 review patch P4: pagination state is mirrored in the URL
  // (`?page=N`) so share-via-link and refresh preserve position. We
  // initialize from the first searchParams snapshot to avoid a flash of
  // page=1 before url-sync hydrates.
  const [searchParamsInitial] = useSearchParams();
  const [page, setPage] = useState(() => parsePageFromSearchParams(searchParamsInitial));
  useReviewQueueUrlSync(page, setPage);
  const filter = useReviewQueueFilterStore((s) => s.filter);
  const reset = useReviewQueueFilterStore((s) => s.reset);

  const args = filterToHttpArgs(filter, page);
  const query = useQuery<ListStagedWritesResponse>({
    // Spread `args` into the key so changing any filter / pagination
    // triggers a refetch.
    queryKey: ['review-queue', args],
    queryFn: async () => {
      const result = await listStagedWrites(args);
      return result.data;
    },
    staleTime: 30_000,
  });

  const total = query.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rows = query.data?.rows ?? [];

  return (
    <Box>
      <Stack direction="row" sx={{ alignItems: 'baseline', mb: 1 }} spacing={2}>
        <Typography variant="h4" component="h1">
          Review queue
        </Typography>
        {query.data !== undefined && (
          <Typography variant="caption" color="text.secondary">
            {total} staged write{total === 1 ? '' : 's'} matching
          </Typography>
        )}
      </Stack>

      <ReviewQueueFilterBar />

      {/* AC9: discrete loading bar during filter-change refetches. */}
      {query.isFetching && !query.isLoading && <LinearProgress sx={{ mb: 1 }} />}

      {query.isError ? (
        <ProblemDetailsDisplay error={query.error} />
      ) : query.isLoading ? (
        <ReviewQueueTable rows={[]} isLoading />
      ) : rows.length === 0 ? (
        <Alert
          severity="info"
          action={
            <Button color="inherit" size="small" onClick={reset}>
              Clear all filters
            </Button>
          }
        >
          No staged writes match these filters.
        </Alert>
      ) : (
        <ReviewQueueTable rows={rows} />
      )}

      {pageCount > 1 && (
        <Stack direction="row" sx={{ justifyContent: 'center', mt: 2 }}>
          <Pagination
            count={pageCount}
            page={page}
            onChange={(_e, p) => setPage(p)}
            color="primary"
            shape="rounded"
          />
        </Stack>
      )}
    </Box>
  );
}
