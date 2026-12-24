/**
 * Story 26.8 — `backup:import`: restore a full export into a fresh folder and verify it.
 *
 *   pnpm backup:import --from <export folder> --to <new folder> [--allow-inside-repo]
 *
 * Refuses a target that overlaps a configured data repo, or (unless
 * --allow-inside-repo) one inside any git work tree. Progress goes to
 * stderr, the verification report to stdout as JSON.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RestoreVerificationError, importArchive } from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { UsageError, assertSafeImportTarget, fail, parseFlags, say } from './cli.js';

const USAGE = 'usage: backup:import --from <export folder> --to <new folder> [--allow-inside-repo]';

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values, flags } = parseFlags(argv, { values: ['from', 'to'], booleans: ['allow-inside-repo'] });
    if (!values.from || !values.to) throw new UsageError('--from and --to are required');
    const target = await assertSafeImportTarget(values.to);
    const report = await importArchive({
      exportDir: path.resolve(expandHome(values.from)),
      targetDir: target,
      allowInsideWorkTree: flags.has('allow-inside-repo'),
      onProgress: say,
    });
    say(`restored and verified ${report.target} in ${(report.timings_ms.total / 1000).toFixed(1)} s`);
    const warnings = report.index.warnings ?? [];
    if (warnings.length > 0) say(`warning: ${warnings.length} entity file(s) are duplicated across folder layouts or in the wrong bucket, e.g. ${warnings.slice(0, 3).map((w) => w.file).join(', ')} (see the report)`);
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
