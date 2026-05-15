import { apiPost, type ApiResult } from './client';

/**
 * Story 7.7 — typed wrapper for `POST /api/export_gedcom_7`.
 *
 * Mirrors the server's snake_case shape verbatim — the SPA boundary is
 * `snake_case` per Top-10 Rule 4. Goes through `apiPost`; this module never
 * calls the raw network API directly.
 */

export interface ExportGedcom7Args {
  /**
   * Optional. Path inside the data repo (must start with `exports/`).
   * Defaults server-side to `exports/ancestry-manager-<iso>.ged`.
   *
   * v0.5: HTTP/MCP-only. The SPA mutation always sends an empty body — there
   * is no path-picker UI. If/when a "choose export location" UI lands, the
   * hook's mutation function gains a typed parameter.
   */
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
  /** Counts by FidelityCategory. Missing keys mean zero. */
  fidelity_summary: Record<string, number>;
  replayed: boolean;
}

/**
 * Story 7.7 — fire one GEDCOM 7 export. The body is always `{}` in v0.5
 * (see {@link ExportGedcom7Args}).
 */
export function exportGedcom7(): Promise<ApiResult<ExportGedcom7Result>> {
  return apiPost<Record<string, never>, ExportGedcom7Result>(
    '/api/export_gedcom_7',
    {},
  );
}
