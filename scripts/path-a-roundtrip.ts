/**
 * v0.1 Acceptance Gate — Path A: GEDCOM round-trip.
 *
 * Imports a GEDCOM 5.5.1 file through `core/gedcom.parseGedcomFile`, exports
 * the canonical store back to GEDCOM 7 via `core/gedcom.emitGedcom7`, and
 * writes a unified roundtrip fidelity report to
 * `<data-repo>/reports/gedcom-roundtrip-<ISO-date>.md`.
 *
 * Exit codes (Story 1.10 AC1, AC7):
 *   0 — PASS (< 30% material loss)
 *   2 — FAIL (material-loss threshold exceeded; v0.1 rescope trigger)
 *   1 — script error (missing file, no data repo configured, etc.)
 *
 * Console output is the CLI user interface; the project-wide "no console.*"
 * rule applies to library/server code, not to scripts.
 */

import { access } from 'node:fs/promises';
import path from 'node:path';
import {
  IndexDatabase,
  indexDatabasePath,
  SchemaValidator,
  newRequestId,
  parseGedcomFile,
  emitGedcom7,
  formatRoundtripReport,
  rebuildIndex,
  withTransaction,
  type FidelityRecord,
} from '@ancestry-manager/core';
import {
  findPositional,
  parseFlag,
  printNoDataRepoError,
  resolveDataRepoRoot,
  type ScriptExit,
} from './shared.js';

export interface RunPathAOptions {
  gedcomFilePath: string;
  dataRepoRoot: string;
  /** Optional override for the output GEDCOM 7 file. Defaults to exports/<auto>.ged in the data repo. */
  outputRelativePath?: string;
  /** Deterministic clock for tests. */
  now?: () => string;
  /** Optional git identity for the resulting commits. */
  identity?: { name: string; email: string };
  /** Sink for human-readable output. Defaults to console. Tests pass a buffer. */
  log?: (line: string) => void;
  err?: (line: string) => void;
}

export interface RunPathAResult {
  exit: ScriptExit;
  /** Aggregated material-loss result over import + export records. */
  materialLossPercent: number;
  classification: 'pass' | 'fail';
  /** Path to the roundtrip report, relative to the data repo root. */
  roundtripReportPath: string;
  /** Number of entities imported. */
  importEntities: number;
  /** Number of entities emitted (persons + sources). */
  exportEntities: number;
}

