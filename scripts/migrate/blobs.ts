/**
 * Story 26.7 — `migrate:blobs`: the one-time migration to the blob store and
 * the new layout, one stage per run (docs/operating/migration-26-7.md).
 *
 *   pnpm migrate:blobs <A|B|C|D> --repo <data repo> [--dry-run] [--export <dir>]
 *   pnpm migrate:blobs undo-interrupted --repo <data repo>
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
  undoInterruptedStage,
  createBlobStore,
  describeBlobStoreConfig,
  loadBlobStoreConfig,
  type BlobStore,
} from '@ancestry-manager/core';
import { expandHome } from '../perf/safety.js';
import { APP_ROOT, UsageError, parseFlags } from '../backup/cli.js';
import { assertDataRepo, fail as failBlobs, holdServerLock, say as sayBlobs } from '../blobs/store-cli.js';

const USAGE = 'usage: migrate:blobs <A|B|C|D> --repo <data repo> [--dry-run] [--export <dir>] | migrate:blobs undo-interrupted --repo <data repo>';
const say = (m: string): void => sayBlobs(`migrate: ${m}`);

type Stage = 'A' | 'B' | 'C' | 'D';

/**
 * Split what a stage returned or refused with into the committed part
 * (counts) and the local part (ids, paths). A stage report carries its ids in
 * `details`; anything else (raw refusal details) is local only.
 */
export function splitReport(report: unknown, stage: string, refusal?: string): { counts: Record<string, unknown>; details: unknown } {
  if (report && typeof report === 'object' && (report as { stage?: unknown }).stage === stage) {
    const { details, ...counts } = report as Record<string, unknown>;
    return { counts: refusal ? { ...counts, refused: refusal } : counts, details };
  }
  return { counts: { stage, ...(refusal ? { refused: refusal } : {}) }, details: report };
}

async function writeReports(repo: string, stage: Stage, dryRun: boolean, split: { counts: Record<string, unknown>; details: unknown }, failed: boolean): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `${stamp}-stage-${stage}${dryRun ? '-dry-run' : ''}${failed ? '-refused' : ''}.json`;
  const { counts, details } = split;
  // ANCESTRY_MIGRATION_REPORTS: another folder for the counts report, or
  // `off` (tests); by default the app checkout's implementation artifacts.
  const override = process.env.ANCESTRY_MIGRATION_REPORTS;
  const artifacts = path.join(APP_ROOT, '_bmad-output', 'implementation-artifacts');
  const reportDir = override === 'off' ? null : override ? path.resolve(override) : (await stat(artifacts).catch(() => null))?.isDirectory() ? path.join(artifacts, 'migration') : null;
  if (reportDir) {
    await mkdir(reportDir, { recursive: true });
    await writeFile(path.join(reportDir, name), `${JSON.stringify(counts, null, 2)}\n`);
  }
  if (details !== undefined && details !== null) {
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
    if (stageArg === 'undo-interrupted') {
      const { values } = parseFlags(rest, { values: ['repo'] });
      if (!values.repo) throw new UsageError('--repo <data repo> is required');
      const repo = path.resolve(expandHome(values.repo));
      await assertDataRepo(repo);
      const release = await holdServerLock(repo);
      try {
        const r = await undoInterruptedStage(repo);
        if (r.outcome === 'nothing_to_undo') say('no interrupted stage: nothing to undo');
        else if (r.outcome === 'restored') say(`stage ${r.stage} was interrupted before its commit: the repo is back as it was before it (re-run the stage)`);
        else say(`stage ${r.stage}'s commit had landed: nothing was touched; re-run stage ${r.stage} to re-check it`);
        process.stdout.write(`${JSON.stringify(r)}\n`);
      } finally {
        await release();
      }
      return;
    }
    const stage = (stageArg ?? '').toUpperCase();
    if (!['A', 'B', 'C', 'D'].includes(stage)) throw new UsageError('give the stage first (A, B, C or D) or undo-interrupted');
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
      let expectedHead: string | undefined;
      if (needsExport && values.export && !dryRun) {
        const check = await checkFreshExport(repo, path.resolve(expandHome(values.export)), stage, { onProgress: say });
        expectedHead = check.head;
        say(`export is ${check.age_hours} h old, made of the current HEAD; its restore rehearsal passed`);
      }
      const ctx = { dataRepoRoot: repo, store, dryRun, onProgress: say, expectedHead };
      const t0 = Date.now();
      if (stage === 'A') report = { ...(await blobStageA(ctx)) };
      else if (stage === 'B') {
        say('reminder: from stage B on, only the v1.5 app can read this data repo');
        const validator = new SchemaValidator();
        await validator.init();
        report = { ...(await blobStageB({ ...ctx, validator })) };
      } else if (stage === 'C') report = { ...(await blobStageC(ctx)) };
      else report = { ...(await blobStageD(ctx)) };
      const split = splitReport(report, stage);
      say(`stage ${stage}${dryRun ? ' (dry run)' : ''} done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      process.stdout.write(`${JSON.stringify(split.counts, null, 2)}\n`);
      // The stage is done: a report that can't be written is only a warning.
      await writeReports(repo, stage as Stage, dryRun, split, false).catch((err: Error) => say(`warning: the report could not be written (${err.message.split('\n')[0]})`));
    } catch (err) {
      if (err instanceof MigrationRefusedError) {
        await writeReports(repo, stage as Stage, dryRun, splitReport(err.details, stage, err.message), true).catch(() => undefined);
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
