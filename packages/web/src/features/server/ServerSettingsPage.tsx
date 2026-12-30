import { useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack, TextField, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../../auth/AuthScreens';
import { getServerSetup, saveServerSettings, testGit, type GitTest } from '../../api/server-setup';
import { BasicsForm, BlobStoreForm, DeployKeyBox, Section, SyncPanel } from './ServerForms';
import { SERVER_SETUP_KEY } from './ServerSetupPage';

/**
 * Story 28.6 — `/settings/server` (owner, server mode): the data repo
 * (read-only), the deploy key, binaries and basics (applied in place), and
 * the GitHub sync panel.
 */
export function ServerSettingsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SERVER_SETUP_KEY, queryFn: async ({ signal }) => (await getServerSetup({ signal })).data, refetchInterval: 15_000 });
  if (q.isPending) return <CircularProgress size={28} aria-label="Loading" />;
  if (q.isError) return <Alert severity="error">{errorMessage(q.error)}</Alert>;
  const state = q.data;
  const refresh = () => void qc.invalidateQueries({ queryKey: SERVER_SETUP_KEY });
  return (
    <Stack spacing={3} sx={{ maxWidth: 880 }}>
      <Typography variant="h4" component="h1">
        Server
      </Typography>
      <Section title="GitHub sync" intro="The server pushes its changes to GitHub on a schedule and pulls changes made elsewhere (merging, never rewriting history).">
        <SyncPanel sync={state.sync} onChanged={refresh} />
      </Section>
      <Section title="Data repo">
        <Typography variant="body2">Folder: {state.repo.dir}</Typography>
        <Typography variant="body2">GitHub remote: {state.repo.remote_url ?? 'none'}</Typography>
        {state.repo.remote_url === null ? <ConnectRemote onDone={refresh} hasKey={state.deploy_key !== null} /> : null}
      </Section>
      <Section title="SSH key for GitHub" intro="The key the server uses to pull from and push to GitHub. Only the public half is ever shown.">
        <DeployKeyBox state={state} onChanged={refresh} allowRotate />
      </Section>
      <Section title="Binaries">
        <BlobStoreForm key={JSON.stringify(state.fields['blob_store.driver'])} state={state} onSaved={refresh} />
      </Section>
      <Section title="Basics">
        <BasicsForm key={String(state.fields.git_identity_name?.value)} state={state} onSaved={refresh} />
      </Section>
      {state.lan_urls.length > 0 ? (
        <Section title={state.lan_urls_are_container ? 'Container addresses' : 'Address'} intro={state.lan_urls_are_container ? 'These are the container’s own addresses. From other machines use the server’s address, e.g. http://<unraid-ip>:3000 (MCP: …/mcp). Set ANCESTRY_PUBLIC_ORIGIN to show it here.' : undefined}>
          {state.lan_urls.map((u) => (
            <Typography key={u} variant="body2">
              {u} (MCP: {u}/mcp)
            </Typography>
          ))}
        </Section>
      ) : null}
    </Stack>
  );
}

/** Connect an archive that has no remote (e.g. started empty) to a GitHub repository. */
function ConnectRemote(props: { onDone: () => void; hasKey: boolean }) {
  const [remote, setRemote] = useState('');
  const [test, setTest] = useState<GitTest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (what: 'test' | 'connect') => {
    setBusy(true);
    setError(null);
    try {
      if (what === 'test') setTest((await testGit(remote)).data);
      else {
        await saveServerSettings({ remote_url: remote });
        props.onDone();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack spacing={1.5} sx={{ mt: 2 }}>
      <Typography variant="body2">Connect this archive to a GitHub repository (create the SSH key below first and register it on GitHub with write access).</Typography>
      <TextField label="GitHub repository (SSH address)" value={remote} onChange={(e) => { setRemote(e.target.value); setTest(null); }} placeholder="git@github.com:you/your-archive.git" helperText="An empty repository: this archive’s history becomes its history" fullWidth />
      {test ? <Alert severity={test.read && test.write ? 'success' : 'error'}>Read {test.read ? '✓' : '✗'} · Write {test.write ? '✓' : '✗'}{test.error ? ` — ${test.error}` : ''}</Alert> : null}
      {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button variant="outlined" disabled={busy || !remote || !props.hasKey} onClick={() => void act('test')}>
          Test access
        </Button>
        <Button variant="contained" disabled={busy || !(test?.read && test.write)} onClick={() => void act('connect')}>
          Connect
        </Button>
      </Box>
    </Stack>
  );
}
