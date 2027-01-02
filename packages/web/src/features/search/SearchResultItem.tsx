import { Box, Chip, ListItem, ListItemButton, ListItemText, Typography, useMediaQuery, useTheme } from '@mui/material';
import { Link as RouterLink } from '../../ui/Link';
import { sanitizeSnippet } from './sanitize-snippet';
import { routeForEntity } from './entity-route';
import type { SearchHit } from '../../api/search';
import { ChangeMark } from '../../ui/ChangeMark';

interface TypeChipSpec {
  label: string;
  color: 'primary' | 'secondary' | 'default' | 'info' | 'warning';
}

const TYPE_CHIP: Record<string, TypeChipSpec> = {
  person: { label: 'Person', color: 'primary' },
  source: { label: 'Source', color: 'secondary' },
  artifact: { label: 'Artifact', color: 'default' },
  place: { label: 'Place', color: 'info' },
  event: { label: 'Event', color: 'warning' },
  // Smart Groups are FTS-indexed via the upsertEntity
  // `display_name` column (their `name` frontmatter field). Without this
  // entry, `TYPE_CHIP[hit.type]` was undefined and `chip.label` threw.
  smart_group: { label: 'Smart Group', color: 'default' },
  attachment: { label: 'Document', color: 'default' },
  album: { label: 'Album', color: 'default' },
  photo: { label: 'Photo', color: 'default' },
  todo: { label: 'To-do', color: 'default' },
};

/** A record type the list doesn't know yet still shows, labelled by its type. */
function chipFor(type: string): TypeChipSpec {
  return TYPE_CHIP[type] ?? { label: type.replace(/_/g, ' '), color: 'default' };
}

/**
 * Where a hit opens. A document opens on the record it is attached to — a
 * source or artifact jumps straight to it, a person opens on their gallery.
 */
export function routeForHit(hit: SearchHit): string | null {
  if (hit.type !== 'attachment') return routeForEntity(hit.id);
  if (!hit.parent) return null;
  const base = routeForEntity(hit.parent.id);
  if (!base) return null;
  if (hit.parent.id.startsWith('P-')) return `${base}?tab=gallery`;
  return `${base}?attachment_id=${encodeURIComponent(hit.id)}`;
}

interface SearchResultItemProps {
  hit: SearchHit;
}

/**
 * One search-result row.
 *
 * Type chip + entity name + sanitized snippet. The whole row navigates to
 * the entity detail page on click (Enter key works too via ListItemButton's
 * default keyboard handling). Event IDs are non-clickable (no detail page
 * in v0.5 — matches `EntityLink`'s event behaviour).
 */
export function SearchResultItem({ hit }: SearchResultItemProps) {
  const chip = chipFor(hit.type);
  const route = routeForHit(hit);
  const wide = useMediaQuery(useTheme().breakpoints.up('sm'));
  const sanitized = sanitizeSnippet(hit.snippet);

  const visibleName = hit.displayName || hit.id;
  const content = (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Chip label={chip.label} size="small" color={chip.color} variant="outlined" />
        <Typography variant="body1" component="span">
          {visibleName}
        </Typography>
        {hit.type === 'attachment' && hit.parent && (
          <Typography variant="body2" color="text.secondary" component="span">
            in {hit.parent.displayName ?? hit.parent.id}
          </Typography>
        )}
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

  // The branch marker at the right: the chip, or the icon alone below 600 px (named by its phrase).
  // In a link row it is part of the row's name; a row with no page (an event) leaves it standing
  // alone, so it is a tab stop there.
  const mark = (
    <Box component="span" sx={{ display: 'inline-flex', ml: 1, '&:empty': { display: 'none' } }}>
      <ChangeMark id={hit.id} iconOnly={!wide} inRow={!!route} focusable={!route} testId={wide ? undefined : `change-mark-icon-${hit.id}`} />
    </Box>
  );
  if (route) {
    return (
      <ListItemButton component={RouterLink} to={route} role="link">
        <ListItemText primary={content} />
        {mark}
      </ListItemButton>
    );
  }
  return (
    <ListItem>
      <ListItemText primary={content} />
      {mark}
    </ListItem>
  );
}
