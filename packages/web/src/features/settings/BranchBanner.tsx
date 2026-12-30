import { Alert, Button } from '@mui/material';
import { Link as RouterLink } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { getHealth } from '../../api/health';
import { MAIN_BRANCH } from '../../api/branches';

/**
 * Story 31.2 — on every page while the app works on a branch other than main,
 * so experiments are never mistaken for the research.
 */
export function BranchBanner() {
  const health = useQuery({ queryKey: ['health'], queryFn: async ({ signal }) => (await getHealth({ signal })).data, staleTime: 60_000 });
  const branch = health.data?.branch;
  if (!branch || branch === MAIN_BRANCH) return null;
  return (
    <Alert
      severity="warning"
      sx={{ mb: 2 }}
      data-testid="branch-banner"
      action={
        <Button color="inherit" size="small" component={RouterLink} to="/settings">
          Change
        </Button>
      }
    >
      Working on branch <b>{branch}</b>: changes here don’t affect main.
    </Alert>
  );
}

/** A small badge in the header (every screen, the tree included) while not on main. */
export function BranchBadge() {
  const health = useQuery({ queryKey: ['health'], queryFn: async ({ signal }) => (await getHealth({ signal })).data, staleTime: 60_000 });
  const branch = health.data?.branch;
  if (!branch || branch === MAIN_BRANCH) return null;
  return (
    <RouterLink
      to="/settings"
      data-testid="branch-badge"
      title={`Working on branch ${branch}: changes here don’t affect main`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '2px 10px',
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 600,
        textDecoration: 'none',
        color: 'var(--secondary-20)',
        background: 'var(--secondary-90)',
        border: '1px solid var(--secondary-60)',
        whiteSpace: 'nowrap',
      }}
    >
      <span className="material-symbols-rounded" aria-hidden="true" style={{ fontSize: 16 }}>
        call_split
      </span>
      {branch}
    </RouterLink>
  );
}
