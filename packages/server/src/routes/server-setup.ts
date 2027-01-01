import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AppSettingsError,
  PrepareRepoError,
  WIZARD_FIELDS,
  configDir,
  createBlobStore,
  describeWizardFields,
  loadBlobStoreConfig,
  prepareDataRepo,
  refreshRepoLayout,
  stateDir,
  readSecrets,
  testRemoteAccess,
  validateRemoteUrl,
  writeAppSettings,
  writeSecrets,
  type AppBlobStoreSettings,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, problem, withSafeDetail } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { DeployKeyError, ensureDeployKey, readDeployKey, sshCommandFor } from '../git-sync/deploy-key.js';
import { applyBlobStore, applyIdentity, hasCommits, prepareServerSync, reloadSettings } from '../server-setup/runtime.js';

/**
 * Story 28.6 — the first-run server setup and Settings → Server API
 * (server-deployment-spec §7). Owner only (capability `settings`); 404 in
 * local mode. Secrets are accepted, stored in `/config/secrets.json`, and
 * never sent back: the API only says whether one is set.
 */

type Body = Record<string, unknown>;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

function lanUrls(port: number): string[] {
  const out: string[] = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${port}`);
  }
  return out;
}

export function registerServerSetupRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const fail = (request: FastifyRequest, reply: FastifyReply, status: number, detail: string, type: string = ERROR_TYPES.validation): FastifyReply => {
    sendProblem(reply, problem({ type, title: status === 409 ? 'Conflict' : status === 404 ? 'Not Found' : status === 503 ? 'Unavailable' : 'Invalid request', status, detail, requestId: request.requestId }));
    return reply;
  };
  const serverOnly = (request: FastifyRequest, reply: FastifyReply): boolean => {
    if (ctx.serverMode) return true;
    fail(request, reply, 404, 'not-server-mode: the server setup exists only in server mode (the Docker container)', ERROR_TYPES.not_found);
    return false;
  };
  const cfg = (): string => configDir(process.env);
  const setupDone = (): boolean => ctx.lifecycle?.status !== 'setup-required';

  app.get('/api/server/setup', async (request, reply) => {
    if (!serverOnly(request, reply)) return reply;
    const snapshot = await reloadSettings();
    const fields = describeWizardFields(snapshot);
    const isCheckout = await hasCommits(ctx.dataRepoRoot);
    let remoteUrl: string | null = null;
    if (isCheckout) {
      const { git } = await import('@ancestry-manager/core');
      remoteUrl = (await git(ctx.dataRepoRoot, ['remote', 'get-url', 'origin']).catch(() => '')).trim() || null;
    }
    const state = ctx.serverSetup ?? { phase: setupDone() ? 'ready' : 'needs-config' };
    return {
      server_mode: true,
      configured: setupDone(),
      phase: setupDone() ? 'ready' : state.phase,
      fields,
      deploy_key: await readDeployKey(cfg()),
      repo: { dir: ctx.dataRepoRoot, is_checkout: isCheckout, remote_url: remoteUrl, choice: state.repo ?? null },
      ...(state.progress ? { progress: state.progress } : {}),
      ...(state.error ? { error: state.error } : {}),
      lan_urls: process.env.ANCESTRY_PUBLIC_ORIGIN ? [process.env.ANCESTRY_PUBLIC_ORIGIN] : lanUrls(ctx.port),
      lan_urls_are_container: !process.env.ANCESTRY_PUBLIC_ORIGIN,
      sync: ctx.gitSync?.getStatus() ?? null,
    };
  });

  app.post('/api/server/deploy-key', async (request, reply) => {
    if (!serverOnly(request, reply)) return reply;
    const body = (request.body ?? {}) as Body;
    const rotate = body.rotate === true;
    const existing = await readDeployKey(cfg());
    if (existing && !rotate) return fail(request, reply, 409, 'key-exists: an SSH key exists; pass { "rotate": true } to replace it (then update it on GitHub)', ERROR_TYPES.conflict);
    try {
      const key = await ensureDeployKey(cfg(), { rotate });
      ctx.audit?.('server.deploy-key.created', { rotated: rotate, fingerprint: key.fingerprint });
      return key;
    } catch (err) {
      if (err instanceof DeployKeyError) {
        // Story 35.6 — fixed text with a hint for the owner, not error output: kept in the 500 body.
        sendProblem(reply, withSafeDetail(problem({ type: ERROR_TYPES.internal, title: 'Deploy key not created', status: 500, detail: err.message, requestId: request.requestId })));
        return reply;
      }
      throw err;
    }
  });

  app.post('/api/server/test/git', async (request, reply) => {
    if (!serverOnly(request, reply)) return reply;
    const url = str(((request.body ?? {}) as Body).remote_url);
    if (!url) return fail(request, reply, 422, 'remote_url is required (git@github.com:owner/repo.git)');
    try {
      validateRemoteUrl(url);
    } catch (err) {
      return fail(request, reply, 422, (err as Error).message);
    }
    const r = await testRemoteAccess(url, await sshCommandFor(cfg()));
    return { read: r.read, write: r.write, empty: r.empty, has_main: r.hasMain, ...(r.error ? { error: r.error } : {}) };
  });

  app.post('/api/server/test/blobs', async (request, reply) => {
    if (!serverOnly(request, reply)) return reply;
    const b = (request.body ?? {}) as Body;
    const driver = b.driver === 'local' || b.driver === 's3' ? b.driver : undefined;
    if (!driver) return fail(request, reply, 422, 'driver must be "s3" or "local"');
    const stored = await readSecrets(cfg());
    const savedBlob = (await reloadSettings()).app.blob_store;
    const layer: Record<string, string> = { driver };
    for (const k of ['dir', 's3_endpoint', 's3_bucket', 's3_region'] as const) {
      const v = str(b[k]);
      if (v) layer[k] = v;
    }
    // 28.6 review: saved keys are only ever sent to the saved endpoint and bucket.
    const sameTarget = savedBlob?.driver === 's3' && savedBlob.s3_endpoint === layer.s3_endpoint && savedBlob.s3_bucket === layer.s3_bucket;
    const keyId = str(b.s3_access_key_id) ?? (sameTarget ? stored.s3_access_key_id : undefined);
    const secret = str(b.s3_secret_access_key) ?? (sameTarget ? stored.s3_secret_access_key : undefined);
    if (keyId) layer.s3_access_key_id = keyId;
    if (secret) layer.s3_secret_access_key = secret;
    if (driver === 'local') {
      const bad = localDirProblem(layer.dir ?? '', ctx.dataRepoRoot);
      if (bad) return fail(request, reply, 422, bad);
    }
    const steps: Array<{ name: 'put' | 'get' | 'delete'; ok: boolean }> = [];
    try {
      const config = loadBlobStoreConfig({}, undefined, layer);
      if (!config) return fail(request, reply, 422, 'incomplete blob-store settings');
      const store = await createBlobStore(config, { dataRepoRoot: ctx.dataRepoRoot });
      const bytes = randomBytes(64);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      await store.put({ sha256, size: bytes.length }, Readable.from([bytes]));
      steps.push({ name: 'put', ok: true });
      const chunks: Buffer[] = [];
      for await (const c of await store.get(sha256)) chunks.push(Buffer.from(c as Buffer));
      const same = Buffer.concat(chunks).equals(bytes);
      steps.push({ name: 'get', ok: same });
      await store.delete(sha256);
      steps.push({ name: 'delete', ok: true });
      return { ok: same, steps, ...(same ? {} : { error: 'the test object came back different' }) };
    } catch (err) {
      // Name the failing step; never echo keys or raw SDK messages that may hold them.
      const step = ['put', 'get', 'delete'][steps.length] ?? 'setup';
      const name = (err as Error).name;
      const hint = /AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|Forbidden|403/.test(`${name} ${(err as Error).message}`)
        ? 'the keys were refused (check the access key and secret, and that they can write to this bucket)'
        : /NoSuchBucket/.test(`${name} ${(err as Error).message}`)
          ? 'the bucket does not exist'
          : /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|fetch failed|Network/i.test(`${name} ${(err as Error).message}`)
            ? 'the endpoint cannot be reached'
            : name === 'BlobConfigError'
              ? (err as Error).message
              : 'the store did not accept the test object';
      return { ok: false, steps: [...steps, { name: step as 'put', ok: false }], error: hint };
    }
  });

  app.put('/api/server/settings', async (request, reply) => {
    if (!serverOnly(request, reply)) return reply;
    if (ctx.serverSetup?.phase === 'finishing') return fail(request, reply, 409, 'the setup is finishing; wait until it is done', ERROR_TYPES.conflict);
    const b = (request.body ?? {}) as Body;
    const finishingNow = (): boolean => ctx.serverSetup?.phase === 'finishing';
    const snapshot = await reloadSettings();
    const fields = describeWizardFields(snapshot);
    const locked = (key: string): boolean => (fields as Record<string, { locked: boolean }>)[key]?.locked === true;
    const lockedHit: string[] = [];
    try {
      // Repo choice (setup only).
      if (b.repo !== undefined) {
        if (setupDone()) return fail(request, reply, 409, 'repo-configured: the data repo is already set up', ERROR_TYPES.conflict);
        const r = b.repo as Body;
        const mode = r.mode === 'clone' || r.mode === 'existing' || r.mode === 'empty' ? r.mode : undefined;
        if (!mode) return fail(request, reply, 422, 'repo.mode must be clone, existing or empty');
        const remote = str(r.remote_url);
        if (mode === 'clone' && !remote) return fail(request, reply, 422, 'repo.remote_url is required to clone');
        if (remote) validateRemoteUrl(remote);
        const st = (ctx.serverSetup ??= { phase: 'needs-config' });
        const next: { mode: 'clone' | 'existing' | 'empty'; remote_url?: string } = { mode, ...(remote ? { remote_url: remote } : {}) };
        // An earlier attempt already prepared /data: the choice can't change any more (it would be silently ignored).
        if (st.repoDone && (st.repo?.mode !== next.mode || st.repo?.remote_url !== next.remote_url)) {
          return fail(request, reply, 409, 'repo-prepared: an earlier attempt already set up the data folder with another choice; empty the data folder and restart the container to choose again', ERROR_TYPES.conflict);
        }
        st.repo = next; // in place: a running finish keeps the same state object
      }
      // Connect an archive without a remote to GitHub (after setup; e.g. one started empty).
      if (b.remote_url !== undefined) {
        if (!setupDone()) return fail(request, reply, 409, 'choose the remote in the data repo step during setup', ERROR_TYPES.conflict);
        const remote = str(b.remote_url);
        if (!remote) return fail(request, reply, 422, 'remote_url is required');
        validateRemoteUrl(remote);
        const { git } = await import('@ancestry-manager/core');
        const remotes = (await git(ctx.dataRepoRoot, ['remote'])).split('\n').map((x) => x.trim());
        if (remotes.includes('origin')) return fail(request, reply, 409, 'remote-exists: this archive already has a GitHub remote', ERROR_TYPES.conflict);
        const ssh = await sshCommandFor(cfg());
        // 28.6 review: only an empty GitHub repository can take this archive (histories can't be merged).
        const access = await testRemoteAccess(remote, ssh);
        if (!access.read || !access.write) return fail(request, reply, 422, `the server can't use that repository: ${access.error ?? 'no write access'}`);
        if (!access.empty) return fail(request, reply, 409, 'remote-not-empty: that GitHub repository already has history; to use it, empty the data folder and set the server up again with "Clone from GitHub"', ERROR_TYPES.conflict);
        await git(ctx.dataRepoRoot, ['remote', 'add', 'origin', remote]);
        try {
          if (ssh) await git(ctx.dataRepoRoot, ['config', 'core.sshCommand', ssh]);
        } catch (err) {
          await git(ctx.dataRepoRoot, ['remote', 'remove', 'origin']).catch(() => '');
          throw err;
        }
        void ctx.gitSync?.runNow().catch(() => undefined);
      }
      // Binaries.
      if (b.blob_store !== undefined) {
        const bs = b.blob_store as Body | null;
        for (const f of WIZARD_FIELDS) if (f.key.startsWith('blob_store.') && locked(f.key)) lockedHit.push(f.key);
        if (lockedHit.length > 0) return fail(request, reply, 409, `field-locked: the blob store is set by the environment or the config file (${lockedHit.join(', ')})`, ERROR_TYPES.conflict);
        if (bs === null || bs.driver === 'none') {
          await writeAppSettings(cfg(), { blob_store: null });
          await writeSecrets(cfg(), { s3_access_key_id: null, s3_secret_access_key: null });
        } else {
          const driver = bs.driver === 's3' || bs.driver === 'local' ? bs.driver : undefined;
          if (!driver) return fail(request, reply, 422, 'blob_store.driver must be s3, local or none');
          const next: AppBlobStoreSettings = { driver };
          for (const k of ['dir', 's3_endpoint', 's3_bucket', 's3_region'] as const) {
            const v = str(bs[k]);
            if (v) next[k] = v;
          }
          if (driver === 's3' && (!next.s3_endpoint || !next.s3_bucket)) return fail(request, reply, 422, 'an S3 store needs an endpoint and a bucket');
          if (driver === 'local' && !next.dir) return fail(request, reply, 422, 'a local store needs a folder');
          if (driver === 'local') {
            const bad = localDirProblem(next.dir as string, ctx.dataRepoRoot);
            if (bad) return fail(request, reply, 422, bad);
          }
          // 28.6 review: validate the whole config (incl. saved keys) before anything is written.
          const stored = await readSecrets(cfg());
          const probe: Record<string, string> = { ...(next as unknown as Record<string, string>) };
          const kId = str(bs.s3_access_key_id) ?? stored.s3_access_key_id;
          const kSecret = str(bs.s3_secret_access_key) ?? stored.s3_secret_access_key;
          if (driver === 's3') {
            if (kId) probe.s3_access_key_id = kId;
            if (kSecret) probe.s3_secret_access_key = kSecret;
          }
          try {
            const cfgProbe = loadBlobStoreConfig({}, undefined, probe);
            if (!cfgProbe) return fail(request, reply, 422, 'incomplete blob-store settings');
            if (driver === 'local') await createBlobStore(cfgProbe, { dataRepoRoot: ctx.dataRepoRoot });
          } catch (err) {
            return fail(request, reply, 422, (err as Error).name === 'BlobConfigError' ? (err as Error).message : 'the blob-store settings are not valid');
          }
          await writeAppSettings(cfg(), { blob_store: next });
          const keyId = str(bs.s3_access_key_id);
          const secret = str(bs.s3_secret_access_key);
          if (driver === 's3' && (keyId || secret)) await writeSecrets(cfg(), { ...(keyId ? { s3_access_key_id: keyId } : {}), ...(secret ? { s3_secret_access_key: secret } : {}) });
          if (driver === 'local') await writeSecrets(cfg(), { s3_access_key_id: null, s3_secret_access_key: null });
        }
        if (setupDone() && !finishingNow()) await applyBlobStore(ctx, await reloadSettings());
      }
      // Basics.
      if (b.basics !== undefined) {
        const bb = b.basics as Body;
        const patch: Record<string, unknown> = {};
        for (const k of ['git_identity_name', 'git_identity_email'] as const) {
          if (bb[k] === undefined) continue;
          if (locked(k)) lockedHit.push(k);
          else patch[k] = str(bb[k]) ?? null;
        }
        if (bb.push_interval_minutes !== undefined) {
          if (locked('push_interval_minutes')) lockedHit.push('push_interval_minutes');
          else {
            const n = Number(bb.push_interval_minutes);
            if (!Number.isInteger(n) || n < 1 || n > 1440) return fail(request, reply, 422, 'push_interval_minutes must be a whole number from 1 to 1440');
            patch.push_interval_minutes = n;
          }
        }
        if (typeof patch.git_identity_email === 'string' && !/^[^\s@]+@[^\s@]+$/.test(patch.git_identity_email)) return fail(request, reply, 422, 'git_identity_email must look like an email address');
        if (lockedHit.length > 0) return fail(request, reply, 409, `field-locked: ${lockedHit.join(', ')} ${lockedHit.length > 1 ? 'are' : 'is'} set by the environment or the config file`, ERROR_TYPES.conflict);
        await writeAppSettings(cfg(), patch);
        const after = await reloadSettings();
        applyIdentity(ctx, after);
        if (typeof patch.push_interval_minutes === 'number') ctx.gitSync?.setIntervalMinutes(patch.push_interval_minutes);
      }
    } catch (err) {
      if (err instanceof AppSettingsError) return fail(request, reply, err.code === 'config-read-only' ? 409 : 422, err.code === 'config-read-only' ? `config-read-only: ${err.message}` : err.message, err.code === 'config-read-only' ? ERROR_TYPES.conflict : ERROR_TYPES.validation);
      if (err instanceof PrepareRepoError) return fail(request, reply, 422, err.message);
      throw err;
    }
    ctx.audit?.('server.settings.changed', { fields: [b.repo !== undefined ? 'repo' : null, b.remote_url !== undefined ? 'remote_url' : null, b.blob_store !== undefined ? 'blob_store' : null, b.basics !== undefined ? 'basics' : null].filter(Boolean) });
    return { ok: true };
  });

  app.post('/api/server/finish', async (request, reply) => {
    if (!serverOnly(request, reply)) return reply;
    if (setupDone()) return fail(request, reply, 409, 'the server is already set up', ERROR_TYPES.conflict);
    if (ctx.serverSetup?.phase === 'finishing') return fail(request, reply, 409, 'the setup is already finishing', ERROR_TYPES.conflict);
    const choice = ctx.serverSetup?.repo;
    if (!choice) return fail(request, reply, 409, 'missing step: choose how to set up the data repo first', ERROR_TYPES.conflict);
    // 28.6 review: claim the run before any await, so a double click can't start two.
    const state = (ctx.serverSetup ??= { phase: 'needs-config' });
    const previousPhase = state.phase;
    state.phase = 'finishing';
    const snapshot = await reloadSettings();
    const fields = describeWizardFields(snapshot);
    if (fields.git_identity_name.value === undefined || fields.git_identity_email.value === undefined) {
      state.phase = previousPhase;
      return fail(request, reply, 409, 'missing step: enter the server’s commit name and email', ERROR_TYPES.conflict);
    }
    state.progress = { step: 'repo', message: 'Preparing the data repo' };
    delete state.error;
    void finishSetup(ctx).catch(() => undefined);
    reply.code(202);
    return { phase: 'finishing' };
  });
}

