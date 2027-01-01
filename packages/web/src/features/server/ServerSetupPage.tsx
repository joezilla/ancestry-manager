import { useState } from 'react';
import { Alert, Box, Button, CircularProgress, FormControlLabel, LinearProgress, Radio, RadioGroup, Stack, Step, StepLabel, Stepper, TextField, Typography } from '@mui/material';
import { Navigate } from '../../ui/Link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../../auth/AuthScreens';
import { useSession } from '../../auth/session-store';
import { finishSetup, getServerSetup, saveServerSettings, testGit, type GitTest, type RepoMode, type ServerSetupState } from '../../api/server-setup';
import { BasicsForm, BlobStoreForm, DeployKeyBox } from './ServerForms';

/**
 * Story 28.6 — `/setup/server`: steps 3–6 of the first-run setup (the setup
 * code and the owner account are steps 1–2, on `/setup`). Owner only; shown
 * while a server-mode install has no data repo yet (UX spec "v1.5 server setup").
 */
export const SERVER_SETUP_KEY = ['server-setup'] as const;
const STEPS = ['Setup code', 'Owner account', 'Data repo', 'Binaries', 'Basics', 'Finish'];

export function ServerSetupPage() {
  const mode = useSession((s) => s.mode);
  const user = useSession((s) => s.user);
  const qc = useQueryClient();
  const [step, setStep] = useState(2);
  const q = useQuery({
    queryKey: SERVER_SETUP_KEY,
    queryFn: async ({ signal }) => (await getServerSetup({ signal })).data,
    refetchInterval: (query) => (query.state.data?.phase === 'finishing' ? 1000 : false),
  });
  if (mode === 'local') return <Navigate to="/" replace />;
  if (mode === 'auth' && !user) return <Navigate to="/login?next=%2Fsetup%2Fserver" replace />;
  if (user && user.role !== 'owner') return <WaitingForOwner />;
  if (q.isPending) return <Centered><CircularProgress size={28} aria-label="Loading" /></Centered>;
  if (q.isError) return <Centered><Alert severity="error">{errorMessage(q.error)}</Alert></Centered>;
  const state = q.data;
  const refresh = () => void qc.invalidateQueries({ queryKey: SERVER_SETUP_KEY });
  if (state.configured || state.phase === 'ready') {
    return (
      <Shell step={6}>
        <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
          <Alert severity="success">Your archive is ready.</Alert>
          <Button
            variant="contained"
            onClick={() => {
              qc.clear();
              // A full load, so every part of the app starts from the configured server.
              window.location.assign('/tree');
            }}
          >
            Open the archive
          </Button>
        </Stack>
      </Shell>
    );
  }
  if (state.phase === 'finishing') return <Shell step={5}><Finishing state={state} /></Shell>;
  return (
    <Shell step={step}>
      {state.phase === 'failed' && state.error ? <Alert severity="error" sx={{ mb: 2 }} role="alert">The setup didn’t finish: {state.error}. Fix it and press Finish again; steps that already worked are not repeated.</Alert> : null}
      {step === 2 ? <RepoStep state={state} onChanged={refresh} onNext={() => setStep(3)} /> : null}
      {step === 3 ? <BlobStoreForm state={state} onSaved={() => { refresh(); setStep(4); }} submitLabel="Save and continue" extraActions={<Button onClick={() => setStep(2)}>Back</Button>} /> : null}
      {step === 4 ? (
        <BasicsForm
          state={state}
          defaults={{ ...(user ? { name: user.display_name } : {}) }}
          onSaved={() => {
            refresh();
            setStep(5);
          }}
          submitLabel="Save and continue"
          extraActions={<Button onClick={() => setStep(3)}>Back</Button>}
        />
      ) : null}
      {step === 5 ? <FinishStep state={state} onBack={() => setStep(4)} onStarted={refresh} /> : null}
    </Shell>
  );
}

function Shell(props: { step: number; children: React.ReactNode }) {
  return (
    <Box component="main" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'start center', p: { xs: 2, sm: 4 } }}>
      <Stack spacing={3} sx={{ width: '100%', maxWidth: 720 }}>
        <Typography variant="h4" component="h1">
          Set up the server
        </Typography>
        <Stepper activeStep={props.step} alternativeLabel aria-label={`Step ${props.step + 1} of ${STEPS.length}`}>
          {STEPS.map((s) => (
            <Step key={s}>
              <StepLabel>{s}</StepLabel>
            </Step>
          ))}
        </Stepper>
        <Typography variant="overline" color="text.secondary">
          Step {Math.min(props.step + 1, STEPS.length)} of {STEPS.length}
        </Typography>
        {props.children}
      </Stack>
    </Box>
  );
}

function Centered(props: { children: React.ReactNode }) {
  return <Box sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2 }}>{props.children}</Box>;
}

export function WaitingForOwner() {
  return (
    <Centered>
      <Stack spacing={1} sx={{ maxWidth: 420, textAlign: 'center' }}>
        <Typography variant="h5" component="h1">
          The server is being set up
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Its owner is still finishing the setup. Try again in a little while.
        </Typography>
      </Stack>
    </Centered>
  );
}

