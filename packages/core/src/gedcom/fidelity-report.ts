/**
 * Fidelity-report types and formatting.
 *
 * Every GEDCOM import (and every GEDCOM 7 export) emits a markdown report
 * listing exactly what landed, what was dropped, and what was transformed.
 * This is the project's contract that no data is silently lost (FR30, project
 * Top 10 Rule 7 "No silent autocorrect").
 *
 * The report is a separate markdown file written to `reports/` in the data
 * repo and committed in the same git commit as the imported entities.
 */

export type FidelityCategory =
  /** A top-level GEDCOM record was mapped to a canonical entity. */
  | 'record_landed'
  /** A top-level GEDCOM record was not mapped (unhandled record type). */
  | 'record_skipped'
  /** A field within a record was mapped to canonical schema. */
  | 'field_landed'
  /** A field was present but not mapped (with reason). */
  | 'field_dropped'
  /** A field was mapped with a semantic change (e.g., NAME → Conclusion fact=name). */
  | 'field_transformed'
  /** OBJE record references an external image URL — stored as `external_image_url`. */
  | 'photo_url'
  /** OBJE record carries an embedded BLOB — decoded into `attachments/`. */
  | 'photo_embedded'
  /** A SOUR record was landed but its content was empty or lossy. */
  | 'source_stripped'
  /** An encoding warning (e.g., ANSEL declared, transliterated to UTF-8). */
  | 'encoding_warning'
  /** A line failed to parse — recorded but the parse continued. */
  | 'parse_error';

export interface FidelityRecord {
  category: FidelityCategory;
  /** Original GEDCOM xref-id, e.g., `@I1234@`. Present where it makes sense. */
  original_xref?: string | undefined;
  /** Canonical-store ID assigned to the landed entity, e.g., `P-01HX...`. */
  canonical_id?: string | undefined;
  /** Hierarchical GEDCOM path, e.g., `0 INDI > 1 BIRT > 2 DATE`. */
  gedcom_path?: string | undefined;
  /** Human-readable explanation. */
  detail: string;
}

export interface FidelityReportMeta {
  /** Direction of the report. */
  direction: 'import_551' | 'export_7';
  /** Source filename (input GEDCOM for import; n/a for export). */
  sourceFile?: string | undefined;
  /** Output filename (for export reports). */
  outputFile?: string | undefined;
  /** Count of canonical entities created (import) or emitted (export). */
  entitiesProcessed: number;
  /** ISO 8601 timestamp string. */
  timestamp: string;
}

/**
 * Stable ordering of categories in the rendered markdown. Keep this
 * deterministic so snapshot tests can lock the format.
 */
const CATEGORY_ORDER: FidelityCategory[] = [
  'record_landed',
  'record_skipped',
  'field_landed',
  'field_transformed',
  'field_dropped',
  'photo_url',
  'photo_embedded',
  'source_stripped',
  'encoding_warning',
  'parse_error',
];

const CATEGORY_TITLES: Record<FidelityCategory, string> = {
  record_landed: 'Records Landed',
  record_skipped: 'Records Skipped',
  field_landed: 'Fields Landed',
  field_transformed: 'Fields Transformed',
  field_dropped: 'Fields Dropped',
  photo_url: 'Photos (External URL)',
  photo_embedded: 'Photos (Embedded → Local)',
  source_stripped: 'Sources With Stripped Content',
  encoding_warning: 'Encoding Warnings',
  parse_error: 'Parse Errors',
};

/**
 * Render a fidelity-record list to a deterministic markdown document.
 *
 * The output structure:
 *   - H1 title + key/value metadata
 *   - Summary table with counts per category
 *   - One H2 per non-empty category, with a table of records
 *
 * Two reports built from identical inputs produce identical bytes (modulo the
 * timestamp passed in `meta`).
 */
export function formatFidelityReport(
  records: FidelityRecord[],
  meta: FidelityReportMeta,
): string {
  const counts = countByCategory(records);
  const direction =
    meta.direction === 'import_551' ? 'GEDCOM 5.5.1 Import' : 'GEDCOM 7 Export';

  const lines: string[] = [];
  lines.push(`# ${direction} Fidelity Report`);
  lines.push('');
  lines.push(`- **Generated:** ${meta.timestamp}`);
  if (meta.sourceFile) lines.push(`- **Source file:** \`${meta.sourceFile}\``);
  if (meta.outputFile) lines.push(`- **Output file:** \`${meta.outputFile}\``);
  lines.push(`- **Entities processed:** ${meta.entitiesProcessed}`);
  lines.push(`- **Total fidelity records:** ${records.length}`);
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push('| Category | Count |');
  lines.push('| --- | ---: |');
  for (const cat of CATEGORY_ORDER) {
    lines.push(`| ${CATEGORY_TITLES[cat]} | ${counts[cat] ?? 0} |`);
  }
  lines.push('');

  for (const cat of CATEGORY_ORDER) {
    const inCat = records.filter((r) => r.category === cat);
    if (inCat.length === 0) continue;
    lines.push(`## ${CATEGORY_TITLES[cat]}`);
    lines.push('');
    lines.push('| Original xref | Canonical ID | GEDCOM path | Detail |');
    lines.push('| --- | --- | --- | --- |');
    for (const r of inCat) {
      lines.push(
        `| ${cellOrDash(r.original_xref)} | ${cellOrDash(r.canonical_id)} | ${cellOrDash(r.gedcom_path)} | ${escapeCell(r.detail)} |`,
      );
    }
    lines.push('');
  }

  // Ensure trailing newline.
  return lines.join('\n') + '\n';
}

function cellOrDash(v: string | undefined): string {
  return v === undefined || v === '' ? '—' : escapeCell(v);
}

function escapeCell(v: string): string {
  // Pipes break markdown tables; backslash-escape. Newlines collapse to spaces.
  return v.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function countByCategory(
  records: FidelityRecord[],
): Partial<Record<FidelityCategory, number>> {
  const out: Partial<Record<FidelityCategory, number>> = {};
  for (const r of records) {
    out[r.category] = (out[r.category] ?? 0) + 1;
  }
  return out;
}
