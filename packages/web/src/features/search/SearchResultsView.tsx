import { useSearchParams } from 'react-router';
import { Box, List, Skeleton, Stack, Typography } from '@mui/material';
import { ProblemDetailsDisplay } from '../../ui';
import { SaveSmartGroupButton } from '../smart-groups';
import { SearchResultItem } from './SearchResultItem';
import { useSearchQuery } from './use-search-query';

/**
 * Story 8.1 — `/search` results page.
 *
 * Three states per AC14:
 *   1. Empty query → prompt copy ("Type a term to search.").
 *   2. Loading → 5 skeleton rows.
 *   3. Resolved → list of `<SearchResultItem>` rows, or a "no matches" copy
 *      if zero hits.
 */
export function SearchResultsView() {
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  const trimmed = q.trim();
  const query = useSearchQuery(trimmed);

  if (trimmed.length === 0) {
    return (
      <Box>
        <Typography variant="h5" component="h1" gutterBottom>
          Search
        </Typography>
        <Typography variant="body1" color="text.secondary">
          Type a term in the search bar above. Phrase matching, AND/OR/NOT, and{' '}
          <Typography component="code" sx={{ fontFamily: 'var(--font-mono)' }}>
            joh*
          </Typography>{' '}
          prefix all work.
        </Typography>
      </Box>
    );
  }

  return (
    <Box>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1}
        sx={{
          mb: 2,
          justifyContent: 'space-between',
          alignItems: { xs: 'flex-start', sm: 'center' },
        }}
      >
        <Typography variant="h5" component="h1">
          Search results for &ldquo;{q}&rdquo;
        </Typography>
        {/* Story 8.2 — "Save as Smart Group" affordance. */}
        <SaveSmartGroupButton query={trimmed} />
      </Stack>

      {query.isLoading && (
        <Stack spacing={1}>
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={56} />
          ))}
        </Stack>
      )}

      {query.isError && <ProblemDetailsDisplay error={query.error} />}

      {query.isSuccess && query.data.hits.length === 0 && (
        <Typography variant="body1" color="text.secondary">
          No matches for &ldquo;{q}&rdquo;. Try a broader term, a prefix like{' '}
          <Typography component="code" sx={{ fontFamily: 'var(--font-mono)' }}>
            joh*
          </Typography>
          , or remove operators.
        </Typography>
      )}

      {query.isSuccess && query.data.hits.length > 0 && (
        <List>
          {query.data.hits.map((hit) => (
            <SearchResultItem key={hit.id} hit={hit} />
          ))}
        </List>
      )}
    </Box>
  );
}
