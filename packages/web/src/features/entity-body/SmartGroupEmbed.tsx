import { Alert, Box, Chip, List, Skeleton, Stack, Typography } from '@mui/material';
import { ProblemDetailsDisplay } from '../../ui';
import { useSearchQuery } from '../search/use-search-query';
import { SearchResultItem } from '../search/SearchResultItem';
import { useSmartGroupBySlug } from './use-smart-group-by-slug';

export interface SmartGroupEmbedProps {
  /**
   * The slug as it appeared inside the `{{smart-group: <slug>}}` directive.
   * Already pre-validated against `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` by
   * `EntityBodyContent`'s parser — this component receives only well-formed
   * slugs (the invalid-syntax case is rendered upstream). The strict regex
   * (no leading/trailing/double hyphens) matches `slugifyDisplayName`'s
   * output and the server-side validation.
   */
  readonly slug: string;
}

/**
 * Story 8.5 — inline Smart Group embed for entity body markdown.
 *
 * Resolves the slug via `useSmartGroupBySlug` (Task 3) and renders one of:
 *   - `<Skeleton>` rectangle while the slug lookup is in flight
 *   - `<ProblemDetailsDisplay>` on 5xx / network error (not collapsed into
 *     not_found per Rule 7 — no silent autocorrect)
 *   - "Embed not found: <slug>" Alert (AC #6 not_found)
 *   - "Embed ambiguous: <slug> matches N Smart Groups" Alert (AC #6 ambiguous)
 *   - The Smart Group's name + live FTS5 results when the slug resolves
 *     uniquely (matches `SmartGroupView`'s results-list rendering — uses the
 *     same `useSearchQuery` hook + `<SearchResultItem>` component).
 *
 * Multiple embeds with the same slug share a TanStack Query cache entry
 * (deduplication); independent slugs render independently (AC #7).
 */
export function SmartGroupEmbed({ slug }: SmartGroupEmbedProps) {
  const lookup = useSmartGroupBySlug(slug);

  if (lookup.isLoading) {
    return (
      <Box data-testid="smart-group-embed" data-slug={slug} sx={{ my: 2 }}>
        <Skeleton variant="rectangular" height={120} />
      </Box>
    );
  }

  if (lookup.isError) {
    return (
      <Box data-testid="smart-group-embed" data-slug={slug} sx={{ my: 2 }}>
        <ProblemDetailsDisplay error={lookup.error} />
      </Box>
    );
  }

  const result = lookup.data;
  if (!result) return null;

  if (result.kind === 'not_found') {
    return (
      <Box data-testid="smart-group-embed" data-slug={slug} data-kind="not_found" sx={{ my: 2 }}>
        <Alert severity="warning" variant="outlined">
          Embed not found: <code>{slug}</code>
        </Alert>
      </Box>
    );
  }

  if (result.kind === 'ambiguous') {
    return (
      <Box data-testid="smart-group-embed" data-slug={slug} data-kind="ambiguous" sx={{ my: 2 }}>
        <Alert severity="warning" variant="outlined">
          Embed ambiguous: <code>{slug}</code> matches {result.count} Smart Groups
        </Alert>
      </Box>
    );
  }

  return (
    <Box data-testid="smart-group-embed" data-slug={slug} data-kind="found" sx={{ my: 2 }}>
      <SmartGroupEmbedResults detail={result.detail} />
    </Box>
  );
}

interface SmartGroupEmbedResultsProps {
  readonly detail: { id: string; name: string; description?: string | undefined; query: { text: string } };
}

function SmartGroupEmbedResults({ detail }: SmartGroupEmbedResultsProps) {
  const results = useSearchQuery(detail.query.text);

  return (
    <Box
      sx={{
        border: '1px solid var(--border-1, rgba(0,0,0,0.12))',
        borderRadius: 'var(--radius-md, 8px)',
        p: 2,
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline', mb: 1, flexWrap: 'wrap' }}>
        <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>
          {detail.name}
        </Typography>
        <Chip
          label={detail.query.text}
          size="small"
          variant="outlined"
          sx={{ fontFamily: 'monospace' }}
        />
      </Stack>
      {detail.description && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {detail.description}
        </Typography>
      )}

      {results.isLoading && (
        <Stack spacing={0.5}>
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={48} />
          ))}
        </Stack>
      )}

      {results.isError && <ProblemDetailsDisplay error={results.error} />}

      {results.isSuccess && results.data.hits.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          No matches right now.
        </Typography>
      )}

      {results.isSuccess && results.data.hits.length > 0 && (
        <List dense>
          {results.data.hits.map((hit) => (
            <SearchResultItem key={hit.id} hit={hit} />
          ))}
        </List>
      )}
    </Box>
  );
}
