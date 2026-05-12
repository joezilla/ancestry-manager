# Story 5.2: Implement Date Precision and Range Input Component

Status: done

## Story

**As** the user,
**I want** a date input that supports exact dates, "circa," "before," "after," "between," and surety levels,
**So that** imprecise historical dates can be recorded honestly rather than forced into false precision.

## Acceptance Criteria

**AC1 — `<DateInput>` is exported from `packages/web/src/ui/`.** New file `packages/web/src/ui/DateInput.tsx` (+ co-located test). Re-exported from `packages/web/src/ui/index.ts`.

**AC2 — Five precision modes.** The component renders a mode picker (MUI `<ToggleButtonGroup>` or `<Select>`) with these options:
- **Exact** — accepts ISO 8601 date (day, month, year required)
- **Circa** — accepts a year with default ±5 year tolerance; tolerance is editable
- **Before** — accepts a year OR a full date
- **After** — accepts a year OR a full date
- **Between** — accepts two dates with a range (start ≤ end)

**AC3 — Component signature.** Controlled component:

```ts
export type PreciseDate =
  | { kind: 'exact';   value: string /* ISO YYYY-MM-DD */; surety: Surety }
  | { kind: 'circa';   year: number;   tolerance: number;  surety: Surety }
  | { kind: 'before';  date: string /* ISO YYYY[-MM[-DD]] */; surety: Surety }
  | { kind: 'after';   date: string /* ISO YYYY[-MM[-DD]] */; surety: Surety }
  | { kind: 'between'; start: string;  end: string;          surety: Surety };

export interface DateInputProps {
  value: PreciseDate | null;
  onChange: (next: PreciseDate | null) => void;
  label?: string;
  helperText?: string;
  required?: boolean;
  disabled?: boolean;
  size?: 'small' | 'medium';
}
```

The shape mirrors what the schema (Story 1.1, FR23) expects for date fields on entities — verify against `packages/schema/spec/json-schema/` and align exactly.

**AC4 — Surety badge is integrated.** Each rendering of `<DateInput>` includes a `<SuretyBadge>`-style picker for the date's surety (negligible / low / medium / high / certain). Default for a new date is `medium` (matching project-context.md Top-10 Rule 6).

**AC5 — Display normalization.** When the value is *displayed* (read-only mode OR in any parent component that renders the date as text), it normalizes via a sibling `formatPreciseDate(value: PreciseDate): string` utility:
- Exact: `"15 January 1850"` (locale-aware via `Intl.DateTimeFormat`) OR `"1850-01-15"` if locale fails
- Circa: `"circa 1850"` (or `"c. 1850"` for the dense form — provide both via a `compact` flag on the formatter)
- Before: `"before 1857"`
- After: `"after 1850"`
- Between: `"between 1855 and 1860"`

`formatPreciseDate` lives at `packages/web/src/ui/format-precise-date.ts` (+ test).

**AC6 — Validation rules.**
- Exact mode: year required, month + day optional (if year only, render as "1850" exact)
- Circa mode: year required, tolerance ≥ 1
- Before / After mode: at least a year required
- Between mode: start ≤ end (string compare on ISO works for full or year-only dates); start required; end required
- Empty input is valid when `required={false}`; component calls `onChange(null)`.

Validation errors render below the input via MUI `<FormHelperText>` with `error` flag.

**AC7 — Mode-switch preserves common values.** Switching Exact → Circa preserves the year. Circa → Before preserves the year (drops tolerance). Between's `start` and `end` reset on switch to a single-date mode.

**AC8 — Keyboard accessibility.** Tab navigates between sub-fields in order: mode → primary date input → secondary date input (if Between) → surety picker. Enter does not submit a form by default (parent controls form-submission). `aria-label` on each sub-field.

**AC9 — Tests are comprehensive.**
- Each mode renders the correct sub-fields
- Mode switch preserves common values
- Validation rules each have a passing + failing test
- `formatPreciseDate` covers all five kinds
- Surety picker integration: surety changes call `onChange` with updated `surety`
- Disabled state disables all sub-fields

