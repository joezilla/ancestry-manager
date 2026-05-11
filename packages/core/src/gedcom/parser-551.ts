/**
 * GEDCOM 5.5.1 importer.
 *
 * Orchestrates the full import: stream-parses the file via `parser-551-lex`,
 * maps records to canonical entities via `parser-551-map`, and writes both
 * the entities and a fidelity-report markdown file in a single
 * `withTransaction()` boundary.
 *
 * This is the only public entry-point for GEDCOM 5.5.1 import. Direct callers
 * of the lexer or mapper are forbidden outside `gedcom/`.
 */

import path from 'node:path';
import { type IndexDatabase } from '../index-db/database.js';
import type { SchemaValidator } from '../schema-validation/validator.js';
import { withTransaction, type TransactionResult } from '../transaction/index.js';
import {
  formatFidelityReport,
  type FidelityRecord,
} from './fidelity-report.js';
import { lexGedcomFile } from './parser-551-lex.js';
import { mapRecordsToEntities, type MappedEntity } from './parser-551-map.js';

export interface ParseOptions {
  /** Absolute path to the data repo root (where `people/`, `reports/`, etc. live). */
  dataRepoRoot: string;
  /** Opened IndexDatabase — passed through to withTransaction. */
  index: IndexDatabase;
  /** Initialized SchemaValidator — passed through to withTransaction. */
  validator: SchemaValidator;
  /** Absolute path to the GEDCOM 5.5.1 file to import. */
  gedcomFilePath: string;
  /** Idempotency ULID. Re-running with the same requestId is a no-op. */
  requestId: string;
  /** Optional git identity override. Defaults to environment git config. */
  identity?: { name: string; email: string };
  /** Deterministic clock for tests. Defaults to () => new Date().toISOString(). */
  now?: () => string;
}

export interface ParseResult {
  ok: boolean;
  /** Number of canonical entities created. */
  entitiesCreated: number;
  /** Path to the fidelity report, relative to `dataRepoRoot`. */
  fidelityReportPath: string;
  /** SHA of the resulting git commit. */
  commitSha?: string | undefined;
  /** Validation/error details if the transaction failed. */
  errors?: Array<{ path: string; message: string }> | undefined;
  /** True if this was an idempotent replay. */
  replayed?: boolean | undefined;
  /**
   * Full FidelityRecord set produced by this parse, surfaced so callers can
   * compute aggregate metrics (e.g., Story 1.10's material-loss roundtrip
   * report). Identical to the records written into the import fidelity report.
   */
  fidelityRecords: FidelityRecord[];
}

export async function parseGedcomFile(opts: ParseOptions): Promise<ParseResult> {
  const now = opts.now ?? (() => new Date().toISOString());
  const timestamp = now();
  // Filesystem-safe slug: replace `:` and `.` in ISO 8601 with `-`.
  const slug = timestamp.replace(/[:.]/g, '-');
  const fidelityReportPath = path.posix.join('reports', `gedcom-import-${slug}.md`);
  const sourceFileName = path.basename(opts.gedcomFilePath);

  // Phase 1: lex + map outside the transaction (no canonical-store writes yet).
  const { records, errors: lexErrors } = await lexGedcomFile(opts.gedcomFilePath);
  const fidelity: FidelityRecord[] = lexErrors.map((e) => ({
    category: 'parse_error',
    detail: `line ${e.lineNumber}: ${e.message} (raw: ${truncate(e.raw, 80)})`,
  }));

  const { entities, fidelity: mapFidelity } = mapRecordsToEntities(records, {
    nowIso: timestamp,
    sourceFileName,
  });
  fidelity.push(...mapFidelity);

  // Phase 2: write everything atomically.
  const reportMd = formatFidelityReport(fidelity, {
    direction: 'import_551',
    sourceFile: sourceFileName,
    entitiesProcessed: entities.length,
    timestamp,
  });

  const withTransactionOpts: Parameters<typeof withTransaction>[0] = {
    dataRepoRoot: opts.dataRepoRoot,
    index: opts.index,
    validator: opts.validator,
    meta: {
      operation: 'import_gedcom_551',
      scope: 'reports',
      summary: `Import ${sourceFileName} (${entities.length} entities, fidelity report attached)`,
      requestId: opts.requestId,
      provenance: { kind: 'human' },
      reasoning: `See ${fidelityReportPath} for record-by-record fidelity log.`,
    },
    now,
  };
  if (opts.identity) withTransactionOpts.identity = opts.identity;
  const txResult: TransactionResult<{ entitiesCreated: number }> = await withTransaction(
    withTransactionOpts,
    (tx) => {
      for (const e of entities) {
        tx.writeEntity(e.type, e.file);
      }
      tx.writeFile(fidelityReportPath, reportMd);
      return { entitiesCreated: entities.length };
    },
  );

  if (!txResult.ok) {
    return {
      ok: false,
      entitiesCreated: 0,
      fidelityReportPath,
      errors: txResult.errors,
      fidelityRecords: fidelity,
    };
  }

  return {
    ok: true,
    entitiesCreated: txResult.data?.entitiesCreated ?? 0,
    fidelityReportPath,
    commitSha: txResult.commitSha,
    replayed: txResult.replayed,
    fidelityRecords: fidelity,
  };
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n) + '…';
}

// Re-export the MappedEntity type for tests / advanced callers that may
// want to inspect the mapping output without committing.
export type { MappedEntity };
