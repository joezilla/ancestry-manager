import { describe, expect, it } from 'vitest';
import { computeMaterialLoss, MATERIAL_LOSS_THRESHOLD } from './material-loss.js';
import type { FidelityRecord } from './fidelity-report.js';

function rec(category: FidelityRecord['category'], n = 1): FidelityRecord[] {
  return Array.from({ length: n }, () => ({ category, detail: 'synthetic' }));
}

describe('computeMaterialLoss', () => {
  it('returns vacuous PASS for an empty record set', () => {
    const result = computeMaterialLoss([]);
    expect(result).toEqual({
      lossyCount: 0,
      preservedCount: 0,
      totalCount: 0,
      percent: 0,
      classification: 'pass',
      counts: {},
    });
  });

  it('returns 0% loss when every record is preserved (record_landed + field_landed)', () => {
    const records = [...rec('record_landed', 5), ...rec('field_landed', 40)];
    const result = computeMaterialLoss(records);
    expect(result.lossyCount).toBe(0);
    expect(result.preservedCount).toBe(45);
    expect(result.totalCount).toBe(45);
    expect(result.percent).toBe(0);
    expect(result.classification).toBe('pass');
  });

  it('classifies 10% loss as PASS', () => {
    const records = [...rec('record_landed', 4), ...rec('field_landed', 5), ...rec('field_dropped', 1)];
    const result = computeMaterialLoss(records);
    expect(result.lossyCount).toBe(1);
    expect(result.preservedCount).toBe(9);
    expect(result.totalCount).toBe(10);
    expect(result.percent).toBe(10);
    expect(result.classification).toBe('pass');
  });

  it('classifies the boundary case at the 30% threshold as FAIL (strict <30)', () => {
    // 3 lossy / 10 total = 30.0% — boundary; spec says < 30 passes, so 30 is FAIL.
    const records = [...rec('field_landed', 7), ...rec('field_dropped', 3)];
    const result = computeMaterialLoss(records);
    expect(result.percent).toBe(30);
    expect(result.classification).toBe('fail');
    expect(MATERIAL_LOSS_THRESHOLD).toBe(30);
  });

  it('classifies 50% loss as FAIL', () => {
    const records = [
      ...rec('record_landed', 1),
      ...rec('field_landed', 4),
      ...rec('record_skipped', 2),
      ...rec('field_dropped', 3),
    ];
    const result = computeMaterialLoss(records);
    expect(result.lossyCount).toBe(5);
    expect(result.preservedCount).toBe(5);
    expect(result.percent).toBe(50);
    expect(result.classification).toBe('fail');
  });

  it('counts photo_url and photo_embedded as PRESERVED (both architecture-accepted)', () => {
    const records = [
      ...rec('photo_url', 10),
      ...rec('photo_embedded', 5),
      ...rec('field_dropped', 0), // no actual loss
    ];
    const result = computeMaterialLoss(records);
    expect(result.lossyCount).toBe(0);
    expect(result.preservedCount).toBe(15);
    expect(result.percent).toBe(0);
    expect(result.classification).toBe('pass');
  });

  it('excludes encoding_warning + parse_error from totalCount (operational only)', () => {
    const records = [
      ...rec('record_landed', 5),
      ...rec('encoding_warning', 3),
      ...rec('parse_error', 2),
    ];
    const result = computeMaterialLoss(records);
    // total = preserved only; warnings/errors are surfaced in counts but excluded from math.
    expect(result.totalCount).toBe(5);
    expect(result.percent).toBe(0);
    expect(result.classification).toBe('pass');
    expect(result.counts.encoding_warning).toBe(3);
    expect(result.counts.parse_error).toBe(2);
  });

  it('rounds the percent to one decimal place', () => {
    // 1 lossy / 7 total = 14.2857... → expect 14.3
    const records = [...rec('field_landed', 6), ...rec('field_dropped', 1)];
    const result = computeMaterialLoss(records);
    expect(result.percent).toBe(14.3);
  });

  it('counts every category in the raw counts map', () => {
    const records = [
      ...rec('record_landed', 2),
      ...rec('field_dropped', 1),
      ...rec('photo_url', 3),
      ...rec('encoding_warning', 1),
    ];
    const result = computeMaterialLoss(records);
    expect(result.counts).toEqual({
      record_landed: 2,
      field_dropped: 1,
      photo_url: 3,
      encoding_warning: 1,
    });
  });
});
