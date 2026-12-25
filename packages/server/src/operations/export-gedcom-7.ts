import { emitGedcom7, type FidelityCategory } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import {
  ERROR_TYPES,
  problem,
  validationProblem,
  type ProblemDetails,
} from '../problem-details.js';
import { actingIdentity } from '../auth/acting.js';

/**
 * Story 7.7 — `export_gedcom_7` operation executor.
 *
 * Direct-execute write (mirrors batch-lifecycle / approve_staged_write — NOT a
 * staged op). Wraps `core.emitGedcom7()`, which is the single canonical write
 * path for GEDCOM 7 export. The git commit is attributed `kind: 'human'`
 * (hardcoded in emitter-7.ts) — human-initiated even when reached via MCP.
 *
 * Idempotency, atomic commit, and fidelity-report co-commit are all enforced
 * inside emitGedcom7's `withTransaction()` call — this layer just shapes args
 * and the result.
 */

export interface ExportGedcom7Args {
  /** Optional output path INSIDE the data repo (under exports/). Default: exports/ancestry-manager-<iso>.ged */
  output_relative_path?: string | undefined;
}

export interface ExportGedcom7EntityCounts {
  persons: number;
  sources: number;
  artifacts: number;
  places: number;
  events: number;
}

export interface ExportGedcom7Result {
  ok: true;
  gedcom_file_path: string;
  fidelity_report_path: string;
  commit_sha: string;
  entities_emitted: ExportGedcom7EntityCounts;
  /**
   * Counts by FidelityCategory. Drives the SPA result panel without forcing
   * the client to fetch the markdown report. Keys are FidelityCategory string
   * values; missing keys mean zero.
   */
  fidelity_summary: Record<string, number>;
  replayed: boolean;
}

export function parseExportGedcom7Args(
  input: unknown,
  requestId: string,
): ExportGedcom7Args | ProblemDetails {
  if (input === undefined || input === null) {
    return {};
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    return validationProblem(requestId, 'export_gedcom_7: args must be an object');
  }
  const v = input as Record<string, unknown>;
  if (v.output_relative_path === undefined) {
    return {};
  }
  const raw = v.output_relative_path;
  if (typeof raw !== 'string') {
    return validationProblem(
      requestId,
      'export_gedcom_7: output_relative_path must be a string',
    );
  }
  // Path-traversal hardening — same discipline as the upload-attachment route
  // from Story 6.1.
  if (raw.includes('\0')) {
    return validationProblem(
      requestId,
      'export_gedcom_7: output_relative_path must not contain null bytes',
    );
  }
  // Reject leading/trailing whitespace and CR/LF before any other shape check —
  // writeFile would otherwise create files with literal newline filenames on
  // POSIX (fails opaquely on Windows clones).
  if (raw !== raw.trim() || /[\r\n]/.test(raw)) {
    return validationProblem(
      requestId,
      'export_gedcom_7: output_relative_path must not contain leading/trailing whitespace or newlines',
    );
  }
  if (raw.startsWith('/') || /^[A-Za-z]:[\\/]/.test(raw)) {
    return validationProblem(
      requestId,
      'export_gedcom_7: output_relative_path must not be an absolute path',
    );
  }
  if (raw.split(/[\\/]/).includes('..')) {
    return validationProblem(
      requestId,
      'export_gedcom_7: output_relative_path must not contain ".." segments',
    );
  }
  if (!raw.startsWith('exports/')) {
    return validationProblem(
      requestId,
      'export_gedcom_7: output_relative_path must start with "exports/"',
    );
  }
  // Enforce `.ged` suffix with a non-empty stem. Mirrors the MCP inputSchema
  // pattern but tighter — rejects `exports/.ged` (no stem) and any non-`.ged`
  // basename (HTTP path was previously more permissive than MCP).
  const basename = raw.slice(raw.lastIndexOf('/') + 1);
  if (!basename.endsWith('.ged') || basename === '.ged' || basename.length <= '.ged'.length) {
    return validationProblem(
      requestId,
      'export_gedcom_7: output_relative_path basename must be "<stem>.ged"',
    );
  }
  return { output_relative_path: raw };
}

export async function executeExportGedcom7(
  ctx: ServerContext,
  requestId: string,
  args: ExportGedcom7Args,
): Promise<ExportGedcom7Result | ProblemDetails> {
  const start = Date.now();
  const emitOpts: Parameters<typeof emitGedcom7>[0] = {
    dataRepoRoot: ctx.dataRepoRoot,
    index: ctx.index,
    validator: ctx.validator,
    requestId,
  };
  { const actingId = actingIdentity(ctx); if (actingId) emitOpts.identity = actingId; }
  if (ctx.now) emitOpts.now = ctx.now;
  if (args.output_relative_path !== undefined) {
    emitOpts.outputRelativePath = args.output_relative_path;
  }
  const result = await emitGedcom7(emitOpts);

  if (!result.ok) {
    const firstError = result.errors?.[0]?.message ?? 'unknown error';
    ctx.logger.error(
      {
        msg: 'export_gedcom_7_failed',
        request_id: requestId,
        error_count: result.errors?.length ?? 0,
      },
      'export_gedcom_7_failed',
    );
    return problem({
      type: ERROR_TYPES.internal,
      title: 'GEDCOM 7 export failed',
      status: 500,
      detail: `export_gedcom_7: ${firstError}`,
      requestId,
    });
  }

  const fidelity_summary: Record<string, number> = {};
  for (const r of result.fidelityRecords) {
    const key: FidelityCategory = r.category;
    fidelity_summary[key] = (fidelity_summary[key] ?? 0) + 1;
  }

  const entities_emitted: ExportGedcom7EntityCounts = result.entityCounts;
  // Empty commit_sha on a success-path EmitResult is an invariant violation —
  // emitGedcom7's withTransaction always returns a 40-char SHA. Surface as 500
  // rather than silently passing `''` through to the client.
  if (!result.commitSha) {
    ctx.logger.error(
      {
        msg: 'export_gedcom_7_failed',
        request_id: requestId,
        error_count: 1,
      },
      'export_gedcom_7_failed',
    );
    return problem({
      type: ERROR_TYPES.internal,
      title: 'GEDCOM 7 export failed',
      status: 500,
      detail: 'export_gedcom_7: emitter returned success without a commit_sha',
      requestId,
    });
  }
  const commit_sha = result.commitSha;
  const replayed = result.replayed === true;
  const duration_ms = Date.now() - start;
  const entities_processed =
    entities_emitted.persons +
    entities_emitted.sources +
    entities_emitted.artifacts +
    entities_emitted.places +
    entities_emitted.events;

  ctx.logger.info(
    {
      msg: 'export_gedcom_7',
      request_id: requestId,
      entities_processed,
      commit_sha,
      duration_ms,
      replayed,
    },
    'export_gedcom_7',
  );

  return {
    ok: true,
    gedcom_file_path: result.gedcomFilePath,
    fidelity_report_path: result.fidelityReportPath,
    commit_sha,
    entities_emitted,
    fidelity_summary,
    replayed,
  };
}
