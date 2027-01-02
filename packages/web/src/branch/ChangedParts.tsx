import { Box, Typography } from '@mui/material';
import { Icon } from '../ui/Icon';
import { Link } from '../ui/Link';
import { useShowBranchMarkers } from '../preferences/preferences-store';
import { useBranchStatus } from './branch-status';
import { useViewedBranch } from './branch-store';

/**
 * Small pieces of the "Changed on this branch" views, shared by Sources and
 * Albums: the library row's tile, an album or collection row's "· 2 new"
 * and the line under a long deleted list.
 */

/** The Library row's tile: `difference` in the info pair (the Changed view), never amber. */
export function ChangedTile() {
  return (
    <Box sx={{ width: '100%', height: '100%', backgroundColor: 'var(--info-container)', display: 'grid', placeItems: 'center' }}>
      <Icon name="difference" style={{ color: 'var(--info)' }} />
    </Box>
  );
}

/**
 * " · 2 new · 1 changed" after an album's or collection's count: how many of
 * its records the viewed branch added or changed. Nothing on main, on a
 * snapshot, with the markers preference off, or when none of them changed.
 */
export function BranchCountSuffix({ ids }: { ids: readonly string[] }) {
  const { active, status } = useBranchStatus();
  const show = useShowBranchMarkers();
  if (!active || !show) return null;
  let added = 0;
  let modified = 0;
  for (const id of ids) {
    const k = Object.hasOwn(status, id) ? status[id] : undefined;
    if (k === 'added') added++;
    else if (k === 'modified') modified++;
  }
  if (!added && !modified) return null;
  const b = { fontWeight: 600, color: 'var(--accent)' } as const;
  return (
    <>
      {added > 0 && (
        <>
          {' · '}
          <Box component="b" sx={b}>{`${added.toLocaleString('en')} new`}</Box>
        </>
      )}
      {modified > 0 && (
        <>
          {' · '}
          <Box component="b" sx={b}>{`${modified.toLocaleString('en')} changed`}</Box>
        </>
      )}
    </>
  );
}

/** Under a deleted list cut at its limit: "Showing 200 of 340 · see all in History". */
export function DeletedOverflow({ shown, total }: { shown: number; total: number }) {
  const branch = useViewedBranch();
  if (total <= shown) return null;
  return (
    <Typography variant="body2" sx={{ px: 1.5, py: 1.5, color: 'var(--fg-3)' }} data-testid="deleted-overflow">
      {`Showing ${shown.toLocaleString('en')} of ${total.toLocaleString('en')} · `}
      <Link to={`/history?branch_name=${encodeURIComponent(branch)}&kind=deleted`} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 40 }}>
        see all in History
      </Link>
    </Typography>
  );
}

/** A Changed view's "Deleted on this branch" heading, in the quiet ink. */
export function DeletedHeading({ title, count }: { title: string; count: string }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1.25, px: 1.5, pt: 1.75, pb: 0.75, borderBottom: '1px solid var(--border-2)' }}>
      <Typography component="h2" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 28, lineHeight: 1.15, color: 'var(--fg-3)' }}>
        {title}
      </Typography>
      <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
        {count}
      </Typography>
    </Box>
  );
}
