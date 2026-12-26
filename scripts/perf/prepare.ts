/**
 * Story 25.1 — `perf:prepare`: make a throwaway sandbox clone of a data repo
 * for the load test.
 *
 *   pnpm --filter @ancestry-manager/scripts perf:prepare \
 *     --from <data repo> --to <sandbox dir> [--skip-attachments]
 *
 * - Local `git clone` (objects hardlinked, fast, no network).
 * - `--skip-attachments`: sparse checkout without `attachments/`.
 * - Builds the SQLite index (entities + staging) and records how long it took.
 * - Removes the `origin` remote (it would point at the real repo).
 * - Writes the `.ancestry-perf-sandbox` marker (git-excluded) that
 *   `perf:baseline` requires.
 * - Removes the half-made sandbox if any step fails, so a retry can start clean.
 */
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { appendFile, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { IndexDatabase, rebuild as rebuildStaging, rebuildIndex, repoStateDir } from '@ancestry-manager/core';
import {
  SANDBOX_MARKER,
  SafetyError,
  assertSafePrepareTarget,
  expandHome,
  protectedRepoPaths,
  type SandboxMarker,
} from './safety.js';

const execFileAsync = promisify(execFile);
const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, maxBuffer: 1024 * 1024 * 200 });
  return stdout.trim();
}

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

const say = (msg: string): void => {
  process.stderr.write(`perf:prepare: ${msg}\n`);
};

export async function prepareSandbox(opts: { from: string; to: string; skipAttachments: boolean }): Promise<SandboxMarker> {
  const from = path.resolve(expandHome(opts.from));
  const to = path.resolve(expandHome(opts.to));
  await assertSafePrepareTarget(to, await protectedRepoPaths(APP_ROOT, process.env), from);
  await mkdir(path.dirname(to), { recursive: true });
  try {
    return await buildSandbox(from, to, opts.skipAttachments);
  } catch (err) {
    // The target was empty or absent (checked above), so removing it only
    // removes what this run created.
    await rm(to, { recursive: true, force: true });
    throw err;
  }
}

async function buildSandbox(from: string, to: string, skipAttachments: boolean): Promise<SandboxMarker> {
  say(`cloning ${from} → ${to}${skipAttachments ? ' (without attachments/)' : ''}`);
  await execFileAsync('git', ['clone', '--local', '--no-checkout', from, to], { maxBuffer: 1024 * 1024 * 50 });
  // The clone's origin is the real data repo: remove it so nothing in the
  // sandbox can ever push or fetch back into it.
  await git(to, ['remote', 'remove', 'origin']);
  if (skipAttachments) {
    // `--no-cone` needs git ≥ 2.35.
    await git(to, ['sparse-checkout', 'set', '--no-cone', '/*', '!/attachments/']);
  }
  const branch = await git(from, ['rev-parse', '--abbrev-ref', 'HEAD']);
  await git(to, ['checkout', branch]);
  // Keep the marker and app state out of `git status` in the sandbox.
  await mkdir(path.join(to, '.git', 'info'), { recursive: true });
  await appendFile(path.join(to, '.git', 'info', 'exclude'), `\n${SANDBOX_MARKER}\n.ancestry-manager-state/\n`);

  say('building the SQLite index (entities)…');
  // Story 28.2 review: the sandbox's own state folder, never ANCESTRY_STATE_DIR (the live one).
  const index = await IndexDatabase.open(path.join(repoStateDir(to), 'index.db'));
  let t = performance.now();
  const built = await rebuildIndex(index, to);
  const indexMs = performance.now() - t;
  say(`indexed ${built.indexed} entities in ${(indexMs / 1000).toFixed(1)} s (${built.errors.length} errors)`);
  say('building the staging index…');
  t = performance.now();
  await rebuildStaging(index, to);
  const stagingMs = performance.now() - t;
  index.close();

  const marker: SandboxMarker = {
    source: from,
    created_at: new Date().toISOString(),
    skip_attachments: skipAttachments,
    index_rebuild_ms: Math.round(indexMs),
    indexed: built.indexed,
    index_errors: built.errors.length,
    staging_rebuild_ms: Math.round(stagingMs),
  };
  await writeFile(path.join(to, SANDBOX_MARKER), `${JSON.stringify(marker, null, 2)}\n`);
  say(`sandbox ready: ${to}`);
  return marker;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const from = arg(argv, '--from');
  const to = arg(argv, '--to');
  if (!from || !to) {
    process.stderr.write('usage: perf:prepare --from <data repo> --to <sandbox dir> [--skip-attachments]\n');
    process.exit(1);
  }
  try {
    await prepareSandbox({ from, to, skipAttachments: argv.includes('--skip-attachments') });
  } catch (err) {
    process.stderr.write(`perf:prepare: ${(err as Error).message}\n`);
    process.exit(err instanceof SafetyError ? 2 : 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  void main();
}
