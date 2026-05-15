import { Chip, Stack } from '@mui/material';
import { CategoryChip } from '../features/categories/CategoryChip';

interface Props {
  tags: string[];
  /** Optional text shown when the entity has no tags. Defaults to `'—'`. */
  emptyLabel?: string;
}

/**
 * Story 8.3 — shared tag-rendering primitive.
 *
 * Splits tags into category vs non-category and renders the former as
 * clickable `<CategoryChip>` and the latter as plain `<Chip>`. Drop-in
 * replacement for the inline tag-rendering blocks previously used on
 * SourceMetadata, PersonView, ArtifactView, PlaceView.
 */
export function EntityTagList({ tags, emptyLabel = '—' }: Props) {
  if (tags.length === 0) {
    return <>{emptyLabel}</>;
  }
  // P-MED-7 review patch: dedupe before rendering. Hand-edited frontmatter
  // CAN contain duplicate tags (JSON Schema doesn't enforce uniqueness);
  // React's `key={t}` would warn loudly. The index DB dedupes via
  // INSERT OR IGNORE, but EntityTagList reads frontmatter directly in
  // SourceMetadata, so the SPA must handle it.
  const unique = Array.from(new Set(tags));
  return (
    <Stack
      direction="row"
      spacing={0.5}
      sx={{ flexWrap: 'wrap', gap: 0.5 }}
    >
      {unique.map((t) =>
        t.startsWith('category:') ? (
          <CategoryChip key={t} tag={t} />
        ) : (
          <Chip key={t} label={t} size="small" variant="outlined" />
        ),
      )}
    </Stack>
  );
}
