import {
  Box,
  Pagination,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useSearchParams } from 'react-router';
import { useEffect } from 'react';
import { usePeopleList } from './use-people-list';
import { EntityLink, ProblemDetailsDisplay } from '../../ui';

const PAGE_SIZE = 50;

/**
 * Parse `?page` to a positive integer; return null if the param is missing,
 * empty, non-numeric, fractional, zero, or negative.
 */
function parsePageParam(raw: string | null): number | null {
  if (raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  if (!Number.isInteger(n)) return null;
  if (n < 1) return null;
  return n;
}

export function PeopleListView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const parsedPage = parsePageParam(searchParams.get('page'));
  const page = parsedPage ?? 1;
  const { query, totalPages } = usePeopleList({ page, pageSize: PAGE_SIZE });

  // URL normalization: when the URL has a bogus `page` value (NaN, negative,
  // fractional, past totalPages), rewrite it so refresh / share carries the
  // canonical value. `replace: true` so we don't pollute history.
  //
  // `searchParams` is deliberately NOT in the deps array — React Router v7
  // returns a new URLSearchParams instance each render, which combined with
  // setSearchParams in the body produces an infinite render loop. We snapshot
  // the boolean `hasPageParam` once per render and depend on that scalar.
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
    // Functional form preserves sibling query params (sort, filters, etc.)
    // that future stories will introduce. Replacing the whole search-params
    // object would silently drop them.
    setSearchParams((prev) => {
      prev.set('page', String(value));
      return prev;
    });
  };

  return (
    <Box>
      <Typography variant="h4" component="h2" gutterBottom>
        People
      </Typography>

      {query.isLoading && <PeopleListSkeleton />}

      {query.isError && <ProblemDetailsDisplay error={query.error} />}

      {query.isSuccess && (
        <>
          <TableContainer>
            <Table size="small" aria-label="people list">
              <TableHead>
                <TableRow>
                  <TableCell>Display Name</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {query.data.data.rows.length === 0 ? (
                  <TableRow>
                    <TableCell>
                      <Typography variant="body2" color="text.secondary">
                        No people in the archive yet.
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  query.data.data.rows.map((row) => (
                    <TableRow key={row.id} hover>
                      <TableCell>
                        {/* Story 2.4 patch P12: centralize through EntityLink.
                            Same a11y behavior (Tooltip + describeChild + real
                            RouterLink) as the previous inline pattern, just
                            sourced from the shared ui/ primitive. */}
                        <EntityLink id={row.id} displayName={row.display_name} />
                      </TableCell>
                    </TableRow>
                  ))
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

function summarizePage(page: number, pageSize: number, rowCount: number, total: number): string {
  if (total === 0) return '0 people';
  const start = (page - 1) * pageSize + 1;
  const end = (page - 1) * pageSize + rowCount;
  return `Showing ${start.toLocaleString()}–${end.toLocaleString()} of ${total.toLocaleString()} people`;
}

function PeopleListSkeleton() {
  return (
    <TableContainer>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Display Name</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {Array.from({ length: 5 }).map((_, i) => (
            <TableRow key={i}>
              <TableCell>
                <Skeleton variant="text" width={`${60 - i * 5}%`} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

