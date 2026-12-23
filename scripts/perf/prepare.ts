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
 * - Writes the `.ancestry-perf-sandbox` marker (git-excluded) that
 *   `perf:baseline` requires.
 */
import { execFile } from 'node:child_process';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { IndexDatabase, indexDatabasePath, rebuild as rebuildStaging, rebuildIndex } from '@ancestry-manager/core';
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
  await assertSafePrepareTarget(to, await protectedRepoPaths(APP_ROOT, process.env));
  await mkdir(path.dirname(to), { recursive: true });

  say(`cloning ${from} → ${to}${opts.skipAttachments ? ' (without attachments/)' : ''}`);
  await execFileAsync('git', ['clone', '--local', '--no-checkout', from, to], { maxBuffer: 1024 * 1024 * 50 });
  if (opts.skipAttachments) {
    await git(to, ['sparse-checkout', 'set', '--no-cone', '/*', '!/attachments/']);
  }
  const branch = await git(from, ['rev-parse', '--abbrev-ref', 'HEAD']);
  await git(to, ['checkout', branch]);
  // Keep the marker and app state out of `git status` in the sandbox.
  await appendFile(path.join(to, '.git', 'info', 'exclude'), `\n${SANDBOX_MARKER}\n.ancestry-manager-state/\n`);

  say('building the SQLite index (entities)…');
  const index = await IndexDatabase.open(indexDatabasePath(to));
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
    skip_attachments: opts.skipAttachments,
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

if (import.meta.url === `file://${process.argv[1]}`) {
  void main();
}