/** A local blob folder must be absolute and outside the data, config and state folders. */
function localDirProblem(dir: string, dataRepoRoot: string): string | null {
  if (!path.isAbsolute(dir)) return 'the folder must be an absolute path (inside the container, e.g. /blobs)';
  const inside = (child: string, parent: string): boolean => {
    const rel = path.relative(parent, child);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  const forbidden = [dataRepoRoot, configDir(process.env), stateDir(dataRepoRoot)];
  for (const f of forbidden) if (inside(path.resolve(dir), path.resolve(f)) || inside(path.resolve(f), path.resolve(dir))) return `the folder must not be or contain the data, config or state folder (${f})`;
  return null;
}

/**
 * The finish sequence (background): repo → blob store → index → sync → ready.
 * A failure stays in setup with a plain message; the repo step is not repeated
 * on retry once it succeeded (28.6 review).
 */
async function finishSetup(ctx: ServerContext): Promise<void> {
  const state = ctx.serverSetup as NonNullable<ServerContext['serverSetup']>;
  const progress = (p: NonNullable<typeof state.progress>): void => {
    state.progress = p;
  };
  try {
    const snapshot = await reloadSettings();
    applyIdentity(ctx, snapshot);
    const identity = ctx.identity ?? { name: 'Ancestry Server', email: 'server@localhost' };
    const choice = state.repo as NonNullable<typeof state.repo>;
    if (!state.repoDone) {
      await prepareDataRepo({
        mode: choice.mode,
        dir: ctx.dataRepoRoot,
        ...(choice.remote_url ? { remoteUrl: choice.remote_url } : {}),
        sshCommand: await sshCommandFor(configDir(process.env)),
        identity,
        onProgress: (p) => progress({ step: 'repo', message: p.message, ...(p.done !== undefined ? { done: p.done } : {}), ...(p.total !== undefined ? { total: p.total } : {}) }),
      });
      state.repoDone = true;
      refreshRepoLayout(ctx.dataRepoRoot);
    }
    progress({ step: 'blobs', message: 'Connecting the blob store' });
    await applyBlobStore(ctx, snapshot);
    progress({ step: 'index', message: 'Building the index' });
    const scheduler = await prepareServerSync(ctx, snapshot);
    // Attachments in the cloned archive that still await text extraction.
    if (ctx.extractionQueue) {
      const { resumePendingExtractions } = await import('../attachments/extraction-resume.js');
      await resumePendingExtractions(ctx, ctx.extractionQueue).catch(() => undefined);
    }
    // Story 35.8 — the clone's PDF text: from the text cache, the rest read again in the background.
    {
      const { restoreAttachmentTextOnOpen, errorCode } = await import('../attachments/text-restore.js');
      await restoreAttachmentTextOnOpen(ctx, ctx.extractionQueue, { where: 'setup' }).catch((err: unknown) => {
        ctx.logger.warn({ err_code: errorCode(err) }, 'attachment_text_restore: failed after setup; run pnpm index:rebuild');
      });
    }
    progress({ step: 'sync', message: 'Starting the sync with GitHub' });
    await scheduler.start();
    try {
      await writeAppSettings(configDir(process.env), { setup_completed_at: new Date().toISOString() });
    } catch (err) {
      // A read-only /config: the commits in /data already mark the server as set up.
      ctx.logger.warn({ err: (err as Error).message }, 'server setup: could not record setup_completed_at (read-only config?); continuing');
    }
    ctx.lifecycle = { status: 'ready' };
    state.phase = 'ready';
    progress({ step: 'done', message: 'Ready' });
    ctx.audit?.('server.setup.finished', { repo_mode: choice.mode });
    ctx.logger.info({ repo_mode: choice.mode }, 'server setup finished');
  } catch (err) {
    const failedStep = state.progress?.step ?? 'unknown';
    state.phase = 'failed';
    const name = (err as Error).name;
    state.error = err instanceof PrepareRepoError || err instanceof AppSettingsError || name === 'BlobConfigError' ? (err as Error).message : `the ${failedStep} step failed; see the server log`;
    delete state.progress;
    ctx.audit?.('server.setup.failed', { step: failedStep });
    // The logger redacts secrets by key; the message names the cause for the owner.
    ctx.logger.warn({ step: failedStep, err: (err as Error).message }, 'server setup failed');
  }
}
