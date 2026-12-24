/**
 * Story 26.8 — `backup:export`: write a full, self-verifying export of a data repo.
 *
 *   pnpm --filter @ancestry-manager/scripts backup:export --repo <data repo> --out <new folder> [--allow-dirty]
 *
 * Progress goes to stderr, the result (manifest and timings) to stdout as JSON.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exportArchive } from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { UsageError, fail, parseFlags, say } from './cli.js';

const USAGE = 'usage: backup:export --repo <data repo> --out <new folder> [--allow-dirty]';

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values, flags } = parseFlags(argv, { values: ['repo', 'out'], booleans: ['allow-dirty'] });
    if (!values.repo || !values.out) throw new UsageError('--repo and --out are required');
    const result = await exportArchive({
      repoRoot: path.resolve(expandHome(values.repo)),
      outDir: path.resolve(expandHome(values.out)),
      allowDirty: flags.has('allow-dirty'),
      onProgress: say,
    });
    say(`export written to ${result.outDir} in ${(result.timings_ms.total / 1000).toFixed(1)} s`);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (err) {
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
