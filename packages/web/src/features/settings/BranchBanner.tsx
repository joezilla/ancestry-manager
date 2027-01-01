import { Alert, Box, Button } from '@mui/material';
import { useState } from 'react';
import { useLocation } from 'react-router';
import { MAIN_BRANCH, useViewedBranch } from '../../branch/branch-store';
import { useGoToBranch } from '../../branch/use-branch-navigation';
import { isSnapshotName, snapshotDate, snapshotSlugOf, useSnapshot } from '../../api/snapshots';
import { Icon } from '../../ui';
import { isRecordId } from '../review-queue/is-person-id';
import { CompareDialog } from '../history/CompareDialog';

/** The record a page shows, when its path names one (/people/P-…, /sources/S-…, /albums/AL-…). */
export function recordIdOfPath(pathname: string): string | null {
  const parts = pathname.split('/').filter(Boolean);
  const hit = parts.find((p, i) => i > 0 && isRecordId(decodeURIComponent(p)));
  return hit ? decodeURIComponent(hit) : null;
}

/**
 * Story 31.2, Story 29.4 — on every page while this tab views a branch other
 * than main, so experiments are never mistaken for the research. Story 29.2:
 * on a snapshot it says so (read only, by title and date) and, on a record
 * page, offers "Compare with main". The actions never wrap; on a phone they
 * drop under the text.
 */
export function BranchBanner() {
  const branch = useViewedBranch();
  const goTo = useGoToBranch();
  const location = useLocation();
  const snap = useSnapshot(branch);
  const [comparing, setComparing] = useState<string | null>(null);
  if (branch === MAIN_BRANCH) return null;
  const onSnapshot = isSnapshotName(branch);
  const title = snap?.title ?? snapshotSlugOf(branch);
  const recordId = onSnapshot ? recordIdOfPath(location.pathname) : null;
  return (
    <>
      <Alert
        severity="warning"
        icon={onSnapshot ? <Icon name="lock" /> : undefined}
        sx={{
          mb: 2,
          flexWrap: { xs: 'wrap', sm: 'nowrap' },
          '& .MuiAlert-message': { flex: '1 1 0', minWidth: 0 },
          // Phones: icon and text on one row, the buttons under them at the right (never wrapped).
          '& .MuiAlert-action': { pl: { xs: 0, sm: 2 }, ml: 'auto', mr: 0, alignItems: 'center', pt: 0, flexBasis: { xs: '100%', sm: 'auto' }, justifyContent: 'flex-end' },
        }}
        data-testid="branch-banner"
        action={
          <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'nowrap' }}>
            {recordId && (
              <Button color="inherit" size="small" sx={{ whiteSpace: 'nowrap' }} onClick={() => setComparing(recordId)} data-testid="banner-compare">
                Compare with main
              </Button>
            )}
            <Button color="inherit" size="small" sx={{ whiteSpace: 'nowrap', fontWeight: 600 }} onClick={() => goTo(MAIN_BRANCH)}>
              Back to main
            </Button>
          </Box>
        }
      >
        {onSnapshot ? (
          <>
            Read only: snapshot <b>{title}</b>
            {snap ? ` of ${snapshotDate(snap.created_at)}` : ''}. Nothing here can be changed.
          </>
        ) : (
          <>
            Viewing branch <b>{branch}</b>. Changes here stay on this branch.
          </>
        )}
      </Alert>
      {comparing && <CompareDialog id={comparing} from={branch} to={MAIN_BRANCH} fromLabel={title} toLabel="main now" columns={{ before: 'Snapshot', after: 'Main now' }} onClose={() => setComparing(null)} />}
    </>
  );
}
