import { Chip } from '@mui/material';
import { useNavigate } from '../../ui/useAppNavigate';

interface Props {
  /** Full tag including the `category:` prefix, e.g., `category:family/reppot`. */
  tag: string;
}

/**
 * Story 8.3 — renders a single category tag as a clickable chip. Strips the
 * `category:` prefix for display; navigates to `/categories/<encoded-tag>`
 * on click.
 */
export function CategoryChip({ tag }: Props) {
  const navigate = useNavigate();
  const label = tag.startsWith('category:') ? tag.slice('category:'.length) : tag;
  // P-MED-6 review patch: refuse to render an invisible-but-clickable chip
  // for malformed empty/whitespace-only category tags (e.g., literally
  // `'category:'` or `'category: '`). Render plain text instead so the
  // user can see the malformed tag without being able to navigate to a
  // broken category page.
  if (label.trim().length === 0) {
    return (
      <Chip
        label={tag || '(empty tag)'}
        size="small"
        variant="outlined"
        color="warning"
      />
    );
  }
  return (
    <Chip
      label={label}
      size="small"
      variant="outlined"
      color="info"
      clickable
      onClick={() => navigate(`/categories/${encodeURIComponent(tag)}`)}
    />
  );
}
