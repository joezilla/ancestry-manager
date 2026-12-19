# Story 20.2: DateValue Validation at the Boundary

Status: review

## Story

**As** an AI peer, **I want** impossible dates refused when I stage them, **so that** errors don't surface at approval. From connector feedback 2026-12-19 ("Date validation").

## Tasks / Subtasks

- [x] `core/src/dates/validate-date-value.ts`: `validateDateValue(v, path)` and `parsePartialDate()`
- [x] Real months (01–12) and days per month incl. leap years; `exact` requires YYYY-MM-DD; `between` compares earliest(from) with latest(to); `tolerance_years` positive integer; unknown fields per precision and invalid `surety` rejected
- [x] Replaced the four copied boundary validators (create_conclusion, update_source_metadata, update_place_metadata, update_artifact_metadata); messages now carry the field path, e.g. `names[2].from.value '1850-02-30' is not a real date (1850-02 has 28 days)`
- [x] Tests: `validate-date-value.test.ts` (29)

## Dev Notes

- The JSON Schema is unchanged (still shape-only for partial dates) so existing data still loads; the stricter check applies to new writes.
- `surety` presence stays the schema's job.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### File List

- packages/core/src/dates/validate-date-value.ts (new), validate-date-value.test.ts (new), packages/core/src/index.ts
- packages/server/src/operations/create-conclusion.ts, update-source-metadata.ts, update-place-metadata.ts, update-artifact-metadata.ts
