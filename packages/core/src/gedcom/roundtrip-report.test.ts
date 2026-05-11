import { describe, expect, it } from 'vitest';
import { formatRoundtripReport } from './roundtrip-report.js';
import type { FidelityRecord } from './fidelity-report.js';

const META = {
  sourceFile: 'my-ancestry-export.ged',
  outputFile: 'exports/canonical-2026-05-11.ged',
  importEntities: 10,
  exportEntities: 9,
  timestamp: '2026-05-11T12:00:00.000Z',
};

describe('formatRoundtripReport', () => {
  it('renders deterministic output: same inputs → same bytes', () => {
    const importRecords: FidelityRecord[] = [
      { category: 'record_landed', original_xref: '@I1@', canonical_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X', detail: 'INDI landed' },
      { category: 'field_landed', original_xref: '@I1@', detail: 'NAME landed' },
    ];
    const exportRecords: FidelityRecord[] = [
      { category: 'record_landed', canonical_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X', detail: 'Person → INDI' },
    ];
    const a = formatRoundtripReport(importRecords, exportRecords, META).markdown;
    const b = formatRoundtripReport(importRecords, exportRecords, META).markdown;
    expect(a).toBe(b);
  });

  it('includes the verdict line with PASS for a low-loss roundtrip', () => {
    const importRecords: FidelityRecord[] = [
      { category: 'record_landed', original_xref: '@I1@', canonical_id: 'P-A', detail: 'landed' },
      { category: 'field_landed', detail: 'landed' },
      { category: 'field_landed', detail: 'landed' },
    ];
    const exportRecords: FidelityRecord[] = [];
    const out = formatRoundtripReport(importRecords, exportRecords, META);
    expect(out.combinedLoss.classification).toBe('pass');
    expect(out.markdown).toContain('**RESULT: PASS**');
    expect(out.markdown).toContain('(0%)');
  });

  it('includes the verdict line with FAIL and a rescope note for a high-loss roundtrip', () => {
    const importRecords: FidelityRecord[] = [
      { category: 'record_landed', detail: 'landed' },
      { category: 'field_dropped', detail: 'dropped' },
      { category: 'field_dropped', detail: 'dropped' },
    ];
    const exportRecords: FidelityRecord[] = [];
    const out = formatRoundtripReport(importRecords, exportRecords, META);
    expect(out.combinedLoss.classification).toBe('fail');
    expect(out.markdown).toContain('**RESULT: FAIL**');
    expect(out.markdown).toContain('rescope trigger');
  });

  it('renders the per-original-xref summary table, marking missing export-leg rows as n/a', () => {
    const importRecords: FidelityRecord[] = [
      { category: 'record_landed', original_xref: '@I1@', canonical_id: 'P-A', detail: 'landed' },
      { category: 'record_skipped', original_xref: '@OBJE1@', detail: 'OBJE skipped' },
    ];
    const exportRecords: FidelityRecord[] = [
      { category: 'record_landed', canonical_id: 'P-A', detail: 'Person → INDI' },
    ];
    const md = formatRoundtripReport(importRecords, exportRecords, META).markdown;
    expect(md).toContain('## Roundtrip Summary by Original Ancestry Record');
    expect(md).toContain('| @I1@ | P-A | landed | landed |');
    expect(md).toContain('| @OBJE1@ | — | skipped | n/a |');
  });

  it('nests the import and export fidelity-report subsections under the roundtrip H2 sections', () => {
    const md = formatRoundtripReport(
      [{ category: 'record_landed', original_xref: '@I1@', canonical_id: 'P-A', detail: 'd' }],
      [{ category: 'record_landed', canonical_id: 'P-A', detail: 'd' }],
      META,
    ).markdown;
    expect(md).toContain('## Import (GEDCOM 5.5.1 → canonical)');
    expect(md).toContain('## Export (canonical → GEDCOM 7)');
    // formatFidelityReport's H1 should be demoted to H2 inside the nested sections;
    // its H2 sub-tables to H3. Look for ### Records Landed.
    expect(md).toContain('### Records Landed');
  });

  it('reports operational warnings separately and excludes them from the material-loss math', () => {
    const importRecords: FidelityRecord[] = [
      { category: 'record_landed', detail: 'd' },
      { category: 'encoding_warning', detail: 'ANSEL declared' },
      { category: 'parse_error', detail: 'malformed line 42' },
    ];
    const out = formatRoundtripReport(importRecords, [], META);
    expect(out.combinedLoss.classification).toBe('pass');
    expect(out.combinedLoss.percent).toBe(0);
    expect(out.markdown).toContain('encoding_warning (operational; not counted toward loss) | 1');
    expect(out.markdown).toContain('parse_error (operational; not counted toward loss) | 1');
  });

  it('handles empty input as a vacuous PASS with 0% loss', () => {
    const out = formatRoundtripReport([], [], META);
    expect(out.combinedLoss.classification).toBe('pass');
    expect(out.combinedLoss.percent).toBe(0);
    expect(out.markdown).toContain('No original Ancestry record IDs found');
  });
});
