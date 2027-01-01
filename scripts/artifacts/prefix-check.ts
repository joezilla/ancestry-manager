/**
 * Story 35.5 — `artifacts:prefix-check`: how many artifact files a data repo
 * holds per id prefix. New artifacts get `AR-`; artifacts created before
 * Story 35.5 may carry the legacy `A-`, which stays valid forever and is never
 * renamed (ids are stable, NFR13). Read-only: changes nothing, so it runs
 * while the server is up.
 *
 *   pnpm artifacts:prefix-check --repo <data repo>
 *
 * The result (counts only) goes to stdout as JSON. Never prints names, ids or
 * file contents.
 */
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ENTITY_DIRECTORIES, countArtifactIdPrefixes } from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { UsageError, fail, parseFlags, say } from '../backup/cli.js';

const USAGE = 'usage: artifacts:prefix-check --repo <data repo>';

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['repo'], booleans: [] });
    if (!values.repo) throw new UsageError('--repo is required');
    const repo = path.resolve(expandHome(values.repo));
    const st = await stat(repo).catch(() => null);
    if (!st?.isDirectory()) throw new UsageError('--repo must be an existing directory');
    // Story 35.5 review: a mistyped path (or the home folder) would count 0 and
    // look like a clean archive; a data repo has record folders.
    const folders = await Promise.all(
      Object.values(ENTITY_DIRECTORIES).map((d) => stat(path.join(repo, d)).then((s) => s.isDirectory(), () => false)),
    );
    if (!folders.some(Boolean)) throw new UsageError('--repo does not look like a data repo (no record folders such as people/ or artifacts/)');
    const counts = await countArtifactIdPrefixes(repo);
    say(
      `${counts.ar} artifact(s) with AR- ids, ${counts.legacy_a} with the older A- ids (valid; never renamed)` +
        (counts.other ? `, ${counts.other} with other names` : ''),
      'artifacts',
    );
    process.stdout.write(`${JSON.stringify(counts, null, 2)}\n`);
  } catch (err) {
    fail(err, USAGE, 'artifacts');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
