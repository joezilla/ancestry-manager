/**
 * `backup:export`: write a self-verifying export of a data repo.
 *
 *   pnpm backup:export --repo <data repo> --out <new folder> [--with-blobs] [--allow-dirty] [--allow-missing-queue]
 *
 * Without `--with-blobs`, a data-only export (git only).
 * With it, every file in the configured blob store is downloaded and checked
 * against its sha256 too, and the export refuses if a file an attachment
 * record needs is missing: a full backup that restores into a new system.
 * With file storage (S3) it also reads the files still waiting in the server's
 * upload queue, and refuses when that folder can't be read (run it with the
 * server's OTLET_STATE_DIR); `--allow-missing-queue` accepts a setup whose
 * server never ran (no queue folder at all).
 *
 * Progress goes to stderr, the result (manifest and timings) to stdout as JSON.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exportArchive } from '@otlet/core';
import { expandHome } from '../perf/safety.js';
import { UsageError, fail, openConfiguredExportSource, parseFlags, say } from './cli.js';

const USAGE = 'usage: backup:export --repo <data repo> --out <new folder> [--with-blobs] [--allow-dirty] [--allow-missing-queue]';

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const { values, flags } = parseFlags(argv, { values: ['repo', 'out'], booleans: ['allow-dirty', 'with-blobs', 'allow-missing-queue'] });
    if (!values.repo || !values.out) throw new UsageError('--repo and --out are required');
    const repoRoot = path.resolve(expandHome(values.repo));
    let blobSource;
    if (flags.has('with-blobs')) {
      const configured = await openConfiguredExportSource(repoRoot, { allowMissingQueue: flags.has('allow-missing-queue') });
      if (!configured) throw new UsageError('--with-blobs needs a blob store: set OTLET_BLOB_DRIVER (and its settings) or [blob_store]');
      say(`full export: downloading every file from ${configured.describe}`);
      blobSource = configured.source;
    }
    const result = await exportArchive({
      repoRoot,
      outDir: path.resolve(expandHome(values.out)),
      allowDirty: flags.has('allow-dirty'),
      ...(blobSource ? { blobSource } : {}),
      onProgress: say,
    });
    say(`export written to ${result.outDir} in ${(result.timings_ms.total / 1000).toFixed(1)} s`);
    const referenced = result.manifest.blobs_referenced ?? 0;
    if (result.manifest.blobs_mode === 'full') {
      say(`full export: ${result.manifest.blobs.length} files from the blob store (all ${referenced} the records need)`);
    } else if (referenced > 0) {
      say(`data-only export: the ${referenced} files the records need are NOT included; add --with-blobs for a full backup`);
    }
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (err) {
    fail(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
