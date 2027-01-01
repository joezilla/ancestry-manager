import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router';
import { Icon, ProblemDetailsDisplay } from '../../ui';
import { formatRelativeTime } from '../../ui/format-relative-time';
import { dataSyncKey, getSyncStatus, syncOutcomeText, syncWithGitHub, type DataSyncStatus } from '../../api/data-sync';

/** Where this copy stands against GitHub, in one sentence. */
export function syncStanding(s: DataSyncStatus): string {
  if (!s.has_remote) return 'This copy has no GitHub remote.';
  if (!s.on_main) return `The data repo’s checkout is on “${s.branch ?? '?'}”, not main. Sync works on main only; check out main in the data folder.`;
  if (s.ahead === null || s.behind === null) return 'Not checked yet.';
  if (s.ahead === 0 && s.behind === 0) return 'Up to date with GitHub.';
  const parts: string[] = [];
  if (s.behind > 0) parts.push(`${s.behind} new ${s.behind === 1 ? 'change' : 'changes'} on GitHub`);
  if (s.ahead > 0) parts.push(`${s.ahead} ${s.ahead === 1 ? 'change' : 'changes'} here not on GitHub yet`);
  return `${parts.join(' · ')}.`;
}

/** Run a sync and refresh every page's data afterwards (records may have changed). */
export function useSyncNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: syncWithGitHub,
    onSuccess: (s) => {
      qc.setQueryData([...dataSyncKey, 'checked'], s);
      void qc.invalidateQueries();
    },
  });
}

/**
 * Story 32.8 — Settings → GitHub sync (local mode; the Docker server has its
 * own panel under Settings → Server). One button: get GitHub's changes and
 * send this copy's, the same sync the server runs on a schedule.
 */
export function GitHubSyncPanel() {
  const status = useQuery({ queryKey: [...dataSyncKey, 'checked'], queryFn: ({ signal }) => getSyncStatus(true, { signal }), staleTime: 60_000, retry: false });
  const sync = useSyncNow();
  const [shown, setShown] = useState<DataSyncStatus['last_sync']>(null);
  const location = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (location.hash === '#github-sync') ref.current?.scrollIntoView({ block: 'start' });
  }, [location.hash, status.isSuccess]);

  if (status.isError) return null; // an older server, or no permission
  const s = sync.data ?? status.data;
  if (!s || s.mode !== 'local') return null;
  const result = shown ?? null;
  const outcome = result ? syncOutcomeText(result) : null;
  const canSync = s.has_remote && s.on_main && !sync.isPending && !s.running;

  return (
    <Card variant="outlined" ref={ref} id="github-sync" data-testid="github-sync-panel" sx={{ scrollMarginTop: 'var(--sh-sticky-top, 80px)' }}>
      <CardContent>
        <Typography variant="h6" component="h2" gutterBottom>
          GitHub sync
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Gets the changes made on your other copies (such as the server Claude works through) and sends this copy’s changes to GitHub. If both sides changed, they are combined; a conflict stops the sync without losing anything.
        </Typography>
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Icon name={s.behind || s.ahead ? 'sync_problem' : 'cloud_done'} style={{ color: s.behind || s.ahead ? 'var(--secondary-40)' : 'var(--primary-40)' }} aria-hidden />
          <Typography sx={{ fontWeight: 600, flex: '1 1 260px' }} data-testid="github-sync-standing" aria-live="polite">
            {status.isFetching && !status.data ? 'Checking GitHub…' : syncStanding(s)}
          </Typography>
          <Button
            variant="contained"
            disabled={!canSync}
            startIcon={<Icon name="sync" aria-hidden />}
            onClick={() =>
              sync.mutate(undefined, {
                onSuccess: (r) => setShown(r.last_sync),
              })
            }
          >
            {sync.isPending ? 'Syncing…' : 'Sync with GitHub'}
          </Button>
        </Stack>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
          {s.checked_at ? `Checked ${formatRelativeTime(s.checked_at)}` : 'Not checked yet'}
          {s.remote ? ` · compares with ${s.remote}` : ''}
          {s.check_error ? ` · ${s.check_error}` : ''}
        </Typography>
        {outcome && (
          <Alert severity={outcome.severity} sx={{ mt: 1.5 }} data-testid="github-sync-result">
            {outcome.text}
          </Alert>
        )}
        {sync.isError && <ProblemDetailsDisplay error={sync.error} />}
      </CardContent>
    </Card>
  );
}