**AC10 — Visual appearance honors Rootline.** Inputs are MUI v9 `<TextField variant="outlined">` (theme provides 10 px radius via Story 3.5.2). Mode picker is MUI `<ToggleButtonGroup>` with pill-shaped buttons (theme provides). No `<DatePicker>` from `@mui/x-date-pickers` in MVP — simpler `<TextField type="date">` + `<TextField type="text">` for partial dates. (Picker library decision is open question #1.)

## Tasks/Subtasks

- [ ] **Task 1 — Align with schema** (AC3)
  - [ ] Read `packages/schema/spec/json-schema/` for whichever entity uses date fields (Person `birth_date`, `death_date`; Event `date`; etc.). Confirm the discriminated union shape.
  - [ ] If schema differs from AC3's draft, update AC3 to match the schema. Schema is the source of truth.

- [ ] **Task 2 — Build `formatPreciseDate.ts` + test** (AC5)
  - [ ] One pure function. Test with each kind.
  - [ ] Use `Intl.DateTimeFormat('en-US', { dateStyle: 'long' })` for the Exact case; fall back to ISO if `Intl` is unavailable (jsdom edge cases).

- [ ] **Task 3 — Build `DateInput.tsx`** (AC1-AC4, AC7, AC8, AC10)
  - [ ] Mode picker at the top (ToggleButtonGroup).
  - [ ] Conditionally render the appropriate sub-fields per mode.
  - [ ] Surety picker (re-use the picker UI from Story 2.6's reasoning-editor surety picker, if present; otherwise wrap `<SuretyBadge>` in a `<Select>`).
  - [ ] Internal state is *derived* from `value` prop; component is controlled.

- [ ] **Task 4 — Validation logic** (AC6)
  - [ ] Pure function `validatePreciseDate(value: PreciseDate | null, required: boolean): string | null`.
  - [ ] Called on every change; error string passes to `helperText` slot.

- [ ] **Task 5 — Co-located test** (AC9)
  - [ ] `DateInput.test.tsx` covers every AC9 case.
  - [ ] Use `@testing-library/user-event` for interaction.

- [ ] **Task 6 — Export from barrel** (AC1)
  - [ ] `packages/web/src/ui/index.ts` re-exports `DateInput`, `PreciseDate`, `formatPreciseDate`.

- [ ] **Task 7 — No production consumer in this story** — Story 4.2 (Artifact provenance dates), Story 5.1 (Place name-history dates), Story 5.3 (Disambiguation lifespans), Epic 6 (Inbox EXIF), Epic 7 (Evidence claim dates) all consume `<DateInput>` later.

- [ ] **Task 8 — Run all gates**
  - [ ] `pnpm --filter @ancestry-manager/web typecheck` clean.
  - [ ] `pnpm --filter @ancestry-manager/web test` passes.
  - [ ] Manual smoke: render the component in a Storybook-like harness or a temporary route, verify all five modes work, mode-switch behavior is correct, surety changes flow through `onChange`.

## Dev Notes

### What this story is, exactly

A high-leverage primitive. Pulled forward from Epic 5 into the Epic 3.5 sprint because four later epics depend on it (Artifacts 4.2, Places 5.1, Disambiguation 5.3, Inbox EXIF 6.x, Evidence dates 7.x). Building it before any of those start avoids per-feature reinvention.

### Critical patterns to follow

1. **Schema is the source of truth for shape.** Whatever the JSON Schema says about precise-date fields, the `PreciseDate` type must mirror exactly. Diverging here causes runtime validation failures.
2. **Surety is part of the date.** The schema has surety on every claim; the date is no exception. The picker is built into `<DateInput>`, not bolted on by every caller.
3. **No date-picker library in MVP.** `@mui/x-date-pickers` adds bundle weight; `<TextField type="date">` is sufficient for the developer-user's date entry. Reconsider if Story 9.x or v1.0 surfaces ergonomic issues.
4. **`Intl.DateTimeFormat` for display.** Locale-aware out of the box; no `date-fns` or `dayjs` dependency needed for simple formatting.
5. **No silent autocorrect.** If the user types "1850" in an exact-mode year field, the component does *not* expand it to "1850-01-01" silently. The schema decides whether year-only dates are valid; if they are, store `value: "1850"` and let the display formatter render that.

### Files to UPDATE

- `packages/web/src/ui/index.ts` — add the barrel re-exports

### Files to CREATE

- `packages/web/src/ui/DateInput.tsx`
- `packages/web/src/ui/DateInput.test.tsx`
- `packages/web/src/ui/format-precise-date.ts`
- `packages/web/src/ui/format-precise-date.test.ts`
- `packages/web/src/ui/validate-precise-date.ts` (optional split for clarity)
- `packages/web/src/ui/validate-precise-date.test.ts`

### What this story does NOT touch

- **Does NOT add a calendar-picker UI.** Plain text + `type="date"` inputs.
- **Does NOT add date math (year arithmetic, age calculations).** Out of scope.
- **Does NOT touch any consumer file.** Future stories adopt the component.
- **Does NOT support locale switching.** English / `en-US` only in MVP per PRD.

### Library / framework requirements

- React Hook Form (Story 2.x already in repo) — `<DateInput>` integrates as a controlled field. Provide a `<DateInputField>` wrapper later if RHF integration friction shows up; not required for this story.
- No new dependencies.

### Previous-story intelligence

- **Story 1.1's schema** defines the precise-date shape. Read it first; align AC3 to it.
- **Story 2.4's `<SuretyBadge>`** is the visual primitive for surety; the picker in `<DateInput>` reuses it.
- **Story 2.6's `ReasoningEditor`** demonstrates the IME-composition guard pattern — `<DateInput>` doesn't need it (no markdown editing) but reference if any text input here needs it.

### Open questions for the dev agent

1. **`<TextField type="date">` vs `@mui/x-date-pickers`.** Recommendation: `type="date"` for v0.5; reconsider in v1.0 if UX feedback wants a calendar. The MUI picker is ~30 KB gzipped — meaningful for a localhost-only SPA but not catastrophic.
2. **Schema alignment.** Verify the exact frontmatter shape. If schema says `{ kind, value, surety }` for Exact and the AC3 draft says `{ kind: 'exact', value, surety }` — match. If schema differs significantly, raise during implementation.
3. **Display alongside `<DateInput>`.** Should the component show "1850-01-15" in the input and "15 January 1850" in a sibling preview? Recommendation: yes, with the preview rendered via `formatPreciseDate`. Visible feedback as the user types.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as part of Epic 3.5 sprint creation (pulled forward from Epic 5). Ready for dev. | bmad-sprint-planning |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
