/**
 * Story 28.2 — `pnpm state:move --to <absolute dir> [--data-repo <path>]`
 * (server-deployment-spec §5). Moves the app's state folder (index, auth
 * database, MCP settings, blob cache and upload queue …) out of the data repo,
 * for example before running the app in a container with a `/state` volume.
 * The server must be stopped. The old folder is renamed, never deleted.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { StateMoveError, moveStateDir } from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { UsageError, fail, parseFlags, say } from '../backup/cli.js';
import { resolveDataRepoRoot } from '../shared.js';

const USAGE = 'usage: pnpm state:move --to <absolute dir> [--repo <path>]';

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['to', 'repo', 'data-repo'] });
    if (!values.to) throw new UsageError('--to is required');
    const repoArg = values.repo ?? values['data-repo'] ?? (await resolveDataRepoRoot([]));
    if (!repoArg) throw new UsageError('the data repo is not configured; pass --repo <path>');
    const repo = path.resolve(expandHome(repoArg));
    const to = expandHome(values.to);
    let result;
    try {
      result = await moveStateDir({ dataRepoRoot: repo, to });
    } catch (err) {
      if (err instanceof StateMoveError || (err as Error).name === 'StatePathError') throw new UsageError((err as Error).message);
      throw err;
    }
    say(`copied ${result.databases} database(s) and ${result.files} other file(s) (${(result.bytes / 1e6).toFixed(1)} MB) to ${result.to}`, 'state');
    if (result.movedAside) say(`the old folder is kept at ${result.movedAside}; delete it once the app runs from the new place`, 'state');
    if (result.warning) say(result.warning, 'state');
    process.stdout.write(`export ANCESTRY_STATE_DIR=${JSON.stringify(result.to)}\n`);
  } catch (err) {
    fail(err, USAGE, 'state');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
