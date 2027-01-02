/**
 * Rootline 2.0, Story 32.6 — the server the Playwright checks run against: the
 * real app (built web + server) on an empty scratch data repo in a temp folder.
 * Never the owner's data. `global-setup.ts` fills it with invented records.
 *
 * Story 35.15 — isolated: the server gets a minimal environment (no developer
 * shell variables, no `.env` from run.sh) and its config, state and blob
 * folders inside the same temp folder, so no `.ancestry-manager.toml` in
 * packages/server, real blob store or real state folder is ever read. The
 * whole temp folder is removed on exit.
 *
 * Needs `pnpm build` first (the server serves packages/web/dist).
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(path.join(tmpdir(), 'rootline-e2e-'));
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

/** Only what node, npx and git need to run; nothing else from the developer's shell. */
const KEEP = ['PATH', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TZ', 'SystemRoot', 'COMSPEC', 'PATHEXT'];
const env = Object.fromEntries(KEEP.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
Object.assign(env, {
  // A scratch home: no global git config, npm config or anything else of the developer's.
  HOME: home,
  USERPROFILE: home,
  GIT_CONFIG_NOSYSTEM: '1',
  npm_config_cache: path.join(home, '.npm'),
  npm_config_update_notifier: 'false',
  PORT: process.env.E2E_PORT ?? '3997',
  ANCESTRY_DATA_REPO_ROOT: repo,
  // Settings (toml, server-settings.json, secrets.json) come from here, not from the start folder.
  ANCESTRY_CONFIG_DIR: config,
  ANCESTRY_STATE_DIR: state,
  ANCESTRY_BLOB_DRIVER: 'local',
  ANCESTRY_BLOB_DIR: blobs,
  // The scratch home has no git identity: the app commits as this one.
  ANCESTRY_GIT_NAME: 'e2e',
  ANCESTRY_GIT_EMAIL: 'e2e@example.invalid',
});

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

const child = spawn('npx', ['tsx', 'src/index.ts'], {
  cwd: path.resolve(here, '../../server'),
  env,
  // Request logs stay quiet; errors still show.
  stdio: ['ignore', 'ignore', 'inherit'],
});

const cleanup = () => rmSync(root, { recursive: true, force: true });
const stop = () => {
  child.kill('SIGTERM');
  cleanup();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => {
  cleanup();
  process.exit(code ?? 0);
});
