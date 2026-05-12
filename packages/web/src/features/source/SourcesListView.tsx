import {
  Box,
  Chip,
  Pagination,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@mui/material';
import { useSearchParams } from 'react-router';
import { useEffect } from 'react';
import { useSourcesList } from './use-sources-list';
import { EntityLink, ProblemDetailsDisplay } from '../../ui';
import { formatRelativeTime } from '../dashboard/format-relative-time';
import type { EntityRow } from '../person/types';

const PAGE_SIZE = 50;

function parsePageParam(raw: string | null): number | null {
  if (raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) return null;
  return n;
}

/**
 * Story 3.1 — Sources List page.
 *
 * Mirrors PeopleListView's URL-driven pagination pattern (?page=N) so that
 * a refresh / share preserves the user's spot in the list. Sort is fixed at
 * created_desc — newest Sources surface first regardless of later edits.
 */
export function SourcesListView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const parsedPage = parsePageParam(searchParams.get('page'));
  const page = parsedPage ?? 1;
  const { query, totalPages } = useSourcesList({ page, pageSize: PAGE_SIZE });

  // URL normalization mirrors PeopleListView: rewrite bogus `?page` values so
  // refresh/share carries the canonical URL. `searchParams` is deliberately
  // NOT in the deps array — React Router returns a new instance per render.
  const hasPageParam = searchParams.has('page');
  useEffect(() => {
    if (parsedPage === null && hasPageParam) {
      setSearchParams(
        (prev) => {
          prev.set('page', '1');
          return prev;
        },
        { replace: true },
      );
      return;
    }
    if (query.isSuccess && page > totalPages) {
      setSearchParams(
        (prev) => {
          prev.set('page', String(totalPages));
          return prev;
        },
        { replace: true },
      );
    }
  }, [parsedPage, hasPageParam, page, query.isSuccess, totalPages, setSearchParams]);

  const handlePageChange = (_: unknown, value: number) => {
    setSearchParams((prev) => {
      prev.set('page', String(value));
      return prev;
    });
  };

  return (
    <Box>
      <Typography variant="h4" component="h2" gutterBottom>
        Sources
      </Typography>

      {query.isLoading && <SourcesListSkeleton />}
      {query.isError && <ProblemDetailsDisplay error={query.error} />}

      {query.isSuccess && (
        <>
          <TableContainer>
            <Table size="small" aria-label="sources list">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ width: 120 }}>Type</TableCell>
                  <TableCell>Title</TableCell>
                  <TableCell sx={{ width: 160 }}>Date attached</TableCell>
                  <TableCell>Tags</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {query.data.data.rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4}>
                      <Typography variant="body2" color="text.secondary">
                        No Sources recorded yet.
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  query.data.data.rows.map((row) => <SourceRow key={row.id} row={row} />)
                )}
              </TableBody>
            </Table>
          </TableContainer>

          <Box sx={{ mt: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="caption" color="text.secondary">
              {summarizePage(page, PAGE_SIZE, query.data.data.rows.length, query.data.data.total)}
            </Typography>
            <Pagination
              count={totalPages}
              page={page}
              onChange={handlePageChange}
              shape="rounded"
              size="small"
            />
          </Box>
        </>
      )}
    </Box>
  );
}

interface SourceRowProps {
  row: EntityRow;
}

function SourceRow({ row }: SourceRowProps) {
  // Story 3.1 D2 resolution: `source_type` + `tags` are now first-class
  // columns on EntityRow (schema extension + JSON-aggregation JOIN). The
  // fallback `'source'` chip stays for Sources captured before source_type
  // was added — null is a legitimate legacy state.
  const titleText = row.display_name?.trim() ? row.display_name : 'Untitled';
  const tags = row.tags;
  return (
    <TableRow hover>
      <TableCell>
        <Chip
          label={row.source_type ?? 'source'}
          size="small"
          variant="outlined"
          sx={{ textTransform: 'lowercase' }}
        />
      </TableCell>
      <TableCell>
        <EntityLink id={row.id} displayName={titleText} />
      </TableCell>
      <TableCell>
        <Tooltip title={row.created} describeChild>
          <Typography variant="caption" color="text.secondary">
            {formatRelativeTime(row.created)}
          </Typography>
        </Tooltip>
      </TableCell>
      <TableCell>
        {tags.length === 0 ? (
          <Typography variant="caption" color="text.secondary">
            —
          </Typography>
        ) : (
          <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', gap: 0.5 }}>
            {tags.map((t) => (
              <Chip key={t} label={t} size="small" variant="outlined" />
            ))}
          </Stack>
        )}
      </TableCell>
    </TableRow>
  );
}

function summarizePage(page: number, pageSize: number, rowCount: number, total: number): string {
  if (total === 0) return '0 sources';
  const start = (page - 1) * pageSize + 1;
  const end = (page - 1) * pageSize + rowCount;
  return `Showing ${start.toLocaleString()}–${end.toLocaleString()} of ${total.toLocaleString()} sources`;
}

function SourcesListSkeleton() {
  return (
    // P10: accessibility — announce the loading state to screen readers
    // rather than rendering silent visual skeletons.
    <TableContainer role="status" aria-busy="true" aria-label="Loading sources list">
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell sx={{ width: 120 }}>Type</TableCell>
            <TableCell>Title</TableCell>
            <TableCell sx={{ width: 160 }}>Date attached</TableCell>
            <TableCell>Tags</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {Array.from({ length: 5 }).map((_, i) => (
            <TableRow key={i}>
              <TableCell>
                <Skeleton variant="text" width={60} />
              </TableCell>
              <TableCell>
                <Skeleton variant="text" width={`${70 - i * 5}%`} />
              </TableCell>
              <TableCell>
                <Skeleton variant="text" width={80} />
              </TableCell>
              <TableCell>
                <Skeleton variant="text" width={120} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
