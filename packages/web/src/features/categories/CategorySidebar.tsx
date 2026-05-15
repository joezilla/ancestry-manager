import {
  Box,
  Divider,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Skeleton,
  Typography,
} from '@mui/material';
import LabelIcon from '@mui/icons-material/Label';
import LocalOfferIcon from '@mui/icons-material/LocalOffer';
import { NavLink } from 'react-router';
import { useCategories } from './use-categories';

interface TopLevelCategory {
  /** The first `/`-segment after `category:`. */
  label: string;
  /** The full `category:<top-level>` tag (the parent route target). */
  tag: string;
  /** Sum of entity counts across all nested categories under this top-level. */
  count: number;
}

function aggregateTopLevels(
  rows: Array<{ tag: string; label: string; count: number }>,
): TopLevelCategory[] {
  const buckets = new Map<string, TopLevelCategory>();
  for (const row of rows) {
    // P-HIGH-4 review patch: `''.split('/')[0]` returns `''` (not undefined),
    // so the previous `?? row.label` fallback was dead code. Skip rows whose
    // top-level segment is empty — they represent malformed tags
    // (`'category:'` or `'category:/foo'`) and would render as invisible-but-
    // clickable empty NavLinks.
    const firstSegment = row.label.split('/')[0];
    if (firstSegment === undefined || firstSegment === '') continue;
    const topLabel = firstSegment;
    const topTag = `category:${topLabel}`;
    const existing = buckets.get(topLabel);
    if (existing) {
      existing.count += row.count;
    } else {
      buckets.set(topLabel, { label: topLabel, tag: topTag, count: row.count });
    }
  }
  // P-LOW review patch: drop `localeCompare` — server already returns rows
  // sorted by binary `tag ASC`; aggregation preserves that order. Re-sorting
  // by `localeCompare` here introduces sidebar-vs-index inconsistency for
  // mixed-case or non-ASCII labels.
  return Array.from(buckets.values());
}

/**
 * Story 8.3 AC6 — left-rail "Categories" section. Top-level categories only;
 * descendant browse via the `/categories/:tag` page's breadcrumb.
 */
export function CategorySidebar() {
  const list = useCategories();
  const topLevels = list.isSuccess ? aggregateTopLevels(list.data.rows) : [];

  return (
    <Box>
      <Divider />
      <Box sx={{ px: 2, py: 1.5 }}>
        <Typography
          variant="overline"
          color="text.secondary"
          sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
        >
          <LabelIcon fontSize="small" />
          Categories
        </Typography>
      </Box>
      {list.isLoading && (
        <Box sx={{ px: 2, pb: 1 }}>
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} variant="text" height={32} />
          ))}
        </Box>
      )}
      {list.isError && (
        <Box sx={{ px: 2, pb: 2 }}>
          <Typography variant="body2" color="error">
            Couldn&rsquo;t load categories.
          </Typography>
        </Box>
      )}
      {list.isSuccess && topLevels.length === 0 && (
        <Box sx={{ px: 2, pb: 2 }}>
          <Typography variant="body2" color="text.secondary">
            No categories yet. Tag an entity with{' '}
            <Typography component="code" sx={{ fontFamily: 'var(--font-mono)' }}>
              category:
            </Typography>{' '}
            to start.
          </Typography>
        </Box>
      )}
      {list.isSuccess && topLevels.length > 0 && (
        <List dense disablePadding>
          {topLevels.map((c) => (
            <ListItemButton
              key={c.tag}
              component={NavLink}
              to={`/categories/${encodeURIComponent(c.tag)}`}
            >
              <ListItemIcon sx={{ minWidth: 32 }}>
                <LocalOfferIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText
                primary={`${c.label} (${c.count})`}
                slotProps={{
                  primary: { noWrap: true, variant: 'body2' },
                }}
              />
            </ListItemButton>
          ))}
        </List>
      )}
    </Box>
  );
}
