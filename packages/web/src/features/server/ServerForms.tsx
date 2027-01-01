import { useState, type ReactNode } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  FormControl,
  FormControlLabel,
  FormLabel,
  IconButton,
  InputAdornment,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { errorMessage } from '../../auth/AuthScreens';
import { copyText, Icon } from '../../ui';
import {
  createDeployKey,
  resumeSync,
  saveServerSettings,
  syncNow,
  testBlobs,
  type BlobStoreInput,
  type BlobTest,
  type FieldState,
  type ServerSetupState,
  type SyncStatus,
  type WizardFieldKey,
} from '../../api/server-setup';

/**
 * Story 28.6 — the pieces shared by the first-run setup (/setup/server) and
 * Settings → Server (/settings/server): locked fields, secrets that are never
 * shown again, the blob-store and basics forms, the deploy key and the sync panel.
 */

export function lockCaption(f: FieldState | undefined): string | null {
  if (!f?.locked) return null;
  return f.source === 'env' ? `Set by the environment (${f.env})` : 'Set in the config file';
}

function LockAdornment({ field }: { field: FieldState | undefined }) {
  if (!field?.locked) return null;
  return (
    <InputAdornment position="end">
      <Icon name="lock" aria-label="locked" style={{ fontSize: 20 }} />
    </InputAdornment>
  );
}

/** A text field for a setting: read-only with a caption when the environment or the toml sets it. */
export function SettingField(props: { label: string; field: FieldState | undefined; value: string; onChange: (v: string) => void; placeholder?: string; helperText?: string; type?: string; required?: boolean }) {
  const caption = lockCaption(props.field);
  const locked = props.field?.locked === true;
  return (
    <TextField
      label={props.label}
      value={locked ? String(props.field?.value ?? '') : props.value}
      onChange={(e) => props.onChange(e.target.value)}
      placeholder={props.placeholder}
      helperText={caption ?? props.helperText ?? ' '}
      type={props.type}
      required={props.required}
      fullWidth
      slotProps={{ input: { readOnly: locked, endAdornment: <LockAdornment field={props.field} /> } }}
    />
  );
}

/** A secret: "Saved" with Replace once set; the value is never shown or fetched. */
export function SecretField(props: { label: string; field: FieldState | undefined; value: string; onChange: (v: string) => void }) {
  const [replacing, setReplacing] = useState(false);
  const caption = lockCaption(props.field);
  if (props.field?.locked) {
    return <TextField label={props.label} value={props.field.set ? 'Saved' : ''} helperText={caption ?? ' '} fullWidth slotProps={{ input: { readOnly: true, endAdornment: <LockAdornment field={props.field} /> } }} />;
  }
  if (props.field?.set && !replacing) {
    return (
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <TextField label={props.label} value="Saved" helperText="Never shown again" fullWidth slotProps={{ input: { readOnly: true } }} />
        <Button onClick={() => setReplacing(true)}>Replace</Button>
      </Stack>
    );
  }
  return <TextField label={props.label} type="password" autoComplete="off" value={props.value} onChange={(e) => props.onChange(e.target.value)} helperText=" " fullWidth />;
}

const val = (fields: ServerSetupState['fields'], k: WizardFieldKey): string => {
  const v = fields[k]?.value;
  return v === undefined ? '' : String(v);
};

