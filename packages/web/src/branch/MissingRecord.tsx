import { Box, Button, Skeleton, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { getBranchChanges, getEntityDiff } from '../api/diff';
import { ApiError, ERROR_TYPES } from '../api';
import { ChangeMark } from '../ui/ChangeMark';
import { CompareDialog } from '../ui/CompareDialog';
import { entityHref } from '../ui/EntityLink';
import { Icon } from '../ui/Icon';
import { IdCopy } from '../ui/IdCopy';
import { Link } from '../ui/Link';
import { unknownLabel } from '../ui/record-labels';
import { useBranchStatus } from './branch-status';
import { MAIN_BRANCH, useViewedBranch } from './branch-store';
import type { ChangePlace } from './branch-words';
import { useBranchCompareProps } from './use-branch-compare';
import { useGoToBranch } from './use-branch-navigation';

/** A page's read failed because the record isn't there (a 404 problem). */
export const isNotFoundError = (err: unknown): boolean => err instanceof ApiError && err.problem.type === ERROR_TYPES.not_found;

/**
 * A record page whose record isn't on the viewed branch. Off main it says
 * why instead of "not found": the branch deleted it ("Anna Keller was deleted
 * on this branch.", named from where the branch left main, with Compare with
 * main and Open it on main), or main added it after the branch left ("Added
 * on main after this branch started.", with Open it on main). Only the status
 * map decides "deleted": comparing with main now would also call a record
 * main added later deleted. Anything else, and on main or a snapshot, is the
 * page's own "not found" (`fallback`).
 */
export function MissingRecord({ id, fallback }: { id: string | undefined; fallback: ReactNode }) {
  const { active, loaded, status, place, fromSha } = useBranchStatus();
  const branch = useViewedBranch();
  const deleted = !!id && active && loaded && Object.hasOwn(status, id) && status[id] === 'deleted';
  const q = useQuery({
    queryKey: ['branch-changes', branch, 'missing', id ?? '', deleted ? (fromSha ?? MAIN_BRANCH) : MAIN_BRANCH],
    // Deleted here: the record as it was where the branch left main. Else: is it on main now?
    queryFn: ({ signal }) => getEntityDiff(id!, deleted ? (fromSha ?? MAIN_BRANCH) : MAIN_BRANCH, branch, { signal }),
    enabled: !!id && active && loaded,
    retry: false,
    staleTime: 30_000,
  });
  if (!id || !active) return <>{fallback}</>;
  if (!loaded || q.isLoading) return <Skeleton variant="rectangular" height={200} sx={{ m: { xs: 2, sm: 3 }, borderRadius: 'var(--radius-lg)' }} />;
  const d = q.data?.data;
  const name = d ? (d.names[id] ?? d.change.name ?? unknownLabel(id)) : unknownLabel(id);
  if (deleted) return <DeletedRecord id={id} name={name} place={place} />;
  // Not in the map, but main has it and the branch doesn't: main added it after the branch left.
  if (d && d.change.change === 'deleted') return <AddedOnMain id={id} name={name} place={place} />;
  return <>{fallback}</>;
}

/** The disc's icon, by record type. */
function typeIcon(id: string): string {
  if (id.startsWith('PL-')) return 'location_off';
  if (id.startsWith('PH-')) return 'hide_image';
  if (id.startsWith('AL-') || id.startsWith('CL-')) return 'folder_off';
  if (id.startsWith('P-')) return 'person_off';
  return 'remove_circle';
}

function Disc({ id }: { id: string }) {
  return (
    <Box aria-hidden sx={{ width: 64, height: 64, borderRadius: '50%', backgroundColor: 'var(--error-container)', color: 'var(--error)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
      <Icon name={typeIcon(id)} style={{ fontSize: 32 }} />
    </Box>
  );
}

const actionsSx = { display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1.25, mt: 1 } as const;
const buttonSx = { minHeight: 44, borderRadius: 'var(--radius-full)', px: 2.5, width: { xs: '100%', sm: 'auto' } } as const;

/** "It stays on main until the branch is merged." */
function staysOnMain(place: ChangePlace): string {
  if (place === 'on this hypothesis') return 'It stays on main until the hypothesis is promoted.';
  if (place === 'in your workspace' || place === 'in this workspace') return 'It stays on main until the workspace is merged.';
  return 'It stays on main until the branch is merged.';
}

/** "Added on main after this branch started." */
function addedAfter(place: ChangePlace): string {
  if (place === 'on this hypothesis') return 'Added on main after this hypothesis started.';
  if (place === 'in your workspace') return 'Added on main after your workspace started.';
  if (place === 'in this workspace') return 'Added on main after this workspace started.';
  return 'Added on main after this branch started.';
}

function Title({ id, name, deleted }: { id: string; name: string; deleted: boolean }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, minWidth: 0 }}>
      <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: { xs: 32, sm: 'var(--text-headline)' }, lineHeight: 1.15, letterSpacing: '-0.01em', overflowWrap: 'anywhere', minWidth: 0 }}>
        {name}
      </Typography>
      <IdCopy id={id} />
      {deleted && <ChangeMark id={id} kind="deleted" force testId="missing-change-mark" />}
    </Box>
  );
}

