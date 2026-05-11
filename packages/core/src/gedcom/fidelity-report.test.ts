import { describe, expect, it } from 'vitest';
import {
  formatFidelityReport,
  type FidelityRecord,
  type FidelityReportMeta,
} from './fidelity-report.js';

const META: FidelityReportMeta = {
  direction: 'import_551',
  sourceFile: 'family-tree.ged',
  entitiesProcessed: 0,
  timestamp: '2026-05-11T07:00:00.000Z',
};

describe('formatFidelityReport', () => {
  it('emits a valid report with zeros when no records are provided', () => {
    const md = formatFidelityReport([], META);
    expect(md).toContain('# GEDCOM 5.5.1 Import Fidelity Report');
    expect(md).toContain('**Source file:** `family-tree.ged`');
    expect(md).toContain('**Total fidelity records:** 0');
    // Summary table is present with all categories at 0.
    expect(md).toContain('| Records Landed | 0 |');
    expect(md).toContain('| Fields Dropped | 0 |');
    expect(md).toContain('| Parse Errors | 0 |');
    // No category sections rendered (all empty).
    expect(md).not.toContain('## Records Landed');
    // Trailing newline.
    expect(md.endsWith('\n')).toBe(true);
  });

  it('renders one H2 section per non-empty category in stable order', () => {
    const records: FidelityRecord[] = [
      {
        category: 'parse_error',
        detail: 'line 17: malformed',
      },
      {
        category: 'record_landed',
        original_xref: '@I1@',
        canonical_id: 'P-01HX',
        gedcom_path: '0 INDI',
        detail: 'Person landed',
      },
      {
        category: 'field_dropped',
        original_xref: '@I1@',
        canonical_id: 'P-01HX',
        gedcom_path: '0 INDI > 1 _MTTAG',
        detail: 'Ancestry custom extension',
      },
    ];
    const md = formatFidelityReport(records, META);
    // Category order is: record_landed → field_dropped → parse_error.
    const landedIdx = md.indexOf('## Records Landed');
    const droppedIdx = md.indexOf('## Fields Dropped');
    const errorsIdx = md.indexOf('## Parse Errors');
    expect(landedIdx).toBeGreaterThan(-1);
    expect(droppedIdx).toBeGreaterThan(landedIdx);
    expect(errorsIdx).toBeGreaterThan(droppedIdx);
  });

  it('escapes pipe characters in cell content so tables stay valid', () => {
    const records: FidelityRecord[] = [
      {
        category: 'field_dropped',
        gedcom_path: '0 INDI > 1 NOTE',
        detail: 'Note contained a pipe | which would break the table',
      },
    ];
    const md = formatFidelityReport(records, META);
    expect(md).toContain('a pipe \\| which would break');
  });

  it('replaces newlines in detail with single spaces (keeps each row on one line)', () => {
    const records: FidelityRecord[] = [
      {
        category: 'field_landed',
        detail: 'multi\nline\ndetail',
      },
    ];
    const md = formatFidelityReport(records, META);
    expect(md).toContain('multi line detail');
    expect(md).not.toContain('multi\nline');
  });

  it('shows em-dash for missing optional columns', () => {
    const records: FidelityRecord[] = [
      { category: 'encoding_warning', detail: 'ANSEL declared' },
    ];
    const md = formatFidelityReport(records, META);
    // The row should have em-dashes for the three missing optional fields.
    expect(md).toMatch(/\| — \| — \| — \| ANSEL declared \|/);
  });

  it('reports counts per category in the summary table', () => {
    const records: FidelityRecord[] = [
      { category: 'record_landed', detail: 'a' },
      { category: 'record_landed', detail: 'b' },
      { category: 'record_landed', detail: 'c' },
      { category: 'field_dropped', detail: 'd' },
    ];
    const md = formatFidelityReport(records, META);
    expect(md).toContain('| Records Landed | 3 |');
    expect(md).toContain('| Fields Dropped | 1 |');
    expect(md).toContain('| Parse Errors | 0 |');
  });

  it('switches header for export direction', () => {
    const md = formatFidelityReport([], {
      direction: 'export_7',
      outputFile: 'archive.ged',
      entitiesProcessed: 5,
      timestamp: META.timestamp,
    });
    expect(md).toContain('# GEDCOM 7 Export Fidelity Report');
    expect(md).toContain('**Output file:** `archive.ged`');
    expect(md).not.toContain('**Source file:**');
  });

  it('is deterministic for the same input', () => {
    const records: FidelityRecord[] = [
      { category: 'record_landed', original_xref: '@I1@', canonical_id: 'P-01HX', detail: 'one' },
      { category: 'record_landed', original_xref: '@I2@', canonical_id: 'P-01HY', detail: 'two' },
    ];
    const a = formatFidelityReport(records, META);
    const b = formatFidelityReport(records, META);
    expect(a).toBe(b);
  });
});
