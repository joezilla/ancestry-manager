import { Chip, Box } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Link as RouterLink } from '../../ui/Link';
import { slugifyDisplayName } from './slug-shim';
import { Icon } from '../../ui';
import { queryBySlug } from '../../api/entities';

/**
 * Story 5.3 — "View N others with this name" chip on PersonView.
 *
 * When the current Person's slug matches ≥1 other Person in the archive,
 * renders a small chip-style link to `/disambiguation/<slug>`. Visible
 * only when there's a real conflict; silent on no-conflict.
 */
export interface PersonDisambiguationLinkProps {
  readonly displayName: string;
  readonly selfId: string;
}

export function PersonDisambiguationLink({ displayName, selfId }: PersonDisambiguationLinkProps) {
  const slug = slugifyDisplayName(displayName);
  const query = useQuery({
    queryKey: ['disambiguation', slug],
    queryFn: async () => {
      const result = await queryBySlug({ slug, type: 'person' });
      return result.data;
    },
    enabled: slug.length > 0,
  });

  if (!query.data) return null;
  // Subtract self from the count.
  const othersCount = ((query.data.rows as Array<{ id: string }>) ?? []).filter(
    (r) => r.id !== selfId,
  ).length;
  if (othersCount < 1) return null;

  return (
    <Box sx={{ mt: 1 }}>
      <Chip
        component={RouterLink}
        to={`/disambiguation/${encodeURIComponent(slug)}`}
        clickable
        size="small"
        variant="outlined"
        icon={<Icon name="groups" aria-hidden />}
        label={`${othersCount} other${othersCount === 1 ? '' : 's'} share this name`}
        aria-label={`view ${othersCount} other ${othersCount === 1 ? 'person' : 'people'} named ${displayName}`}
      />
    </Box>
  );
}
