import type { FidelityCategory, FidelityRecord } from './fidelity-report.js';

/**
 * v0.1 acceptance-gate material-loss calculator.
 *
 * Story 1.10 AC2: computes a defensible "material loss %" from a fidelity
 * record set so the acceptance script can produce a deterministic PASS/FAIL
 * verdict against the < 30% threshold.
 *
 * Formula:
 *   lossy = count of records in { record_skipped, field_dropped,
 *                                  source_stripped }
 *   preserved = count of records in { record_landed, field_landed,
 *                                     field_transformed, photo_url,
 *                                     photo_embedded }
 *   total = lossy + preserved
 *   percent = (lossy / total) * 100, rounded to one decimal place
 *   classification = percent < 30 ? 'pass' : 'fail'
 *
 * `encoding_warning` and `parse_error` are operational warnings — they are
 * reported separately on the resulting object's `counts` map but DO NOT
 * count toward `totalCount` (they wouldn't change with a perfect roundtrip).
 *
 * Empty input is a vacuous PASS (totalCount=0, percent=0).
 */

const LOSSY_CATEGORIES: ReadonlySet<FidelityCategory> = new Set([
  'record_skipped',
  'field_dropped',
  'source_stripped',
]);

const PRESERVED_CATEGORIES: ReadonlySet<FidelityCategory> = new Set([
  'record_landed',
  'field_landed',
  'field_transformed',
  'photo_url',
  'photo_embedded',
]);

const MATERIAL_LOSS_THRESHOLD_PERCENT = 30;

export interface MaterialLossResult {
  lossyCount: number;
  preservedCount: number;
  /** lossy + preserved. Operational warnings (encoding_warning, parse_error) are NOT included. */
  totalCount: number;
  /** 0..100, rounded to one decimal place. */
  percent: number;
  classification: 'pass' | 'fail';
  /** Raw count per category, including non-counted operational categories. */
  counts: Partial<Record<FidelityCategory, number>>;
}

export function computeMaterialLoss(records: FidelityRecord[]): MaterialLossResult {
  const counts: Partial<Record<FidelityCategory, number>> = {};
  let lossyCount = 0;
  let preservedCount = 0;

  for (const record of records) {
    counts[record.category] = (counts[record.category] ?? 0) + 1;
    if (LOSSY_CATEGORIES.has(record.category)) {
      lossyCount += 1;
    } else if (PRESERVED_CATEGORIES.has(record.category)) {
      preservedCount += 1;
    }
    // encoding_warning + parse_error fall through — counted in `counts` only.
  }

  const totalCount = lossyCount + preservedCount;
  const rawPercent = totalCount === 0 ? 0 : (lossyCount / totalCount) * 100;
  const percent = Math.round(rawPercent * 10) / 10;
  const classification: 'pass' | 'fail' =
    percent < MATERIAL_LOSS_THRESHOLD_PERCENT ? 'pass' : 'fail';

  return {
    lossyCount,
    preservedCount,
    totalCount,
    percent,
    classification,
    counts,
  };
}

export const MATERIAL_LOSS_THRESHOLD = MATERIAL_LOSS_THRESHOLD_PERCENT;
