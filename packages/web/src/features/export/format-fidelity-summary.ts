/**
 * Story 7.7 — fidelity-summary formatter for the Export view.
 *
 * The server returns `fidelity_summary: Record<string, number>` keyed by
 * `FidelityCategory`. This helper converts that map into ordered chip data
 * the view can render directly, filtering out zero-counts.
 *
 * NOTE: the label map below mirrors `CATEGORY_TITLES` in
 * `packages/core/src/gedcom/fidelity-report.ts` — the web package
 * deliberately does NOT depend on `@ancestry-manager/core` at runtime
 * (the package graph is `schema ← core ← server`; web sees only the HTTP
 * surface). Co-located tests assert the KEY sets stay in sync via the
 * structural mirror guard. Label-value casing is intentionally
 * sentence-case here (vs core's Title Case) to match SPA voice; if a new
 * `FidelityCategory` is added in core, update FIDELITY_CATEGORY_ORDER and
 * FIDELITY_CATEGORY_LABELS together.
 */

export type FidelityCategoryKey =
  | 'record_landed'
  | 'record_skipped'
  | 'field_landed'
  | 'field_transformed'
  | 'field_dropped'
  | 'photo_url'
  | 'photo_embedded'
  | 'source_stripped'
  | 'encoding_warning'
  | 'parse_error';

export const FIDELITY_CATEGORY_ORDER: FidelityCategoryKey[] = [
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

export const FIDELITY_CATEGORY_LABELS: Record<FidelityCategoryKey, string> = {
  record_landed: 'Records landed',
  record_skipped: 'Records skipped',
  field_landed: 'Fields landed',
  field_transformed: 'Fields transformed',
  field_dropped: 'Fields dropped',
  photo_url: 'Photos (external URL)',
  photo_embedded: 'Photos (embedded → local)',
  source_stripped: 'Sources with stripped content',
  encoding_warning: 'Encoding warnings',
  parse_error: 'Parse errors',
};

export interface FidelityChip {
  key: FidelityCategoryKey;
  label: string;
  count: number;
}

/**
 * Return the non-zero `fidelity_summary` entries as ordered chip data. Keys
 * not in {@link FIDELITY_CATEGORY_ORDER} are ignored — the server uses the
 * same canonical set.
 */
export function formatFidelitySummary(
  summary: Record<string, number>,
): FidelityChip[] {
  const out: FidelityChip[] = [];
  for (const key of FIDELITY_CATEGORY_ORDER) {
    const count = summary[key] ?? 0;
    if (count > 0) {
      out.push({ key, label: FIDELITY_CATEGORY_LABELS[key], count });
    }
  }
  return out;
}
