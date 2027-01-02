import { Box, Button, Skeleton, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { getBranchChanges, getEntityDiff } from '../api/diff';
import { ApiError, ERROR_TYPES } from '../api';
import { ChangeMark } from '../ui/ChangeMark';
import { CompareDialog } from '../ui/CompareDialog';
import { entityHref } from '../ui/EntityLink';
import { Icon } from '../ui/Icon';
import { IdCopy } from '../ui/IdCopy';
import { Link } from '../ui/Link';
import { ProblemDetailsDisplay } from '../ui/ProblemDetailsDisplay';
import { unknownLabel } from '../ui/record-labels';
import { useBranchStatus } from './branch-status';
import { MAIN_BRANCH, useViewedBranch } from './branch-store';
import type { ChangePlace } from './branch-words';
import { useBranchCompareProps } from './use-branch-compare';
import { useGoToBranch } from './use-branch-navigation';
import { useViewedBranchSettled } from './workspace-default';

/** A page's read failed because the record isn't there (a 404 problem). */
export const isNotFoundError = (err: unknown): boolean => err instanceof ApiError && err.problem.type === ERROR_TYPES.not_found;

/** The record types with a page of their own that says "deleted on this branch". */
const PAGE_TYPES = ['person', 'source', 'photo', 'album', 'collection', 'artifact', 'place'];

/**
 * A record page whose record isn't on the viewed branch. Off main it says
 * why instead of "not found": the branch deleted it ("Anna Keller was deleted
 * on this branch.", named from where the branch left main, with Compare with
 * main and Open it on main), or main added it after the branch left ("Added
 * on main after this branch started.", with Open it on main). Both are read
 * from git, not from the status map (which may lag a delete just made): the
 * record at the merge base (`fromSha`) means the branch deleted it; not there
 * but on main now means main added it later. Whether main still has it
 * decides the words and the actions. Anything else, a status map that could
 * not be read, and on main or a snapshot, is the page's own "not found"
 * (`fallback`). `chrome`: the page's own controls kept above it (a panel
 * toggle, a way back).
 */
export function MissingRecord({ id, fallback, chrome }: { id: string | undefined; fallback: ReactNode; chrome?: ReactNode }) {
  const { active, loaded, failed, status, place, fromSha, reload } = useBranchStatus();
  const branch = useViewedBranch();
  const settled = useViewedBranchSettled();
  const base = fromSha ?? MAIN_BRANCH;
  const on = !!id && active && loaded;
  // Where the branch left main: there means the branch deleted it.
  const atBase = useQuery({
    queryKey: ['branch-changes', branch, 'missing', id ?? '', base],
    queryFn: ({ signal }) => getEntityDiff(id!, base, branch, { signal }),
    enabled: on,
    retry: false,
    staleTime: 30_000,
  });
  // Main now: there means main still has it (or added it later).
  const onMain = useQuery({
    queryKey: ['branch-changes', branch, 'missing', id ?? '', MAIN_BRANCH],
    queryFn: ({ signal }) => getEntityDiff(id!, MAIN_BRANCH, branch, { signal }),
    enabled: on,
    retry: false,
    staleTime: 30_000,
  });
  const deletedHere = atBase.data?.data.change.change === 'deleted';
  const mapSaysDeleted = !!id && Object.hasOwn(status, id) && status[id] === 'deleted';
  // The map lags a delete just made here: read it again, so the markers and counts follow.
  useEffect(() => {
    if (deletedHere && !mapSaysDeleted) reload();
  }, [deletedHere, mapSaysDeleted, reload]);
  if (!settled) return <MissingSkeleton />;
  if (!id || !active || failed) return <>{fallback}</>;
  if (!loaded || atBase.isLoading || onMain.isLoading) return <MissingSkeleton />;
  const mainHasIt = onMain.data?.data.change.change === 'deleted';
  if (deletedHere) {
    const d = atBase.data!.data;
    const name = d.names[id] ?? d.change.name ?? unknownLabel(id);
    return (
      <>
        {chrome}
        <DeletedRecord id={id} name={name} place={place} mainToo={!mainHasIt && isNotFoundError(onMain.error)} />
      </>
    );
  }
  if (isNotFoundError(atBase.error) && mainHasIt) {
    const d = onMain.data!.data;
    const name = d.names[id] ?? d.change.name ?? unknownLabel(id);
    return (
      <>
        {chrome}
        <AddedOnMain id={id} name={name} place={place} />
      </>
    );
  }
  const other = [atBase.error, onMain.error].find((e) => e != null && !isNotFoundError(e));
  if (other) {
    return (
      <>
        {chrome}
        <Box sx={{ px: { xs: 2.5, sm: 3 }, py: { xs: 2, sm: 3 }, maxWidth: 640, display: 'flex', flexDirection: 'column', gap: 1.5, alignItems: 'flex-start' }} data-testid="missing-record-error">
          <ProblemDetailsDisplay error={other} />
          <Button variant="outlined" onClick={() => void Promise.all([atBase.refetch(), onMain.refetch()])} sx={buttonSx}>
            Try again
          </Button>
        </Box>
      </>
    );
  }
  return <>{fallback}</>;
}

function MissingSkeleton() {
  return <Skeleton variant="rectangular" height={200} sx={{ m: { xs: 2, sm: 3 }, borderRadius: 'var(--radius-lg)' }} data-testid="missing-record-loading" />;
}

/** The disc's icon, by record type. */
function typeIcon(id: string): string {
  if (id.startsWith('PL-')) return 'location_off';
  if (id.startsWith('PH-')) return 'hide_image';
  if (id.startsWith('AL-') || id.startsWith('CL-')) return 'folder_off';
  if (id.startsWith('P-')) return 'person_off';
  if (id.startsWith('S-')) return 'description';
  if (id.startsWith('AR-') || id.startsWith('A-')) return 'inventory_2';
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

/** Main deleted it too, after the branch left: "Main has deleted it too." */
const MAIN_TOO = 'Main has deleted it too.';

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

function DeletedRecord({ id, name, place, mainToo }: { id: string; name: string; place: ChangePlace; mainToo: boolean }) {
  const goTo = useGoToBranch();
  const compare = useBranchCompareProps();
  const [comparing, setComparing] = useState(false);
  return (
    <Box component="article" sx={{ px: { xs: 2.5, sm: 3 }, py: { xs: 2, sm: 3 }, maxWidth: 640, display: 'flex', flexDirection: 'column', gap: 2 }} data-testid="deleted-record">
      <Disc id={id} />
      <Box>
        <Title id={id} name={name} deleted />
        <Typography sx={{ mt: 1.25, fontSize: 16, lineHeight: 1.55, color: 'var(--fg-1)' }} data-testid="deleted-record-text">
          {`${name} was deleted ${place}. ${mainToo ? MAIN_TOO : staysOnMain(place)}`}
        </Typography>
      </Box>
      <Box sx={actionsSx}>
        <Button variant="contained" disableElevation startIcon={<Icon name="compare_arrows" />} onClick={() => setComparing(true)} sx={buttonSx} data-testid="deleted-record-compare">
          {mainToo ? 'Show how it was' : 'Compare with main'}
        </Button>
        {!mainToo && (
          <Button variant="outlined" onClick={() => goTo(MAIN_BRANCH)} sx={buttonSx} data-testid="deleted-record-open-main">
            Open it on main
          </Button>
        )}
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
    // Only types with a page (attachments, evidence and notes would fill the six first).
    queryKey: ['branch-changes', branch, 'deleted', 'pages', 6],
    queryFn: ({ signal }) => getBranchChanges(branch, { kinds: ['deleted'], types: PAGE_TYPES, limit: 6 }, { signal }),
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
          <ChangeMark id={c.id} kind="deleted" force iconOnly inRow />
          <Box component="span" sx={{ flex: 1, minWidth: 0, fontSize: 14, overflowWrap: 'anywhere' }}>
            {page?.names[c.id] ?? c.name ?? unknownLabel(c.id)}
          </Box>
          <Icon name="chevron_right" style={{ color: 'var(--fg-3)' }} />
        </Link>
      ))}
    </Box>
  );
}