function DeletedRecord({ id, name, place }: { id: string; name: string; place: ChangePlace }) {
  const goTo = useGoToBranch();
  const compare = useBranchCompareProps();
  const [comparing, setComparing] = useState(false);
  return (
    <Box component="article" sx={{ px: { xs: 2.5, sm: 3 }, py: { xs: 2, sm: 3 }, maxWidth: 640, display: 'flex', flexDirection: 'column', gap: 2 }} data-testid="deleted-record">
      <Disc id={id} />
      <Box>
        <Title id={id} name={name} deleted />
        <Typography sx={{ mt: 1.25, fontSize: 16, lineHeight: 1.55, color: 'var(--fg-1)' }} data-testid="deleted-record-text">
          {`${name} was deleted ${place}. ${staysOnMain(place)}`}
        </Typography>
      </Box>
      <Box sx={actionsSx}>
        <Button variant="contained" disableElevation startIcon={<Icon name="compare_arrows" />} onClick={() => setComparing(true)} sx={buttonSx} data-testid="deleted-record-compare">
          Compare with main
        </Button>
        <Button variant="outlined" onClick={() => goTo(MAIN_BRANCH)} sx={buttonSx} data-testid="deleted-record-open-main">
          Open it on main
        </Button>
      </Box>
      <OtherDeleted id={id} />
      {comparing && <CompareDialog id={id} {...compare} onClose={() => setComparing(false)} />}
    </Box>
  );
}

function AddedOnMain({ id, name, place }: { id: string; name: string; place: ChangePlace }) {
  const goTo = useGoToBranch();
  return (
    <Box component="article" sx={{ px: { xs: 2.5, sm: 3 }, py: { xs: 2, sm: 3 }, maxWidth: 640, display: 'flex', flexDirection: 'column', gap: 2 }} data-testid="added-on-main">
      <Box>
        <Title id={id} name={name} deleted={false} />
        <Typography sx={{ mt: 1.25, fontSize: 16, lineHeight: 1.55, color: 'var(--fg-1)' }} data-testid="added-on-main-text">
          {addedAfter(place)}
        </Typography>
      </Box>
      <Box sx={actionsSx}>
        <Button variant="contained" disableElevation onClick={() => goTo(MAIN_BRANCH)} sx={buttonSx} data-testid="added-on-main-open">
          Open it on main
        </Button>
      </Box>
    </Box>
  );
}

/** Up to five other records the branch deleted, each to its own page (these pages say the same). */
function OtherDeleted({ id }: { id: string }) {
  const branch = useViewedBranch();
  const q = useQuery({
    queryKey: ['branch-changes', branch, 'deleted', 'any', 6],
    queryFn: ({ signal }) => getBranchChanges(branch, { kinds: ['deleted'], limit: 6 }, { signal }),
    retry: false,
    staleTime: 30_000,
  });
  const page = q.data?.data;
  const others = (page?.changes ?? []).filter((c) => c.id !== id && entityHref(c.id)).slice(0, 5);
  if (others.length === 0) return null;
  return (
    <Box component="section" aria-labelledby="other-deleted-title" sx={{ mt: 1, px: 2, py: 1.5, borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface)', border: '1px solid var(--border-1)' }} data-testid="other-deleted">
      <Typography id="other-deleted-title" component="h2" sx={{ fontSize: 13, fontWeight: 600, color: 'var(--fg-2)', mb: 0.5 }}>
        Other records deleted here
      </Typography>
      {others.map((c) => (
        <Link key={c.id} to={entityHref(c.id)!} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, textDecoration: 'none', color: 'var(--fg-1)' }} data-testid={`other-deleted-${c.id}`}>
          <ChangeMark id={c.id} kind="deleted" force iconOnly />
          <Box component="span" sx={{ flex: 1, minWidth: 0, fontSize: 14, overflowWrap: 'anywhere' }}>
            {page?.names[c.id] ?? c.name ?? unknownLabel(c.id)}
          </Box>
          <Icon name="chevron_right" style={{ color: 'var(--fg-3)' }} />
        </Link>
      ))}
    </Box>
  );
}
