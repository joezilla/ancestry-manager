import { Alert, Box, Button, Card, CardContent, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { MAIN_BRANCH, getBranches, resetBranchToMain, switchBranch } from '../../api/branches';
import { ApiError } from '../../api';
import { ConfirmDeleteDialog } from '../../ui';

export const branchesKey = ['branches'] as const;

/**
 * Story 31.2 — Settings → Working branch: which branch of the data repo the
 * app reads and writes. main holds the research; a branch such as dev keeps
 * experiments apart and can be reset to match main again (its changes are
 * thrown away). Branches stay on this computer. Local mode only: the card
 * hides itself on the Docker server.
 */
export function BranchPanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: branchesKey, queryFn: ({ signal }) => getBranches({ signal }), retry: false });
  const [newName, setNewName] = useState('dev');
  const [creating, setCreating] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Server mode answers 409 (it stays on main); an older server has no route.
  if (q.isError) return null;
  const s = q.data?.data;
  if (!s) return null;
  const current = s.current;
  const info = s.branches.find((b) => b.name === current);
  const onMain = current === MAIN_BRANCH;

  /** Every page shows the other branch's records: reset all cached data. */
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      // Drop every cached record and refetch what is on screen (the badge, this card…).
      await qc.resetQueries();
    } catch (e) {
      setError(e instanceof ApiError ? (e.problem.detail ?? e.message) : (e as Error).message || 'The branch could not be changed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card variant="outlined" data-testid="branch-panel">
      <CardContent>
        <Stack spacing={2}>
          <Box>
            <Typography variant="h6" component="h2">
              Working branch
            </Typography>
            <Typography variant="body2" color="text.secondary">
              The branch of your archive this app reads and writes. <b>main</b> holds your research; use another branch to try things out
              and throw the changes away afterwards. Branches stay on this computer and are never pushed to GitHub.
            </Typography>
          </Box>
          {error && (
            <Alert severity="error" onClose={() => setError(null)}>
              {error}
            </Alert>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' } }}>
            <TextField
              select
              size="small"
              label="Branch in use"
              value={current ?? ''}
              disabled={busy}
              onChange={(e) => e.target.value !== current && void run(() => switchBranch(e.target.value))}
              sx={{ minWidth: 220 }}
            >
              {s.branches.map((b) => (
                <MenuItem key={b.name} value={b.name}>
                  {b.name === MAIN_BRANCH ? 'main (your research)' : b.ahead ? `${b.name} (${b.ahead} change${b.ahead === 1 ? '' : 's'})` : b.name}
                </MenuItem>
              ))}
            </TextField>
            <Button disabled={busy} onClick={() => setCreating((v) => !v)}>
              New branch from main
            </Button>
          </Stack>
          {creating && (
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }} component="form" onSubmit={(e) => {
              e.preventDefault();
              void run(() => switchBranch(newName.trim(), true)).then(() => setCreating(false));
            }}>
              <TextField size="small" label="Name" value={newName} onChange={(e) => setNewName(e.target.value)} helperText="Letters, numbers and dashes, e.g. dev or test-letters" />
              <Button type="submit" variant="contained" disabled={busy || !newName.trim()}>
                Create and switch
              </Button>
            </Stack>
          )}
          {!onMain && current && (
            <Box>
              <Typography variant="body2" sx={{ mb: 1 }}>
                {info?.ahead ? `“${current}” has ${info.ahead} change${info.ahead === 1 ? '' : 's'} that main doesn’t have.` : `“${current}” has no changes of its own.`}
                {info?.behind ? ` main has ${info.behind} newer change${info.behind === 1 ? '' : 's'}; discarding also brings those in.` : ''}
              </Typography>
              <Button color="error" variant="outlined" disabled={busy || (!info?.ahead && !info?.behind)} onClick={() => setDiscarding(true)} data-testid="branch-discard">
                Discard changes on this branch
              </Button>
            </Box>
          )}
        </Stack>
      </CardContent>
      {discarding && current && (
        <ConfirmDeleteDialog
          title={`Discard the changes on “${current}”?`}
          confirmLabel="Discard changes"
          onClose={() => setDiscarding(false)}
          onConfirm={() => run(() => resetBranchToMain(current))}
        >
          {`“${current}” is reset to match main: its ${info?.ahead ?? 0} change${info?.ahead === 1 ? '' : 's'} disappear from the app. main is not touched. Files uploaded to the blob store stay there.`}
        </ConfirmDeleteDialog>
      )}
    </Card>
  );
}
