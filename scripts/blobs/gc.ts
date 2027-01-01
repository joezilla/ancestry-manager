/**
 * Story 26.4 — `blobs:gc`: list (default) or delete unreferenced blobs older
 * than the grace period (default 7 days). Absorbs 15-4.
 *
 *   pnpm --filter @ancestry-manager/scripts blobs:gc --repo <data repo> [--grace-days N]
 *   pnpm --filter @ancestry-manager/scripts blobs:gc --repo <data repo> --delete --yes
 *
 * Deleting needs both --delete and --yes, and the app server must be stopped:
 * the clean-up holds the server's lock while it runs and commits a report to
 * the data repo. The clone must be level with its upstream (the store may be
 * shared with other clones, whose proposals are invisible here). Every blob is
 * re-checked at deletion time; anything referenced, used or uploaded within
 * the grace period, or too young, is skipped.
 */
import { pathToFileURL } from 'node:url';
import { IndexDatabase, SchemaValidator, deleteUnreferencedBlobs, findUnreferencedBlobs, indexDatabasePath } from '@ancestry-manager/core';
import { UsageError, parseFlags } from '../backup/cli.js';
import { assertLevelWithUpstream, fail, holdServerLock, openStoreForRepo, say } from './store-cli.js';

const USAGE = 'usage: blobs:gc --repo <data repo> [--grace-days N] [--delete --yes]';

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values, flags } = parseFlags(argv, { values: ['repo', 'grace-days'], booleans: ['delete', 'yes'] });
    let graceDays = 7;
    if (values['grace-days'] !== undefined) {
      if (!/^[0-9]+$/.test(values['grace-days'])) throw new UsageError('--grace-days must be a whole number');
      graceDays = Number(values['grace-days']);
    }
    if (flags.has('yes') && !flags.has('delete')) throw new UsageError('--yes only makes sense with --delete');
    if (flags.has('delete') && !flags.has('yes')) throw new UsageError('deleting needs --yes as well (nothing was deleted)');
    const { repo, configured } = await openStoreForRepo(values.repo);
    try {
      say(configured.describe);
      const found = await findUnreferencedBlobs({ dataRepoRoot: repo, blobStore: configured.store }, { graceDays });
      const bytes = found.deletable.reduce((s, b) => s + b.size, 0);
      say(`unreferenced: ${found.deletable.length} past the ${graceDays}-day grace period (${bytes} bytes), ${found.within_grace.length} younger, ${found.age_unknown.length} of unknown age`);
      if (!flags.has('delete')) {
        process.stdout.write(`${JSON.stringify(found, null, 2)}\n`);
        if (found.deletable.length > 0) say('dry run: nothing deleted. Re-run with --delete --yes to delete the blobs listed under "deletable".');
        return;
      }
      if (found.deletable.length === 0) {
        say('nothing to delete');
        return;
      }
      const release = await holdServerLock(repo);
      try {
        const remoteTips = await assertLevelWithUpstream(repo);
        try {
        const index = await IndexDatabase.open(indexDatabasePath(repo));
        try {
        const validator = new SchemaValidator();
        await validator.init();
        const result = await deleteUnreferencedBlobs(
          { dataRepoRoot: repo, blobStore: configured.store, index, validator },
          { sha256s: found.deletable.map((b) => b.sha256), confirmed: true, graceDays, extraTips: remoteTips.tips },
        );
        say(`deleted ${result.deleted.length} blob(s), reclaimed ${result.reclaimed_bytes} bytes; skipped ${result.skipped.length}${result.report_path ? `; report: ${result.report_path}` : ''}`);
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        } finally {
          index.close();
        }
        } finally {
          await remoteTips.release();
        }
      } finally {
        await release();
      }
    } finally {
      await configured.cached?.close();
    }
  } catch (err) {
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
