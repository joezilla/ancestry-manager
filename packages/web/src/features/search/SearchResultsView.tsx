import { useSearchParams } from 'react-router';
import {
  Box,
  FormControlLabel,
  List,
  Skeleton,
  Stack,
  Switch,
  Typography,
} from '@mui/material';
import { ProblemDetailsDisplay } from '../../ui';
import { SaveSmartGroupButton } from '../smart-groups';
import { SearchResultItem } from './SearchResultItem';
import { AttachmentSearchResultItem } from './AttachmentSearchResultItem';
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
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const trimmed = q.trim();
  // Story 14.6 — `?include_attachments=true` opt-in toggle. Off by default
  // (Epic 8 back-compat for any direct-URL bookmarks predating 14.6).
  // Review patch P12 — accept both `'true'` and `'1'` (case-insensitive)
  // to match server-side `parseIncludeAttachments`. Otherwise a bookmark
  // with `?include_attachments=1` fetches attachment hits but the toggle
  // UI stays off — visual/state mismatch.
  const includeAttachments = (() => {
    const raw = params.get('include_attachments');
    if (raw === null) return false;
    const v = raw.toLowerCase();
    return v === 'true' || v === '1';
  })();
  const query = useSearchQuery(trimmed, includeAttachments);
  const attachmentHits = query.data?.attachmentHits ?? [];

  const onToggleAttachments = (
    _event: React.ChangeEvent<HTMLInputElement>,
    checked: boolean,
  ): void => {
    // Review patch P15 — function-updater form avoids losing intermediate
    // state if the user rapid-toggles before re-render.
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (checked) next.set('include_attachments', 'true');
      else next.delete('include_attachments');
      return next;
    });
  };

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
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          {/* Story 14.6 — toggle persists to URL so the choice survives reloads + bookmarks. */}
          <FormControlLabel
            control={
              <Switch
                checked={includeAttachments}
                onChange={onToggleAttachments}
                data-testid="include-attachments-toggle"
              />
            }
            label="Search inside attachments"
          />
          {/* Story 8.2 — "Save as Smart Group" affordance. */}
          <SaveSmartGroupButton query={trimmed} />
        </Stack>
      </Stack>

      {query.isLoading && (
        <Stack spacing={1}>
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={56} />
          ))}
        </Stack>
      )}

      {query.isError && <ProblemDetailsDisplay error={query.error} />}

      {query.isSuccess &&
        query.data.hits.length === 0 &&
        attachmentHits.length === 0 && (
          <Typography variant="body1" color="text.secondary">
            No matches for &ldquo;{q}&rdquo;. Try a broader term, a prefix like{' '}
            <Typography component="code" sx={{ fontFamily: 'var(--font-mono)' }}>
              joh*
            </Typography>
            , or remove operators.
          </Typography>
        )}

      {query.isSuccess && (query.data.hits.length > 0 || attachmentHits.length > 0) && (
        <Stack spacing={3}>
          {query.data.hits.length > 0 && (
            <Box data-testid="entity-results-section">
              <Typography variant="h6" component="h2" gutterBottom>
                Entity results ({query.data.hits.length})
              </Typography>
              <List>
                {query.data.hits.map((hit) => (
                  <SearchResultItem key={hit.id} hit={hit} />
                ))}
              </List>
            </Box>
          )}
          {includeAttachments && attachmentHits.length > 0 && (
            <Box data-testid="attachment-results-section">
              <Typography variant="h6" component="h2" gutterBottom>
                Attachment content ({attachmentHits.length})
              </Typography>
              <List>
                {attachmentHits.map((hit) => (
                  <AttachmentSearchResultItem
                    key={`${hit.attachment_id}-${hit.page_number}`}
                    hit={hit}
                  />
                ))}
              </List>
            </Box>
          )}
        </Stack>
      )}
    </Box>
  );
}