function RepoStep(props: { state: ServerSetupState; onChanged: () => void; onNext: () => void }) {
  const choice = props.state.repo.choice;
  const [mode, setMode] = useState<RepoMode>(choice?.mode ?? 'clone');
  const [remote, setRemote] = useState(choice?.remote_url ?? '');
  const [test, setTest] = useState<GitTest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runTest = async () => {
    setBusy(true);
    setError(null);
    try {
      setTest((await testGit(remote)).data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const next = async () => {
    setBusy(true);
    setError(null);
    try {
      await saveServerSettings({ repo: { mode, ...(mode !== 'existing' && remote ? { remote_url: remote } : {}) } });
      props.onChanged();
      props.onNext();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const canNext = mode === 'empty' || mode === 'existing' || (remote !== '' && test?.read === true && test.write === true);
  return (
    <Stack spacing={2}>
      <Typography variant="body1">Where does the archive come from?</Typography>
      <RadioGroup aria-label="Data repo" value={mode} onChange={(e) => setMode(e.target.value as RepoMode)}>
        <FormControlLabel value="clone" control={<Radio />} label="Clone it from GitHub (recommended)" />
        {props.state.repo.is_checkout ? <FormControlLabel value="existing" control={<Radio />} label={`Use the checkout already in ${props.state.repo.dir}`} /> : null}
        <FormControlLabel value="empty" control={<Radio />} label="Start an empty archive" />
      </RadioGroup>
      {mode === 'clone' ? (
        <Stack spacing={2}>
          <TextField label="GitHub repository (SSH address)" value={remote} onChange={(e) => { setRemote(e.target.value); setTest(null); }} placeholder="git@github.com:you/your-archive.git" helperText="The server signs in with an SSH key, so use the SSH address, not https" fullWidth />
          <DeployKeyBox state={props.state} onChanged={props.onChanged} />
          <Box>
            <Button variant="outlined" disabled={busy || !remote || !props.state.deploy_key} onClick={() => void runTest()}>
              Test access
            </Button>
          </Box>
          {test ? (
            <Alert severity={test.read && test.write ? 'success' : 'error'} role="status">
              Read {test.read ? '✓' : '✗'} · Write {test.write ? '✓' : '✗'}
              {test.empty ? ' · the repository is empty (a new archive starts there)' : ''}
              {test.error ? ` — ${test.error}` : ''}
            </Alert>
          ) : null}
        </Stack>
      ) : null}
      {mode === 'empty' ? <Typography variant="body2" color="text.secondary">A new, empty archive is created in {props.state.repo.dir}. You can connect it to GitHub later.</Typography> : null}
      {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
      <Box>
        <Button variant="contained" disabled={busy || !canNext} onClick={() => void next()}>
          Continue
        </Button>
      </Box>
    </Stack>
  );
}

function FinishStep(props: { state: ServerSetupState; onBack: () => void; onStarted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const f = props.state.fields;
  const choice = props.state.repo.choice;
  const driver = String(f['blob_store.driver']?.value ?? 'none');
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await finishSetup();
      props.onStarted();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack spacing={2}>
      <Typography variant="body1">Ready to finish:</Typography>
      <Box component="ul" sx={{ m: 0, pl: 3 }}>
        <li>Data repo: {choice ? (choice.mode === 'clone' ? `clone ${choice.remote_url ?? ''}` : choice.mode === 'empty' ? 'start an empty archive' : 'use the existing checkout') : 'not chosen yet'}</li>
        <li>Binaries: {driver === 's3' ? `S3 bucket ${String(f['blob_store.s3_bucket']?.value ?? '')}` : driver === 'local' ? `folder ${String(f['blob_store.dir']?.value ?? '')}` : 'none for now'}</li>
        <li>
          Commits as: {String(f.git_identity_name?.value ?? '—')} &lt;{String(f.git_identity_email?.value ?? '—')}&gt;, pushing every {String(f.push_interval_minutes?.value ?? 15)} minutes
        </li>
      </Box>
      {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
      <Stack direction="row" spacing={1}>
        <Button variant="contained" disabled={busy || !choice} onClick={() => void start()}>
          Finish setup
        </Button>
        <Button onClick={props.onBack}>Back</Button>
      </Stack>
    </Stack>
  );
}

function Finishing({ state }: { state: ServerSetupState }) {
  const p = state.progress;
  const pct = p?.total ? Math.round(((p.done ?? 0) / p.total) * 100) : undefined;
  return (
    <Stack spacing={2} role="status" aria-live="polite">
      <Typography variant="body1">{p ? `${p.message}${pct !== undefined ? ` (${pct}%)` : '…'}` : 'Finishing…'}</Typography>
      <LinearProgress variant={pct !== undefined ? 'determinate' : 'indeterminate'} value={pct ?? 0} aria-label="Setup progress" />
      <Typography variant="body2" color="text.secondary">
        Cloning a large archive and building its index can take a few minutes. You can leave this page open.
      </Typography>
    </Stack>
  );
}
