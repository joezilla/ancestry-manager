/**
 * Story 26.8 — `backup:import`: restore a full export into a fresh folder and verify it.
 *
 *   pnpm --filter @ancestry-manager/scripts backup:import --from <export folder> --to <new folder>
 *
 * Refuses a target that overlaps a configured data repo. Progress goes to
 * stderr, the verification report to stdout as JSON.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RestoreVerificationError, importArchive } from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { UsageError, assertSafeImportTarget, fail, parseFlags, say } from './cli.js';

const USAGE = 'usage: backup:import --from <export folder> --to <new folder>';

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['from', 'to'] });
    if (!values.from || !values.to) throw new UsageError('--from and --to are required');
    const target = await assertSafeImportTarget(values.to);
    const report = await importArchive({ exportDir: path.resolve(expandHome(values.from)), targetDir: target, onProgress: say });
    say(`restored and verified ${report.target} in ${(report.timings_ms.total / 1000).toFixed(1)} s`);
    if (report.remotes_to_readd.length > 0) {
      say(`no remote is configured; re-add: ${report.remotes_to_readd.map((r) => `git remote add ${r} <url>`).join(', ')}`);
    }
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } catch (err) {
    if (err instanceof RestoreVerificationError) process.stdout.write(`${JSON.stringify(err.report, null, 2)}\n`);
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