/** Step 4 / Settings: where binaries live. */
export function BlobStoreForm(props: { state: ServerSetupState; onSaved: () => void; submitLabel?: string; extraActions?: ReactNode }) {
  const f = props.state.fields;
  const lockedAll = f['blob_store.driver']?.locked === true;
  const initialDriver = (val(f, 'blob_store.driver') || 'none') as BlobStoreInput['driver'];
  const [driver, setDriver] = useState<BlobStoreInput['driver']>(initialDriver);
  const [endpoint, setEndpoint] = useState(val(f, 'blob_store.s3_endpoint'));
  const [bucket, setBucket] = useState(val(f, 'blob_store.s3_bucket'));
  const [region, setRegion] = useState(val(f, 'blob_store.s3_region'));
  const [keyId, setKeyId] = useState('');
  const [secret, setSecret] = useState('');
  const [dir, setDir] = useState(val(f, 'blob_store.dir'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<BlobTest | null>(null);
  const input = (): BlobStoreInput =>
    driver === 's3'
      ? { driver, s3_endpoint: endpoint, s3_bucket: bucket, ...(region ? { s3_region: region } : {}), ...(keyId ? { s3_access_key_id: keyId } : {}), ...(secret ? { s3_secret_access_key: secret } : {}) }
      : driver === 'local'
        ? { driver, dir }
        : { driver: 'none' };
  const run = async (what: 'test' | 'save') => {
    setBusy(true);
    setError(null);
    try {
      if (what === 'test') setTest((await testBlobs(input())).data);
      else {
        if (!lockedAll) await saveServerSettings({ blob_store: input() });
        setKeyId('');
        setSecret('');
        props.onSaved();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack spacing={2}>
      {f['blob_store.driver']?.error ? <Alert severity="error">The config file’s [blob_store] can’t be read: {f['blob_store.driver'].error}</Alert> : null}
      {lockedAll ? <Alert severity="info" icon={<Icon name="lock" />}>{lockCaption(f['blob_store.driver']) ?? 'The blob store is set outside the app'}; it can’t be changed here.</Alert> : null}
      <FormControl disabled={lockedAll}>
        <FormLabel id="blob-driver">Where binaries (photos, documents) are stored</FormLabel>
        <RadioGroup aria-labelledby="blob-driver" value={driver} onChange={(e) => setDriver(e.target.value as BlobStoreInput['driver'])}>
          <FormControlLabel value="s3" control={<Radio />} label="Cloudflare R2 or another S3-compatible store" />
          <FormControlLabel value="local" control={<Radio />} label="A folder on this server" />
          <FormControlLabel value="none" control={<Radio />} label="None for now (binaries stay in git)" />
        </RadioGroup>
      </FormControl>
      {driver === 's3' ? (
        <>
          <SettingField label="Endpoint" field={f['blob_store.s3_endpoint']} value={endpoint} onChange={setEndpoint} placeholder="https://<account-id>.r2.cloudflarestorage.com" required />
          <SettingField label="Bucket" field={f['blob_store.s3_bucket']} value={bucket} onChange={setBucket} required />
          <SettingField label="Region" field={f['blob_store.s3_region']} value={region} onChange={setRegion} placeholder="auto" />
          <SecretField label="Access key id" field={f['blob_store.s3_access_key_id']} value={keyId} onChange={setKeyId} />
          <SecretField label="Secret access key" field={f['blob_store.s3_secret_access_key']} value={secret} onChange={setSecret} />
        </>
      ) : null}
      {driver === 'local' ? <SettingField label="Folder (absolute path inside the container, e.g. /blobs)" field={f['blob_store.dir']} value={dir} onChange={setDir} required /> : null}
      {test ? (
        <Alert severity={test.ok ? 'success' : 'error'} role="status">
          {test.ok ? 'Connection works: a test object was written, read back and deleted.' : `Connection failed${test.error ? `: ${test.error}` : ''}.`}
          {' '}
          {test.steps.map((s) => `${s.name} ${s.ok ? '✓' : '✗'}`).join(' · ')}
        </Alert>
      ) : null}
      {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
      <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }} useFlexGap>
        {driver !== 'none' && !lockedAll ? (
          <Button variant="outlined" disabled={busy} onClick={() => void run('test')}>
            Test connection
          </Button>
        ) : null}
        <Button variant="contained" disabled={busy} onClick={() => void run('save')}>
          {props.submitLabel ?? 'Save'}
        </Button>
        {props.extraActions}
      </Stack>
    </Stack>
  );
}

/** Step 5 / Settings: commit identity and push interval. */
export function BasicsForm(props: { state: ServerSetupState; defaults?: { name?: string; email?: string }; onSaved: () => void; submitLabel?: string; extraActions?: ReactNode }) {
  const f = props.state.fields;
  const [name, setName] = useState(val(f, 'git_identity_name') || props.defaults?.name || '');
  const [email, setEmail] = useState(val(f, 'git_identity_email') || props.defaults?.email || '');
  const [interval, setInterval] = useState(val(f, 'push_interval_minutes') || '15');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const basics: Record<string, unknown> = {};
      if (!f.git_identity_name?.locked) basics.git_identity_name = name;
      if (!f.git_identity_email?.locked) basics.git_identity_email = email;
      if (!f.push_interval_minutes?.locked) basics.push_interval_minutes = Number(interval);
      await saveServerSettings({ basics });
      props.onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack spacing={2}>
      <SettingField label="Commit name" field={f.git_identity_name} value={name} onChange={setName} helperText="Shown as the author of the server’s own commits (merges from GitHub)" required />
      <SettingField label="Commit email" field={f.git_identity_email} value={email} onChange={setEmail} type="email" required />
      <SettingField label="Push to GitHub every (minutes)" field={f.push_interval_minutes} value={interval} onChange={setInterval} type="number" helperText="1–1440; the server also pushes a minute after each change" />
      {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
      <Stack direction="row" spacing={1}>
        <Button variant="contained" disabled={busy || (!f.git_identity_name?.locked && !name) || (!f.git_identity_email?.locked && !email)} onClick={() => void save()}>
          {props.submitLabel ?? 'Save'}
        </Button>
        {props.extraActions}
      </Stack>
    </Stack>
  );
}

/** The server's SSH key for GitHub (a deploy key or an account key): create, show (public half only), copy, rotate. */
export function DeployKeyBox(props: { state: ServerSetupState; onChanged: () => void; allowRotate?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const key = props.state.deploy_key;
  const make = async (rotate: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await createDeployKey(rotate);
      props.onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!key) return;
    setCopied(await copyText(key.public_key));
  };
  return (
    <Stack spacing={1.5}>
      {key ? (
        <>
          <Typography variant="body2" component="div">
            Register this SSH public key on GitHub, with permission to push. Either:
            <Box component="ul" sx={{ my: 0.5, pl: 2.5 }}>
              <li>
                <b>Only this repository</b> (recommended): open the repository on GitHub, then its own <b>Settings</b> tab →{' '}
                <b>Deploy keys</b> (under Security) → <b>Add deploy key</b>. Paste the key and tick <b>Allow write access</b>.
              </li>
              <li>
                <b>Your whole account</b>: your picture → <b>Settings → SSH and GPG keys → New SSH key</b>. The server can then
                reach every repository your account can.
              </li>
            </Box>
            A key can be registered in only one of these places.
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
            <Box component="pre" sx={{ m: 0, p: 1.5, flex: 1, bgcolor: 'action.hover', borderRadius: 1, fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }} aria-label="SSH public key">
              {key.public_key}
            </Box>
            <Tooltip title={copied ? 'Copied' : 'Copy'}>
              <IconButton aria-label="Copy the SSH key" onClick={() => void copy()}>
                <Icon name="content_copy" style={{ fontSize: 20 }} />
              </IconButton>
            </Tooltip>
          </Box>
          <Typography variant="caption" color="text.secondary">
            Fingerprint {key.fingerprint}
          </Typography>
          {props.allowRotate ? (
            <Box>
              <Button size="small" disabled={busy} onClick={() => void make(true)}>
                Replace the key (then update it on GitHub)
              </Button>
            </Box>
          ) : null}
        </>
      ) : (
        <Box>
          <Button variant="outlined" disabled={busy} onClick={() => void make(false)}>
            Create SSH key
          </Button>
        </Box>
      )}
      {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
    </Stack>
  );
}

const SYNC_TEXT: Record<SyncStatus['state'], string> = {
  idle: 'Waiting for the first run',
  running: 'Syncing now…',
  ok: 'In sync with GitHub',
  offline: 'GitHub can’t be reached; retrying',
  'auth-failed': 'GitHub refused the server\'s SSH key',
  conflict: 'Paused: GitHub has changes that conflict with this server',
  blocked: 'Paused: the server copy needs attention',
  'no-remote': 'No GitHub remote configured',
};

const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString() : '—');

/** The sync panel (Settings → Server). */
export function SyncPanel(props: { sync: SyncStatus | null; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = props.sync;
  if (!s) return <Typography variant="body2" color="text.secondary">Sync starts once the server is set up.</Typography>;
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      props.onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const stopped = s.state === 'conflict' || s.state === 'blocked';
  return (
    <Stack spacing={1.5}>
      <Alert severity={s.state === 'ok' ? 'success' : stopped || s.state === 'auth-failed' ? 'warning' : 'info'} role="status">
        {SYNC_TEXT[s.state]}
        {s.ahead > 0 ? ` · ${s.ahead} commit(s) to push` : ''}
        {s.behind > 0 ? ` · ${s.behind} commit(s) to pull` : ''}
        {s.last_error ? ` — ${s.last_error}` : ''}
        {stopped ? ' Branches and snapshots are not sent to GitHub either until then.' : ''}
      </Alert>
      <Typography variant="body2" color="text.secondary">
        Last successful sync: {when(s.last_success_at)} · Next run: {when(s.next_run_at)}
      </Typography>
      {s.refs_failed ? (
        <Alert severity="warning" data-testid="sync-refs-failed">
          {s.refs_failed === 1 ? '1 branch or snapshot' : `${s.refs_failed} branches and snapshots`} could not be sent to GitHub (the remote refused them or could not be reached); main is not affected. Trying again{' '}
          {s.refs_retry_at && Date.parse(s.refs_retry_at) > Date.now() ? `after ${when(s.refs_retry_at)}` : 'with the next sync'}.
        </Alert>
      ) : null}
      {s.refs_conflicted ? (
        <Alert severity="warning" data-testid="sync-refs-conflicted">
          {s.refs_conflicted === 1 ? '1 branch or snapshot was' : `${s.refs_conflicted} branches and snapshots were`} not sent: GitHub has the same name with other history, or the name is not one the app accepts. Nothing on GitHub was overwritten. Rename it on one side, or delete it on GitHub.
        </Alert>
      ) : null}
      {s.refs_kept ? (
        <Alert severity="info" data-testid="sync-refs-kept">
          {s.refs_kept === 1 ? '1 branch deleted here is' : `${s.refs_kept} branches deleted here are`} still on GitHub: their last state is kept only there, so the app leaves {s.refs_kept === 1 ? 'it' : 'them'} alone. Delete {s.refs_kept === 1 ? 'it' : 'them'} on GitHub if no longer wanted.
        </Alert>
      ) : null}
      {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
      <Stack direction="row" spacing={1}>
        <Button variant="outlined" disabled={busy || s.state === 'running' || stopped} onClick={() => void act(syncNow)}>
          Sync now
        </Button>
        {stopped ? (
          <Button variant="contained" disabled={busy} onClick={() => void act(resumeSync)}>
            Resume
          </Button>
        ) : null}
      </Stack>
    </Stack>
  );
}

export function Section(props: { title: string; children: ReactNode; intro?: string | undefined }) {
  return (
    <Card variant="outlined">
      <CardContent>
        <Typography variant="h6" component="h2" gutterBottom>
          {props.title}
        </Typography>
        {props.intro ? (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {props.intro}
          </Typography>
        ) : null}
        {props.children}
      </CardContent>
    </Card>
  );
}
