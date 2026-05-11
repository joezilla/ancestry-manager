import { formatFidelityReport, type FidelityRecord } from './fidelity-report.js';
import { computeMaterialLoss, MATERIAL_LOSS_THRESHOLD, type MaterialLossResult } from './material-loss.js';

/**
 * v0.1 acceptance-gate roundtrip report writer.
 *
 * Composes an Import + Export fidelity-record set into a single markdown
 * document with a unified header carrying the PASS/FAIL verdict against the
 * < 30% material-loss threshold (Story 1.10 AC1, AC3).
 *
 * Output structure:
 *   - H1 title + key/value metadata
 *   - Top-line verdict (RESULT: PASS|FAIL — <percent>%)
 *   - "Summary" table: lossy / preserved / total counts; per-category counts
 *   - "Import (GEDCOM 5.5.1 → canonical)" H2 — full import fidelity-report body
 *   - "Export (canonical → GEDCOM 7)" H2 — full export fidelity-report body
 *   - "Roundtrip Summary" H2 — per-original-xref status across both legs
 *
 * Deterministic: same inputs (modulo the timestamp in `meta`) produce identical bytes.
 */

export interface RoundtripReportMeta {
  sourceFile: string;
  outputFile: string;
  importEntities: number;
  exportEntities: number;
  /** ISO 8601 timestamp string. */
  timestamp: string;
}

export interface RoundtripReportResult {
  markdown: string;
  combinedLoss: MaterialLossResult;
}

export function formatRoundtripReport(
  importRecords: FidelityRecord[],
  exportRecords: FidelityRecord[],
  meta: RoundtripReportMeta,
): RoundtripReportResult {
  const combinedLoss = computeMaterialLoss([...importRecords, ...exportRecords]);
  const verdict = combinedLoss.classification === 'pass' ? 'PASS' : 'FAIL';

  const lines: string[] = [];
  lines.push('# GEDCOM Roundtrip Fidelity Report (v0.1 Acceptance Gate, Path A)');
  lines.push('');
  lines.push(`- **Generated:** ${meta.timestamp}`);
  lines.push(`- **Source file:** \`${meta.sourceFile}\``);
  lines.push(`- **Output file:** \`${meta.outputFile}\``);
  lines.push(`- **Entities imported:** ${meta.importEntities}`);
  lines.push(`- **Entities emitted:** ${meta.exportEntities}`);
  lines.push('');
  lines.push(
    `**RESULT: ${verdict}** — Path A ${verdict === 'PASS' ? 'clears' : 'does NOT clear'} the < ${MATERIAL_LOSS_THRESHOLD}% material loss gate (${combinedLoss.percent}%).`,
  );
  lines.push('');
  if (verdict === 'FAIL') {
    lines.push(
      `> Material loss exceeded the v0.1 acceptance threshold. Per the PRD, this is the rescope trigger: v0.1 must be formally rescoped before v0.5 work begins.`,
    );
    lines.push('');
  }

  lines.push('## Material Loss Summary');
  lines.push('');
  lines.push('| Metric | Value |');
  lines.push('| --- | ---: |');
  lines.push(`| Lossy records (record_skipped + field_dropped + source_stripped) | ${combinedLoss.lossyCount} |`);
  lines.push(`| Preserved records (record_landed + field_landed + field_transformed + photo_url + photo_embedded) | ${combinedLoss.preservedCount} |`);
  lines.push(`| Total (lossy + preserved) | ${combinedLoss.totalCount} |`);
  lines.push(`| Material loss percent | ${combinedLoss.percent}% |`);
  lines.push(`| Classification | ${verdict} |`);
  lines.push(`| Threshold | < ${MATERIAL_LOSS_THRESHOLD}% (PASS) |`);
  // Operational warnings reported separately.
  if (combinedLoss.counts.encoding_warning) {
    lines.push(`| encoding_warning (operational; not counted toward loss) | ${combinedLoss.counts.encoding_warning} |`);
  }
  if (combinedLoss.counts.parse_error) {
    lines.push(`| parse_error (operational; not counted toward loss) | ${combinedLoss.counts.parse_error} |`);
  }
  lines.push('');

  lines.push('## Roundtrip Summary by Original Ancestry Record');
  lines.push('');
  lines.push(renderRoundtripTable(importRecords, exportRecords));
  lines.push('');

  // Import leg — re-use formatFidelityReport, demote its H1 to H2 + adjust nested headings.
  lines.push('## Import (GEDCOM 5.5.1 → canonical)');
  lines.push('');
  lines.push(
    nestFidelityReport(
      formatFidelityReport(importRecords, {
        direction: 'import_551',
        sourceFile: meta.sourceFile,
        entitiesProcessed: meta.importEntities,
        timestamp: meta.timestamp,
      }),
    ),
  );
  lines.push('');

  lines.push('## Export (canonical → GEDCOM 7)');
  lines.push('');
  lines.push(
    nestFidelityReport(
      formatFidelityReport(exportRecords, {
        direction: 'export_7',
        outputFile: meta.outputFile,
        entitiesProcessed: meta.exportEntities,
        timestamp: meta.timestamp,
      }),
    ),
  );
  lines.push('');

  return { markdown: lines.join('\n') + '\n', combinedLoss };
}

