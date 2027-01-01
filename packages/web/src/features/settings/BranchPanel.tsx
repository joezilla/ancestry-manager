import { dropQueryClient } from '../../api/query-client';
import { Alert, Box, Button, Card, CardContent, Stack, TextField, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { MAIN_BRANCH, branchesKey, createBranch, discardBranch, getBranches } from '../../api/branches';
import { ApiError } from '../../api';
import { ConfirmDeleteDialog } from '../../ui';
import { useCan } from '../../auth/use-can';
import { useViewedBranch } from '../../branch/branch-store';
import { useGoToBranch } from '../../branch/use-branch-navigation';

/** @deprecated import from api/branches */
export { branchesKey };

/**
 * Story 31.2, reworked by Story 29.4 — Settings → Branches. main holds the
 * research; other branches keep experiments and imports apart. Each tab views
 * one branch (the switcher in the header); this card lists them, makes a new
 * one from main and throws one away (its last state is kept as a tag, so git
 * can bring it back).
 */
export function BranchPanel() {
  const qc = useQueryClient();
  const canWrite = useCan('write');
  const canApprove = useCan('approve');
  const viewed = useViewedBranch();
  const goTo = useGoToBranch();
  const q = useQuery({ queryKey: branchesKey, queryFn: ({ signal }) => getBranches({ signal }), retry: false });
  const [newName, setNewName] = useState('');
  const [discarding, setDiscarding] = useState<string | null>(null);
  const [reasoning, setReasoning] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (q.isError || !canWrite) return null;
  const list = q.data?.data?.branches;
  if (!Array.isArray(list)) return null;

  const problemText = (e: unknown) => (e instanceof ApiError ? (e.problem.detail ?? e.message) : (e as Error).message) || 'The branch could not be changed';
  const create = async () => {
    const name = newName.trim();
    setBusy(true);
    setError(null);
    try {
      await createBranch(name);
      setNewName('');
      await qc.invalidateQueries({ queryKey: branchesKey });
      goTo(name);
    } catch (e) {
      setError(problemText(e));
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
              Branches
            </Typography>
            <Typography variant="body2" color="text.secondary">
              <b>main</b> holds your research. Use another branch to try things out or to keep an import apart; pick it in the switcher at
              the top to view it. Changes on a branch stay there.
            </Typography>
          </Box>
          {error && (
            <Alert severity="error" onClose={() => setError(null)}>
              {error}
            </Alert>
          )}
          <Stack spacing={1} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {list.map((b) => (
              <Stack
                key={b.name}
                component="li"
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1}
                sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}
                data-testid={`branch-row-${b.name}`}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body1" sx={{ fontWeight: b.name === viewed ? 600 : undefined, overflowWrap: 'anywhere' }}>
                    {b.name === MAIN_BRANCH ? 'main (your research)' : b.name}
                    {b.name === viewed ? ' · viewing' : ''}
                  </Typography>
                  {b.name !== MAIN_BRANCH && (
                    <Typography variant="body2" color="text.secondary">
                      {b.ahead ? `${b.ahead} change${b.ahead === 1 ? '' : 's'} main doesn’t have` : 'no changes of its own'}
                      {b.behind ? ` · main has ${b.behind} newer` : ''}
                    </Typography>
                  )}
                </Box>
                <Stack direction="row" spacing={1}>
                  {b.name !== MAIN_BRANCH && canApprove && (
                    <Button size="small" color="error" disabled={busy} onClick={() => setDiscarding(b.name)} data-testid="branch-discard">
                      Discard
                    </Button>
                  )}
                </Stack>
              </Stack>
            ))}
          </Stack>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ alignItems: { sm: 'flex-start' } }}
            component="form"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <TextField
              size="small"
              label="New branch name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              helperText="Letters, numbers, dashes and slashes, e.g. test-letters or import/census"
            />
            <Button type="submit" variant="contained" disabled={busy || !newName.trim()}>
              New branch from main
            </Button>
          </Stack>
        </Stack>
      </CardContent>
      {discarding && (
        <ConfirmDeleteDialog
          title={`Discard the branch “${discarding}”?`}
          confirmLabel="Discard branch"
          onClose={() => {
            setDiscarding(null);
            setReasoning('');
          }}
          onConfirm={async () => {
            if (!reasoning.trim()) throw new Error('Say why the branch is discarded.');
            const name = discarding;
            await discardBranch(name, reasoning.trim());
            setDiscarding(null);
            setReasoning('');
            await qc.invalidateQueries({ queryKey: branchesKey });
            if (viewed === name) goTo(MAIN_BRANCH);
            // After the switch away (the app remounts on main), so nothing shown is cleared under it.
            setTimeout(() => dropQueryClient(name), 0);
          }}
        >
          <Box>
            {`Its changes disappear from the app; main is not touched. Its last state is kept as a tag, so it can be brought back with git.`}
            <TextField
              fullWidth
              multiline
              minRows={2}
              size="small"
              label="Why?"
              value={reasoning}
              onChange={(e) => setReasoning(e.target.value)}
              sx={{ mt: 2 }}
              slotProps={{ htmlInput: { 'data-testid': 'branch-discard-reason' } }}
            />
          </Box>
        </ConfirmDeleteDialog>
      )}
    </Card>
  );
}
