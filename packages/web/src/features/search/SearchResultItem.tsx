import { Box, Chip, ListItem, ListItemButton, ListItemText, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router';
import { sanitizeSnippet } from './sanitize-snippet';
import { routeForEntity } from './entity-route';
import type { SearchHit } from '../../api/search';

interface TypeChipSpec {
  label: string;
  color: 'primary' | 'secondary' | 'default' | 'info' | 'warning';
}

const TYPE_CHIP: Record<SearchHit['type'], TypeChipSpec> = {
  person: { label: 'Person', color: 'primary' },
  source: { label: 'Source', color: 'secondary' },
  artifact: { label: 'Artifact', color: 'default' },
  place: { label: 'Place', color: 'info' },
  event: { label: 'Event', color: 'warning' },
  // P2 review patch: Smart Groups are FTS-indexed via the upsertEntity
  // `display_name` column (their `name` frontmatter field). Without this
  // entry, `TYPE_CHIP[hit.type]` was undefined and `chip.label` threw.
  smart_group: { label: 'Smart Group', color: 'default' },
};

interface SearchResultItemProps {
  hit: SearchHit;
}

/**
 * Story 8.1 AC6/AC10 — one search-result row.
 *
 * Type chip + entity name + sanitized snippet. The whole row navigates to
 * the entity detail page on click (Enter key works too via ListItemButton's
 * default keyboard handling). Event IDs are non-clickable (no detail page
 * in v0.5 — matches `EntityLink`'s event behaviour).
 */
export function SearchResultItem({ hit }: SearchResultItemProps) {
  const chip = TYPE_CHIP[hit.type];
  const route = routeForEntity(hit.id);
  const sanitized = sanitizeSnippet(hit.snippet);

  const visibleName = hit.displayName || hit.id;
  const content = (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Chip label={chip.label} size="small" color={chip.color} variant="outlined" />
        <Typography variant="body1" component="span">
          {visibleName}
        </Typography>
        {hit.type === 'event' && (
          <Typography variant="caption" color="text.secondary">
            (event)
          </Typography>
        )}
      </Box>
      <Typography
        variant="body2"
        color="text.secondary"
        component="span"
        sx={{ '& mark': { backgroundColor: 'warning.light', color: 'inherit', px: 0.25 } }}
        dangerouslySetInnerHTML={{ __html: sanitized }}
      />
    </Box>
  );

  if (route) {
    return (
      <ListItemButton component={RouterLink} to={route} role="link">
        <ListItemText primary={content} />
      </ListItemButton>
    );
  }
  return (
    <ListItem>
      <ListItemText primary={content} />
    </ListItem>
  );
}