/**
 * Demote every `#` heading by one level so the nested fidelity reports sit
 * under the roundtrip report's existing H2 sections without creating a
 * second document root.
 */
function nestFidelityReport(raw: string): string {
  return raw.replace(/^(#+)/gm, '#$1');
}

/**
 * Build the per-original-xref summary table. Each original Ancestry xref-id
 * appears once with its import/export status (landed | skipped | dropped |
 * transformed | n/a). Records without an original_xref are skipped (they
 * represent in-canonical work, not roundtrip-tracked).
 */
function renderRoundtripTable(
  importRecords: FidelityRecord[],
  exportRecords: FidelityRecord[],
): string {
  const importStatus = new Map<string, { status: string; canonicalId?: string }>();
  for (const r of importRecords) {
    if (!r.original_xref) continue;
    const status = statusForCategory(r.category);
    if (status === 'unknown') continue;
    // Last write wins per xref (intra-record refinement is OK for v0.1).
    importStatus.set(r.original_xref, {
      status,
      ...(r.canonical_id ? { canonicalId: r.canonical_id } : {}),
    });
  }

  // For the export leg, we map by canonical_id; build a reverse lookup.
  const canonicalToXref = new Map<string, string>();
  for (const [xref, val] of importStatus.entries()) {
    if (val.canonicalId) canonicalToXref.set(val.canonicalId, xref);
  }
  const exportStatus = new Map<string, string>();
  for (const r of exportRecords) {
    const status = statusForCategory(r.category);
    if (status === 'unknown') continue;
    const xref = r.canonical_id ? canonicalToXref.get(r.canonical_id) : undefined;
    if (xref) exportStatus.set(xref, status);
  }

  const xrefs = Array.from(importStatus.keys()).sort();
  if (xrefs.length === 0) {
    return '_No original Ancestry record IDs found in the fidelity log (e.g., synthetic test input)._';
  }

  const out: string[] = [];
  out.push('| Original xref | Canonical ID | Import | Export |');
  out.push('| --- | --- | --- | --- |');
  for (const xref of xrefs) {
    const imp = importStatus.get(xref)!;
    const exp = exportStatus.get(xref) ?? 'n/a';
    out.push(`| ${xref} | ${imp.canonicalId ?? '—'} | ${imp.status} | ${exp} |`);
  }
  return out.join('\n');
}

function statusForCategory(category: FidelityRecord['category']): string {
  switch (category) {
    case 'record_landed':
    case 'field_landed':
      return 'landed';
    case 'record_skipped':
      return 'skipped';
    case 'field_dropped':
      return 'dropped';
    case 'field_transformed':
      return 'transformed';
    case 'source_stripped':
      return 'stripped';
    case 'photo_url':
      return 'url';
    case 'photo_embedded':
      return 'embedded';
    default:
      return 'unknown';
  }
}
