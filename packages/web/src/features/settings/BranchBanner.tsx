import { Alert, Button } from '@mui/material';
import { MAIN_BRANCH, useViewedBranch } from '../../branch/branch-store';
import { useGoToBranch } from '../../branch/use-branch-navigation';

/**
 * Story 31.2, Story 29.4 — on every page while this tab views a branch other
 * than main, so experiments are never mistaken for the research.
 */
export function BranchBanner() {
  const branch = useViewedBranch();
  const goTo = useGoToBranch();
  if (branch === MAIN_BRANCH) return null;
  return (
    <Alert
      severity="warning"
      sx={{ mb: 2 }}
      data-testid="branch-banner"
      action={
        <Button color="inherit" size="small" onClick={() => goTo(MAIN_BRANCH)}>
          Back to main
        </Button>
      }
    >
      Viewing branch <b>{branch}</b>. Changes here stay on this branch.
    </Alert>
  );
}
