/**
 * Story 26.7 — `migrate:blobs`: the one-time migration to the blob store and
 * the new layout, one stage per run (docs/operating/migration-26-7.md).
 *
 *   pnpm migrate:blobs <A|B|C|D> --repo <data repo> [--dry-run] [--export <dir>]
 *
 * - Uses the blob store configured in the environment or `[blob_store]`, but
 *   talks to the store itself (no local cache or outbox): an upload is in the
 *   store when stage A reports it.
 * - Refuses while the app server runs, and holds the server's lock while a
 *   stage runs so it can't start. Never pushes.
 * - B and D need `--export <dir>`: a `backup:export` of this repo as it is
 *   now, at most 24 hours old. Its restore is rehearsed before the stage.
 * - Progress goes to stderr; the report (counts only) to stdout and, when run
 *   from the app checkout, to `_bmad-output/implementation-artifacts/migration/`.
 *   Ids and paths (mismatches, leftovers) go only to a local file in the data
 *   repo's gitignored `.ancestry-manager-state/migration/`.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  MigrationRefusedError,
  SchemaValidator,
  blobStageA,
  blobStageB,
  blobStageC,
  blobStageD,
  checkFreshExport,
  createBlobStore,
  describeBlobStoreConfig,
  loadBlobStoreConfig,
  type BlobStore,
} from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { APP_ROOT, UsageError, parseFlags } from '../backup/cli.js';
import { assertDataRepo, fail as failBlobs, holdServerLock, say as sayBlobs } from '../blobs/store-cli.js';

const USAGE = 'usage: migrate:blobs <A|B|C|D> --repo <data repo> [--dry-run] [--export <dir>]';
const say = (m: string): void => sayBlobs(`migrate: ${m}`);

type Stage = 'A' | 'B' | 'C' | 'D';

/** Split a stage report into the committed part (counts) and the local part (ids, paths). */
export function splitReport(report: Record<string, unknown>): { counts: Record<string, unknown>; details: unknown } {
  const { details, ...counts } = report;
  return { counts, details };
}

async function writeReports(repo: string, stage: Stage, dryRun: boolean, report: Record<string, unknown>, failed: boolean): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `${stamp}-stage-${stage}${dryRun ? '-dry-run' : ''}${failed ? '-refused' : ''}.json`;
  const { counts, details } = splitReport(report);
  // ANCESTRY_MIGRATION_REPORTS: another folder for the counts report, or
  // `off` (tests); by default the app checkout's implementation artifacts.
  const override = process.env.ANCESTRY_MIGRATION_REPORTS;
  const artifacts = path.join(APP_ROOT, '_bmad-output', 'implementation-artifacts');
  const reportDir = override === 'off' ? null : override ? path.resolve(override) : (await stat(artifacts).catch(() => null))?.isDirectory() ? path.join(artifacts, 'migration') : null;
  if (reportDir) {
    await mkdir(reportDir, { recursive: true });
    await writeFile(path.join(reportDir, name), `${JSON.stringify(counts, null, 2)}\n`);
  }
  if (details !== undefined) {
    const local = path.join(repo, '.ancestry-manager-state', 'migration');
    await mkdir(local, { recursive: true });
    await writeFile(path.join(local, name.replace(/\.json$/, '-details.json')), `${JSON.stringify(details, null, 2)}\n`, { mode: 0o600 });
    say(`details (ids and paths) kept locally in ${path.join('.ancestry-manager-state', 'migration')}`);
  }
}

async function openBareStore(repo: string): Promise<{ store: BlobStore; describe: string }> {
  const toml = await readFile(path.join(APP_ROOT, '.ancestry-manager.toml'), 'utf8').catch(() => undefined);
  const config = loadBlobStoreConfig(process.env, toml);
  if (!config) throw new UsageError('no blob store is configured (set ANCESTRY_BLOB_DRIVER or [blob_store])');
  return { store: await createBlobStore(config, { dataRepoRoot: repo }), describe: describeBlobStoreConfig(config) };
}

export async function main(argv: readonly string[]): Promise<void> {
  try {
    const [stageArg, ...rest] = argv;
    const stage = (stageArg ?? '').toUpperCase();
    if (!['A', 'B', 'C', 'D'].includes(stage)) throw new UsageError('give the stage first: A, B, C or D');
    const { values, flags } = parseFlags(rest, { values: ['repo', 'export'], booleans: ['dry-run'] });
    if (!values.repo) throw new UsageError('--repo <data repo> is required');
    const repo = path.resolve(expandHome(values.repo));
    await assertDataRepo(repo);
    const dryRun = flags.has('dry-run');
    const needsExport = stage === 'B' || stage === 'D';
    if (needsExport && !dryRun && !values.export) throw new UsageError(`stage ${stage} needs --export <dir>: a backup:export of this repo made in the last 24 hours`);

    const release = await holdServerLock(repo);
    let report: Record<string, unknown> | undefined;
    try {
      const { store, describe } = await openBareStore(repo);
      say(describe);
      if (needsExport && values.export) {
        const check = await checkFreshExport(repo, path.resolve(expandHome(values.export)), stage, { onProgress: say });
        say(`export is ${check.age_hours} h old, made of the current HEAD; its restore rehearsal passed`);
      }
      const ctx = { dataRepoRoot: repo, store, dryRun, onProgress: say };
      const t0 = Date.now();
      if (stage === 'A') report = { ...(await blobStageA(ctx)) };
      else if (stage === 'B') {
        say('reminder: from stage B on, only the v1.5 app can read this data repo');
        const validator = new SchemaValidator();
        await validator.init();
        report = { ...(await blobStageB({ ...ctx, validator })) };
      } else if (stage === 'C') report = { ...(await blobStageC(ctx)) };
      else report = { ...(await blobStageD(ctx)) };
      await writeReports(repo, stage as Stage, dryRun, report, false);
      say(`stage ${stage}${dryRun ? ' (dry run)' : ''} done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      process.stdout.write(`${JSON.stringify(splitReport(report).counts, null, 2)}\n`);
    } catch (err) {
      if (err instanceof MigrationRefusedError && err.details && typeof err.details === 'object') {
        await writeReports(repo, stage as Stage, dryRun, err.details as Record<string, unknown>, true).catch(() => undefined);
      }
      throw err;
    } finally {
      await release();
    }
  } catch (err) {
    if (err instanceof MigrationRefusedError) {
      process.stderr.write(`[migrate] refused: ${err.message}\n`);
      process.exitCode = 1;
      return;
    }
    failBlobs(err, USAGE);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
