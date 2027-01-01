/**
 * Story 26.7 — `index:rebuild`: rebuild a data repo's local index (entities
 * and staged writes, decided ones from history) from its files. Used after
 * switching the app to a new clone (the server does not rebuild on its own).
 *
 *   pnpm index:rebuild --repo <data repo>
 *
 * Refuses while the app server runs on that repo. Prints counts only.
 * Story 35.8: PDF text comes back from the text cache in the state folder;
 * PDFs it has no text for are counted (the server reads them at its start).
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { IndexDatabase, indexDatabasePath, rebuild as rebuildStaging, rebuildIndex } from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { UsageError, parseFlags } from '../backup/cli.js';
import { assertDataRepo, fail as failBase, holdServerLock, say as sayBase } from '../blobs/store-cli.js';

const USAGE = 'usage: index:rebuild --repo <data repo>';
const say = (m: string): void => sayBase(`index: ${m}`);

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values } = parseFlags(argv, { values: ['repo'] });
    if (!values.repo) throw new UsageError('--repo <data repo> is required');
    const repo = path.resolve(expandHome(values.repo));
    await assertDataRepo(repo);
    const release = await holdServerLock(repo);
    try {
      const t0 = Date.now();
      const idx = await IndexDatabase.open(indexDatabasePath(repo));
      try {
        const built = await rebuildIndex(idx, repo);
        const staging = await rebuildStaging(idx, repo);
        const result = {
          entities: built.indexed,
          errors: built.errors.length,
          warnings: built.warnings.length,
          staged_writes: staging.count,
          staged_from_history: staging.fromHistory ?? 0,
          staging_skipped: staging.skipped.length,
          // Story 35.8 — PDF text: kept, restored from the text cache, dropped (attachment gone), still missing.
          pdf_text: {
            kept: built.attachment_text.kept,
            restored: built.attachment_text.restored,
            pruned: built.attachment_text.pruned,
            missing: built.attachment_text.missing,
            // Review 35.8: text cache files that could not be written (the state folder is full or read-only).
            cache_failed: built.attachment_text.cache_failed,
          },
          seconds: Number(((Date.now() - t0) / 1000).toFixed(1)),
        };
        say(`${result.entities} entities, ${result.staged_writes} staged writes in ${result.seconds} s`);
        if (result.pdf_text.missing > 0) {
          say(`${result.pdf_text.missing} PDFs still need their text read; the server reads them at its next start`);
        }
        if (result.pdf_text.cache_failed > 0) {
          say(`${result.pdf_text.cache_failed} PDF texts could not be saved to the text cache; check that the state folder is writable`);
        }
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        if (result.errors > 0) process.exitCode = 1;
      } finally {
        idx.close();
      }
    } finally {
      await release();
    }
  } catch (err) {
    failBase(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
