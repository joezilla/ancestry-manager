import {
  Box,
  Chip,
  ListItem,
  ListItemText,
  Stack,
  Typography,
} from '@mui/material';
import { Link as RouterLink } from '../../ui/Link';
import { Icon } from '../../ui';
import { sanitizeSnippet } from './sanitize-snippet';
import { routeForEntity } from './entity-route';
import { ICON_FOR_KIND } from '../person/modals/upload-helpers';
import type { AttachmentHitWithParent } from '../../api/search';

/**
 * Story 14.6 — One attachment-content search-result row.
 *
 * Layout:
 *   - Top row:     kind icon + filename + "Page N" chip + role chip
 *   - Middle row:  parent attribution — "in <Type> [parent_display_name]"
 *                  rendered as RouterLinks to each parent's detail page,
 *                  with `?attachment_id=AT-...&page=N` URL params so the
 *                  detail page can deep-link the PDFViewer to the matching
 *                  page (consumed by Source/Artifact view via Story 14.6
 *                  Task 7's `initialPage` plumbing).
 *   - Bottom row:  sanitized FTS5 snippet with `<mark>` highlights.
 *
 * Empty parents[] → renders "Unbound attachment" with no link (still shows
 * the snippet so the user sees the match).
 */

const ENTITY_TYPE_LABEL: Record<string, string> = {
  person: 'Person',
  source: 'Source',
  artifact: 'Artifact',
  place: 'Place',
  event: 'Event',
};

export interface AttachmentSearchResultItemProps {
  hit: AttachmentHitWithParent;
}

export function AttachmentSearchResultItem({ hit }: AttachmentSearchResultItemProps) {
  const sanitized = sanitizeSnippet(hit.snippet);
  const kind = hit.attachment_kind ?? 'bin';
  const iconName = ICON_FOR_KIND[kind] ?? ICON_FOR_KIND.bin;
  const filename = hit.attachment_filename ?? hit.attachment_id;
  // Deep-link only for PDFs (only kind with page-granular content today).
  const isPdf = hit.attachment_kind === 'doc';

  // Pick the first non-null-type parent for chip rendering; per-parent
  // RouterLinks below handle the navigation (the row wrapper is a plain
  // ListItem to avoid nested-anchor invalid HTML).
  const firstParent = hit.parents.find((p) => p.entity_type !== null);
  const deepLinkParams = new URLSearchParams({
    attachment_id: hit.attachment_id,
    ...(isPdf ? { page: String(hit.page_number) } : {}),
  });

  const content = (
    <Box
      data-testid="attachment-search-result"
      data-attachment-id={hit.attachment_id}
      data-page-number={String(hit.page_number)}
      sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Box sx={{ fontSize: 18, color: 'var(--fg-2)', display: 'inline-flex' }}>
          <Icon name={iconName} />
        </Box>
        <Typography variant="body1" component="span" sx={{ fontWeight: 500 }}>
          {filename}
        </Typography>
        {isPdf && (
          <Chip
            label={`Page ${hit.page_number}`}
            size="small"
            variant="outlined"
            data-testid="attachment-search-page-chip"
          />
        )}
        {firstParent?.role && (
          <Chip label={firstParent.role.replace(/_/g, ' ')} size="small" />
        )}
      </Stack>
      {hit.parents.length > 0 ? (
        <Stack direction="column" spacing={0.25}>
          {hit.parents.map((parent) => {
            const typeLabel = parent.entity_type
              ? ENTITY_TYPE_LABEL[parent.entity_type] ?? parent.entity_type
              : 'Entity';
            const route = routeForEntity(parent.entity_id);
            const label = parent.display_name ?? parent.entity_id;
            const text = (
              <Typography variant="body2" color="text.secondary" component="span">
                in {typeLabel}{' '}
                <Typography
                  component="span"
                  sx={{ fontWeight: 500, color: 'text.primary' }}
                >
                  {label}
                </Typography>
              </Typography>
            );
            if (!route) return <Box key={parent.entity_id}>{text}</Box>;
            return (
              <RouterLink
                key={parent.entity_id}
                to={`${route}?${deepLinkParams.toString()}`}
                style={{ textDecoration: 'none', color: 'inherit' }}
                data-testid="attachment-search-parent-link"
              >
                {text}
              </RouterLink>
            );
          })}
        </Stack>
      ) : (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ fontStyle: 'italic' }}
        >
          Unbound attachment
        </Typography>
      )}
      <Typography
        variant="body2"
        color="text.secondary"
        component="span"
        sx={{
          '& mark': {
            backgroundColor: 'warning.light',
            color: 'inherit',
            px: 0.25,
          },
        }}
        dangerouslySetInnerHTML={{ __html: sanitized }}
      />
    </Box>
  );

  // Row wrapper is a plain ListItem (non-link) because the per-parent
  // RouterLinks above are the navigation targets — wrapping them in
  // another <a> produces invalid nested-anchor HTML.
  return (
    <ListItem data-testid="attachment-search-result-row">
      <ListItemText primary={content} />
    </ListItem>
  );
}
