/**
 * Otlet 2.0, Story 32.6 — the server the Playwright checks run against: the
 * real app (built web + server) on an empty scratch data repo in a temp folder.
 * Never the owner's data. `global-setup.ts` fills it with invented records.
 *
 * Story 35.15 — isolated: the server gets a minimal environment (no developer
 * shell variables, no `.env` from run.sh) and its config, state and blob
 * folders inside the same temp folder, so no `.otlet.toml` in
 * packages/server, real blob store or real state folder is ever read. The
 * whole temp folder is removed on exit.
 *
 * Needs `pnpm build` first (the server serves packages/web/dist).
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { setTimeout } from 'node:timers';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(path.join(tmpdir(), 'otlet-e2e-'));
const dir = (name) => {
  const p = path.join(root, name);
  mkdirSync(p, { recursive: true });
  return p;
};
const repo = dir('data');
const config = dir('config');
const state = dir('state');
const blobs = dir('blobs');
const home = dir('home');
/**
 * Where the scratch data repo is, for a check that must make git history the app
 * has no route for (a branch that deleted a person or a source): one file per
 * server port (`.repo-path-<port>`), so two runs side by side never share one.
 * Removed on exit; a file left by a killed run (its folder gone) is removed here.
 */
const PORT = process.env.E2E_PORT ?? '3997';
for (const f of readdirSync(here)) {
  if (!f.startsWith('.repo-path')) continue;
  const p = path.join(here, f);
  let target = '';
  try {
    target = readFileSync(p, 'utf8').trim();
  } catch {
    // Unreadable: treat as stale.
  }
  if (!target || !existsSync(target)) rmSync(p, { force: true });
}
const REPO_PATH_FILE = path.join(here, `.repo-path-${PORT}`);
writeFileSync(REPO_PATH_FILE, repo);

/**
 * Only what node, npx and git need to run; nothing else from the developer's shell.
 * Review: also NODE_OPTIONS (a CI memory limit) and NODE_EXTRA_CA_CERTS (a corporate CA), which
 * change how node runs but never what the app reads; CI and NODE_ENV stay out on purpose (the
 * server must behave the same locally and on CI).
 */
const KEEP = ['PATH', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TZ', 'NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'SystemRoot', 'COMSPEC', 'PATHEXT'];
const env = Object.fromEntries(KEEP.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
Object.assign(env, {
  // A scratch home: no global git config, npm config or anything else of the developer's.
  HOME: home,
  USERPROFILE: home,
  GIT_CONFIG_NOSYSTEM: '1',
  npm_config_cache: path.join(home, '.npm'),
  npm_config_update_notifier: 'false',
  PORT,
  OTLET_DATA_REPO_ROOT: repo,
  // Settings (toml, server-settings.json, secrets.json) come from here, not from the start folder.
  OTLET_CONFIG_DIR: config,
  OTLET_STATE_DIR: state,
  OTLET_BLOB_DRIVER: 'local',
  OTLET_BLOB_DIR: blobs,
  // The scratch home has no git identity: the app commits as this one.
  OTLET_GIT_NAME: 'e2e',
  OTLET_GIT_EMAIL: 'e2e@example.invalid',
});

const cleanup = () => {
  rmSync(REPO_PATH_FILE, { force: true });
  try {
    rmSync(root, { recursive: true, force: true });
  } catch (err) {
    console.error(`e2e: could not remove ${root}: ${err instanceof Error ? err.message : String(err)}`);
  }
};

// Review: a failing seed step (git, a write) must not leave the temp folder behind.
try {
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore', env });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'e2e');
  git('config', 'user.email', 'e2e@example.invalid');
  git('commit', '-q', '--allow-empty', '-m', 'init');
  // Story 35.15 — one invented place (no HTTP route creates places), so the place page is visited too.
  const E2E_PLACE_ID = 'PL-01JE2E00000000000000000PAA';
  mkdirSync(path.join(repo, 'places'), { recursive: true });
  writeFileSync(
    path.join(repo, 'places', `${E2E_PLACE_ID}.md`),
    `---\nid: ${E2E_PLACE_ID}\ntype: place\nschema_version: 1\ncreated: "2026-01-01T00:00:00Z"\nupdated: "2026-01-01T00:00:00Z"\nvisibility: private\ncreated_by:\n  kind: human\nupdated_by:\n  kind: human\ndisplay_name: Köln-Ehrenfeld, Rheinprovinz, with a long name that wraps on phones\n---\n\nAn invented place for the e2e checks.\n`,
  );
  git('add', '-A');
  git('commit', '-q', '-m', 'e2e: seed place');
} catch (err) {
  cleanup();
  throw err;
}

const child = spawn('npx', ['tsx', 'src/index.ts'], {
  cwd: path.resolve(here, '../../server'),
  env,
  // Request logs stay quiet; errors still show.
  stdio: ['ignore', 'ignore', 'inherit'],
});

/**
 * Review: stop the server first, then remove the folder (removing it under a running server can
 * fail with ENOTEMPTY). Playwright sends SIGTERM to the whole process group (`gracefulShutdown`
 * in playwright.config.ts), so the server gets it too; `child.kill` covers a lone signal to this
 * script. A server that does not exit within 5 s is killed.
 */
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  child.kill('SIGTERM');
  setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => {
  cleanup();
  process.exit(stopping ? 0 : (code ?? 0));
});
