import {
  Box,
  Breadcrumbs,
  Chip,
  List,
  ListItem,
  Skeleton,
  Stack,
  Typography,
} from '@mui/material';
import { useParams } from 'react-router';
import { Link as RouterLink } from '../../ui/Link';
import { EntityLink, ProblemDetailsDisplay } from '../../ui';
import { useCategoryBrowse } from './use-category-browse';
import type { EntityQueryRow } from '../../api/categories';

type EntityType = EntityQueryRow['type'];

const TYPE_LABEL: Record<EntityType, string> = {
  person: 'People',
  source: 'Sources',
  artifact: 'Artifacts',
  place: 'Places',
  event: 'Events',
  smart_group: 'Smart Groups',
};

// P-MED-4 review patch — render groups in this fixed order regardless of
// the order entities arrived in. Person first, then Source, then Artifact,
// then Place, then Event, then Smart Group.
const TYPE_ORDER: ReadonlyArray<EntityType> = [
  'person',
  'source',
  'artifact',
  'place',
  'event',
  'smart_group',
];

function groupByType(rows: EntityQueryRow[]): Map<EntityType, EntityQueryRow[]> {
  const groups = new Map<EntityType, EntityQueryRow[]>();
  for (const r of rows) {
    const arr = groups.get(r.type) ?? [];
    arr.push(r);
    groups.set(r.type, arr);
  }
  return groups;
}

/**
 * Story 8.3 — `/categories/:tag` route content. Lists entities under the
 * given category tag (exact + nested-via-`/`). Breadcrumb at top reflects
 * the `/`-split of the label.
 */
export function CategoryBrowseView() {
  const { tag: rawTag } = useParams<{ tag: string }>();
  // P-MED-3 review patch: react-router v7 already URL-decodes `useParams`;
  // the prior belt-and-suspenders re-decode block was either dead (when `%`
  // was forbidden) or silently mangled valid `%`-containing tags. Use the
  // decoded param directly.
  const tag = rawTag ?? '';
  const browse = useCategoryBrowse(tag);

  if (!tag) {
    return (
      <Typography variant="body1" color="text.secondary">
        No category in URL.
      </Typography>
    );
  }

  const label = tag.startsWith('category:') ? tag.slice('category:'.length) : tag;
  const segments = label.split('/').filter(Boolean);
  // Build breadcrumb: Categories › top › nested
  const breadcrumbs: Array<{ label: string; to: string | null }> = [
    { label: 'Categories', to: '/categories' },
  ];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const fullPath = segments.slice(0, i + 1).join('/');
    const fullTag = `category:${fullPath}`;
    const isLast = i === segments.length - 1;
    breadcrumbs.push({
      label: seg!,
      to: isLast ? null : `/categories/${encodeURIComponent(fullTag)}`,
    });
  }

  const groups = browse.isSuccess ? groupByType(browse.data.rows) : new Map<EntityType, EntityQueryRow[]>();

  return (
    <Box>
      <Breadcrumbs sx={{ mb: 1 }}>
        {breadcrumbs.map((bc, i) =>
          bc.to ? (
            <RouterLink
              key={`${bc.label}-${i}`}
              to={bc.to}
              style={{ textDecoration: 'none', color: 'inherit' }}
            >
              {bc.label}
            </RouterLink>
          ) : (
            <Typography key={`${bc.label}-${i}`} color="text.primary">
              {bc.label}
            </Typography>
          ),
        )}
      </Breadcrumbs>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 3 }}>
        <Typography variant="h5" component="h1">
          {label}
        </Typography>
        <Chip
          label={`category:${label}`}
          size="small"
          variant="outlined"
          sx={{ fontFamily: 'monospace' }}
        />
      </Stack>

      {browse.isLoading && (
        <Stack spacing={1}>
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={48} />
          ))}
        </Stack>
      )}

      {browse.isError && <ProblemDetailsDisplay error={browse.error} />}

      {browse.isSuccess && browse.data.rows.length === 0 && (
        <Typography variant="body1" color="text.secondary">
          No entities in this Category yet.
        </Typography>
      )}

      {browse.isSuccess && browse.data.rows.length > 0 && (
        <Box>
          {/* P-MED-4 review patch — iterate the canonical TYPE_ORDER so
              groups always render in the same order regardless of the
              response's row order. Empty types are skipped. */}
          {TYPE_ORDER.map((type) => {
            const entities = groups.get(type);
            if (!entities || entities.length === 0) return null;
            return (
              <Box key={type} sx={{ mb: 3 }}>
                <Typography variant="subtitle2" gutterBottom>
                  {TYPE_LABEL[type]} ({entities.length})
                </Typography>
                <List dense>
                  {entities.map((e) => (
                    <ListItem key={e.id} disablePadding>
                      <EntityLink id={e.id} displayName={e.display_name ?? e.id} />
                    </ListItem>
                  ))}
                </List>
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
