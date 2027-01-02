// Story 28.4 — container entrypoint (server-deployment-spec §9).
// Checks the three volumes before the server starts, so a wrong owner or a
// missing mount fails with a clear message instead of a stack trace, then
// starts the server in this same process (tini forwards signals to it).
import { accessSync, constants, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
const gid = typeof process.getgid === 'function' ? process.getgid() : -1;

function fail(message) {
  process.stderr.write(`\n[entrypoint] ${message}\n\n`);
  process.exit(78); // EX_CONFIG
}

// Environment names before the rename to Otlet (ANCESTRY_*) still work for one
// release: copy each to its OTLET_* name when that is unset. The server repeats
// the copy and warns once per old name (names only).
for (const key of Object.keys(process.env)) {
  if (!key.startsWith('ANCESTRY_') || key === 'ANCESTRY_') continue;
  const next = `OTLET_${key.slice('ANCESTRY_'.length)}`;
  if (process.env[next] === undefined) process.env[next] = process.env[key];
}

if (uid === 0) {
  process.stderr.write('[entrypoint] warning: running as root; set `user: "99:100"` in the compose file (Unraid nobody:users)\n');
}

for (const dir of [process.env.OTLET_CONFIG_DIR || '/config', process.env.OTLET_STATE_DIR || '/state', process.env.OTLET_DATA_REPO_ROOT || '/data']) {
  let st;
  try {
    st = statSync(dir);
  } catch {
    fail(`${dir} is missing: mount a host folder there (see docker/docker-compose.yml)`);
  }
  if (!st.isDirectory()) fail(`${dir} is not a folder`);
  try {
    accessSync(dir, constants.R_OK | constants.W_OK | constants.X_OK);
  } catch {
    fail(`${dir} is not writable by uid ${uid} (gid ${gid}). On the host: chown -R ${uid}:${gid} <the folder mounted at ${dir}>`);
  }
}

for (const dir of [process.env.HOME, process.env.TMPDIR]) {
  if (!dir) continue;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    accessSync(dir, constants.R_OK | constants.W_OK | constants.X_OK);
  } catch {
    fail(`${dir} is not writable by uid ${uid} (gid ${gid}); it may belong to an earlier PUID. On the host: chown -R ${uid}:${gid} <the folder mounted at /state>`);
  }
}

// OpenSSH (git over ssh, Story 28.5) refuses to run for a uid with no user entry
// ("No user exists for uid 99"). The uid comes from compose, so give it one with
// nss_wrapper: a passwd/group copy in TMPDIR, preloaded for every child process.
try {
  os.userInfo();
} catch {
  const dir = process.env.TMPDIR || '/state/tmp';
  const passwd = path.join(dir, 'passwd');
  const group = path.join(dir, 'group');
  const etcGroup = readFileSync('/etc/group', 'utf8');
  writeFileSync(passwd, `${readFileSync('/etc/passwd', 'utf8')}otlet:x:${uid}:${gid}:otlet:${process.env.HOME || '/state/home'}:/bin/sh\n`);
  const hasGroup = etcGroup.split('\n').some((l) => l.split(':')[2] === String(gid));
  writeFileSync(group, hasGroup ? etcGroup : `${etcGroup}otlet:x:${gid}:\n`);
  process.env.NSS_WRAPPER_PASSWD = passwd;
  process.env.NSS_WRAPPER_GROUP = group;
  process.env.LD_PRELOAD = 'libnss_wrapper.so';
}

// `cli <script.ts> [args…]`: run a maintenance CLI from /app/scripts with the same setup (Story 28.4 review).
if (process.argv[2] === 'cli') {
  const { spawnSync } = await import('node:child_process');
  const script = process.argv[3];
  if (!script) fail('usage: entrypoint.mjs cli <script.ts relative to /app/scripts> [args…]');
  const r = spawnSync('/app/scripts/node_modules/.bin/tsx', [script, ...process.argv.slice(4)], { cwd: '/app/scripts', stdio: 'inherit', env: process.env });
  process.exit(r.status ?? 1);
}

process.stderr.write(`[entrypoint] Otlet ${process.env.OTLET_APP_VERSION || ''} starting as uid ${uid}\n`);
// The server boots only when it is the entry script, so set argv[1] to it before importing.
const entry = '/app/packages/server/dist/index.js';
process.argv[1] = entry;
await import(entry);