export async function runPathA(opts: RunPathAOptions): Promise<RunPathAResult> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const err = opts.err ?? ((line: string) => console.error(line));

  // Validate input file exists. F5 (AC7): print only the basename to avoid
  // leaking the user's full directory structure in error output.
  try {
    await access(opts.gedcomFilePath);
  } catch {
    err(`Error: GEDCOM file not found (basename: ${path.basename(opts.gedcomFilePath)})`);
    return {
      exit: 1,
      materialLossPercent: 0,
      classification: 'fail',
      roundtripReportPath: '',
      importEntities: 0,
      exportEntities: 0,
    };
  }

  // Open the data-repo's index. F8: defer validator.init() into the try block
  // so a throw there doesn't leak the open SQLite handle.
  const index = await IndexDatabase.open(indexDatabasePath(opts.dataRepoRoot));

  try {
    const validator = new SchemaValidator();
    await validator.init();
    // F13 (Task 3.3 step 2): refresh the index from disk before importing
    // so any out-of-band file changes are visible.
    await rebuildIndex(index, opts.dataRepoRoot);
    const now = opts.now ?? (() => new Date().toISOString());
    const timestamp = now();
    const slug = timestamp.replace(/[:.]/g, '-');
    const roundtripReportPath = `reports/gedcom-roundtrip-${slug}.md`;

    // Phase 1: import GEDCOM 5.5.1.
    log('path-a: importing GEDCOM 5.5.1...');
    const importResult = await parseGedcomFile({
      dataRepoRoot: opts.dataRepoRoot,
      index,
      validator,
      gedcomFilePath: opts.gedcomFilePath,
      requestId: newRequestId(),
      ...(opts.identity ? { identity: opts.identity } : {}),
      now,
    });
    if (!importResult.ok) {
      err(
        `path-a: import failed: ${importResult.errors?.map((e) => `${e.path}: ${e.message}`).join('; ')}`,
      );
      return {
        exit: 1,
        materialLossPercent: 0,
        classification: 'fail',
        roundtripReportPath,
        importEntities: 0,
        exportEntities: 0,
      };
    }
    const importRecords: FidelityRecord[] = importResult.fidelityRecords;

    // Phase 2: export GEDCOM 7.
    log('path-a: exporting GEDCOM 7...');
    const exportResult = await emitGedcom7({
      dataRepoRoot: opts.dataRepoRoot,
      index,
      validator,
      requestId: newRequestId(),
      ...(opts.identity ? { identity: opts.identity } : {}),
      now,
      ...(opts.outputRelativePath ? { outputRelativePath: opts.outputRelativePath } : {}),
    });
    if (!exportResult.ok) {
      err(
        `path-a: export failed: ${exportResult.errors?.map((e) => `${e.path}: ${e.message}`).join('; ')}`,
      );
      return {
        exit: 1,
        materialLossPercent: 0,
        classification: 'fail',
        roundtripReportPath,
        importEntities: importResult.entitiesCreated,
        exportEntities: 0,
      };
    }
    const exportRecords: FidelityRecord[] = exportResult.fidelityRecords;

    // Phase 3: compute material loss and write the unified roundtrip report.
    log('path-a: writing roundtrip fidelity report...');
    const sourceFileName = path.basename(opts.gedcomFilePath);
    const { markdown, combinedLoss } = formatRoundtripReport(importRecords, exportRecords, {
      sourceFile: sourceFileName,
      outputFile: exportResult.gedcomFilePath,
      importEntities: importResult.entitiesCreated,
      exportEntities: countExportedEntities(exportResult.gedcom),
      timestamp,
    });

    const writeResult = await withTransaction(
      {
        dataRepoRoot: opts.dataRepoRoot,
        index,
        validator,
        meta: {
          operation: 'acceptance_path_a',
          scope: 'reports',
          summary: `Path A roundtrip — ${combinedLoss.classification.toUpperCase()} (${combinedLoss.percent}%)`,
          requestId: newRequestId(),
          provenance: { kind: 'human' },
          reasoning: `v0.1 acceptance gate Path A. See ${roundtripReportPath} for details.`,
        },
        ...(opts.identity ? { identity: opts.identity } : {}),
        now,
      },
      (tx) => {
        tx.writeFile(roundtripReportPath, markdown);
        return { written: roundtripReportPath };
      },
    );
    if (!writeResult.ok) {
      err(
        `path-a: roundtrip report write failed: ${writeResult.errors?.map((e) => `${e.path}: ${e.message}`).join('; ')}`,
      );
      return {
        exit: 1,
        materialLossPercent: combinedLoss.percent,
        classification: combinedLoss.classification,
        roundtripReportPath,
        importEntities: importResult.entitiesCreated,
        exportEntities: 0,
      };
    }

    // Phase 4: print the one-line summary.
    // F3: print the imported entity count (single number reflecting the
    // source tree's size) — the previous impl summed import + export which
    // double-counted a clean roundtrip.
    const exportEntityCount = countExportedEntities(exportResult.gedcom);
    log(
      `path-a: ${importResult.entitiesCreated} entities; ${combinedLoss.percent}% material loss; ${combinedLoss.classification === 'pass' ? 'PASS' : 'FAIL'}`,
    );

    return {
      exit: combinedLoss.classification === 'pass' ? 0 : 2,
      materialLossPercent: combinedLoss.percent,
      classification: combinedLoss.classification,
      roundtripReportPath,
      importEntities: importResult.entitiesCreated,
      exportEntities: exportEntityCount,
    };
  } finally {
    index.close();
  }
}

/**
 * Count top-level records in the emitted GEDCOM 7 string. F3: strips a
 * trailing `\r` so CRLF line endings (GEDCOM-7-spec-preferred) don't drop the
 * count silently. v0.1 emitter only produces INDI + SOUR; broaden when other
 * top-level record types ship.
 */
function countExportedEntities(gedcom: string): number {
  let count = 0;
  for (const rawLine of gedcom.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line.startsWith('0 @') && (line.endsWith(' INDI') || line.endsWith(' SOUR'))) {
      count += 1;
    }
  }
  return count;
}

/** CLI entry point. */
export async function main(argv: string[]): Promise<ScriptExit> {
  const args = argv.slice(2);
  // F21: use `findPositional` so `--data-repo /tmp foo.ged` correctly picks
  // `foo.ged` rather than `/tmp` (the value of --data-repo).
  const gedcomFile = findPositional(args, ['--data-repo', '--output']);
  if (!gedcomFile) {
    console.error('Usage: pnpm acceptance:path-a <gedcom-file> [--data-repo <path>] [--output <relpath>]');
    return 1;
  }
  const dataRepoRoot = await resolveDataRepoRoot(args);
  if (!dataRepoRoot) {
    return printNoDataRepoError();
  }
  const outputRelativePath = parseFlag(args, '--output') ?? undefined;
  const result = await runPathA({
    gedcomFilePath: gedcomFile,
    dataRepoRoot,
    ...(outputRelativePath ? { outputRelativePath } : {}),
  });
  return result.exit;
}

const isDirectInvocation = import.meta.url === `file://${process.argv[1]}`;
if (isDirectInvocation) {
  main(process.argv).then((exit) => process.exit(exit));
}
