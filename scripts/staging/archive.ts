/**
 * Story 26.9 — `staging:archive`: move every decided proposal out of
 * `staging/` in one commit (26.7 stage D). Their content stays in git
 * history; an index rebuild recovers the decided rows from there.
 *
 *   pnpm staging:archive --repo <data repo> [--dry-run]
 *
 * Progress goes to stderr, the result (counts only) to stdout as JSON.
 * Never prints names, ids or reasoning.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { archiveDecidedStagingFiles } from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { UsageError, fail, parseFlags, say } from '../backup/cli.js';

const USAGE = 'usage: staging:archive --repo <data repo> [--dry-run]';

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values, flags } = parseFlags(argv, { values: ['repo'], booleans: ['dry-run'] });
    if (!values.repo) throw new UsageError('--repo is required');
    const dryRun = flags.has('dry-run');
    const started = Date.now();
    const result = await archiveDecidedStagingFiles({ dataRepoRoot: path.resolve(expandHome(values.repo)), dryRun });
    const verb = dryRun ? 'would archive' : 'archived';
    say(`${verb} ${result.archived} decided proposal(s); ${result.kept_open} open kept; ${result.skipped.length} unreadable kept (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    process.stdout.write(
      `${JSON.stringify(
        {
          dry_run: dryRun,
          archived: result.archived,
          kept_open: result.kept_open,
          unreadable_kept: result.skipped.length,
          ...(result.commit_sha ? { commit_sha: result.commit_sha } : {}),
        },
        null,
        2,
      )}\n`,
    );
  } catch (err) {
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
