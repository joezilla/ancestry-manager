# Story 3.5.4: Extract `<ConflictPair>` as an Explicit Component

Status: done

## Story

**As** the user,
**I want** competing statements about the same fact rendered by a dedicated `<ConflictPair>` component that shows both statements with the preferred one visually emphasized,
**So that** conflict-preservation (FR10, FR12) is a first-class visual primitive and not a side effect of `<FactsPanel>` rendering logic.

## Acceptance Criteria

**AC1 — `ConflictPair.tsx` exists in `packages/web/src/features/person/`.** A new file `ConflictPair.tsx` (+ co-located `ConflictPair.test.tsx`) is created. Exported from `packages/web/src/features/person/index.ts` if a barrel exists; otherwise via direct import.

**AC2 — Component signature.** `<ConflictPair>` accepts these props:
```ts
export interface ConflictPairProps {
  factId: string;                            // logical fact key (e.g., 'birth-date')
  factLabel: string;                         // human-readable ("Born")
  statements: Statement[];                   // 2+ ranked statements from the Person frontmatter
  preferredId: string;                       // statement id (ULID) marked preferred
  personId: PersonId;                        // for cache-invalidation on edit
  readOnly?: boolean;
}
```
`Statement` matches the shape currently in `packages/web/src/features/person/types.ts` (the multi-statement form Story 2.6 introduced).

**AC3 — Preferred statement renders first and bolder.** When `statements.length >= 2`, the preferred one (matched by `preferredId`) is rendered first in document order, with `fontWeight: 600` and a small ✓ `<Icon name="check_circle" />` marker. The other statements render in document order below, full opacity (NOT dimmed), normal weight.

**AC4 — All statements show their full provenance.** Each statement renders its `<SuretyBadge>` + `<ProvenanceBadge>` + statement text + statement-level qualifiers (e.g., `recorder`, `recording_date` per FR11) inline. Cited Sources render as `<EntityLink>`. No statement is collapsed behind an expander.

**AC5 — Reasoning-note editor is embedded.** A `<ReasoningEditor>` (the existing Story 2.6 component) is rendered below the statements, scoped to the fact-level reasoning that explains the preference. Editing stages a write via the existing `use-update-conclusion` mutation hook — no new server op needed. Reasoning note text comes from the Person's `conclusion.reasoning_note` field for this fact.

**AC6 — `<FactsPanel>` delegates to `<ConflictPair>` when applicable.** `FactsPanel.tsx` is updated: for each fact, if `statements.length >= 2` and a `preferredId` is present, render `<ConflictPair>`; otherwise render the existing single-statement `<EvidenceClaim>` path unchanged.

**AC7 — Tests cover the rendering cases.** `ConflictPair.test.tsx` covers:
- Two-statement preferred-emphasis (preferred bolder + listed first; non-preferred full-opacity)
- Three-statement ranked display (preferred first, others in `statements[]` order below)
- Zero-statement and single-statement paths render nothing OR the single-statement path falls through to `<EvidenceClaim>` (test boundary)
- Reasoning-note edit stages a write (mocks the `use-update-conclusion` mutation)
- `readOnly={true}` hides the reasoning editor
- Each statement's `<SuretyBadge>`, `<ProvenanceBadge>`, and `<EntityLink>` render with correct values

**AC8 — No behavioral regression in Story 2.6's tests.** `pnpm --filter @ancestry-manager/web test` passes including the existing 2.6 conflict-rendering tests. If those tests assert on rendering details that have moved into `ConflictPair`, update them to find the new component (still in the same DOM tree).

**AC9 — Storybook NOT required.** Per project-context.md, no Storybook in MVP. Component tests via Vitest + RTL only.

## Tasks/Subtasks

- [ ] **Task 1 — Inventory the existing conflict-rendering logic** (AC6)
  - [ ] Read `FactsPanel.tsx` to find where multi-statement rendering happens today. Likely inside a `statements.map(...)` with conditional rank-aware styling.
  - [ ] Confirm the `Statement` and `PreferredStatement` types in `packages/web/src/features/person/types.ts`. If they don't yet model "preferred", add the type.

- [ ] **Task 2 — Create `ConflictPair.tsx`** (AC1-AC5)
  - [ ] New component composing existing primitives: `<SuretyBadge>`, `<ProvenanceBadge>`, `<EntityLink>`, `<ReasoningEditor>`.
  - [ ] Layout: vertical stack inside an MUI `<Card>` (theme picks up `--elev-1` hairline-border styling from Story 3.5.2).
  - [ ] Reasoning editor below the statements, with a small "Why this is preferred" `<Typography variant="overline">` heading.

- [ ] **Task 3 — Create `ConflictPair.test.tsx`** (AC7)
  - [ ] Mock fixture: a Person with a birth-date fact having two ranked statements (1850 from baptismal record vs 1851 from census).
  - [ ] Verify rendering order, bolder weight on preferred, neither statement dimmed.
  - [ ] Three-statement fixture: third statement from a gravestone, ranked normal.
  - [ ] Single-statement fixture: assert `<ConflictPair>` renders null OR a single-statement view (decide during impl).

- [ ] **Task 4 — Update `FactsPanel.tsx`** (AC6)
  - [ ] Branch on `statements.length >= 2 && preferredId` to delegate to `<ConflictPair>`.
  - [ ] Single-statement path still renders `<EvidenceClaim>` unchanged.

- [ ] **Task 5 — Run existing 2.6 tests, fix as needed** (AC8)
  - [ ] If tests assert on rendering detail now in `ConflictPair`, update them to find the new component. Don't change behavior — just selectors.

- [ ] **Task 6 — Manual smoke** (AC8)
  - [ ] Open a Person page with conflicting evidence in the dev server. Verify both statements visible, preferred bolder, non-preferred full opacity, reasoning editor in place.

- [ ] **Task 7 — Run all gates**
  - [ ] `pnpm -r typecheck` clean.
  - [ ] `pnpm -r build` succeeds.
  - [ ] `pnpm -r test` passes.

## Dev Notes

### What this story is, exactly

A refactor: pull conflict-rendering out of `FactsPanel.tsx`'s render method into a dedicated component. Story 2.6 baked the semantics in correctly (statements aren't collapsed; reasoning notes are inline); this story makes the semantics *visually explicit* and *testable in isolation*.

### Critical patterns to follow

1. **Composition, not new behavior.** `<ConflictPair>` is composed of `<SuretyBadge>`, `<ProvenanceBadge>`, `<EntityLink>`, `<ReasoningEditor>`. Don't reinvent.
2. **No new server op.** The mutation flow is `use-update-conclusion` (Story 2.6). The reasoning-note edit stages via that path.
3. **Both statements at full opacity.** This is the contentful design call. Industry convention is to dim or collapse non-preferred values; the product policy is to show them as equal citizens, with the preferred one's emphasis as the only signal.
4. **Stay consistent with `<EvidenceClaim>`.** Single-statement facts continue to render via `<EvidenceClaim>`; `<ConflictPair>` is only summoned for `length >= 2`.

### Files to UPDATE

- `packages/web/src/features/person/FactsPanel.tsx`
- `packages/web/src/features/person/types.ts` (if `PreferredStatement` semantics need clarification)
- `packages/web/src/features/person/FactsPanel.test.tsx` (selector updates)

### Files to CREATE

- `packages/web/src/features/person/ConflictPair.tsx`
- `packages/web/src/features/person/ConflictPair.test.tsx`

### What this story does NOT touch

- **No new schema fields.** The multi-statement-with-rank shape is already in Story 1.1's schema.
- **No "merge two statements into one" UX.** Out of scope; that's an Epic 7 + Epic 10 concern.
- **No "add a competing statement" UX.** Visible in `<ConflictPair>` overflow menu *but* the form is post-Epic-3.5 (or a Story 2.6 follow-up). For this story, the data must already be present in the Person frontmatter.

### Library / framework requirements

- No new dependencies.

### Previous-story intelligence

- **Story 2.6** shipped the multi-statement rendering and the `ReasoningEditor`. This story builds on both.
- **Story 2.5's `<EvidenceClaim>`** is the single-statement primitive. `<ConflictPair>` does NOT replace it; both coexist.
- **Story 1.1's schema** defines `statements: Statement[]` with `preferred: boolean` per statement; `preferredId` is derived by finding the `Statement` with `preferred === true`.

### Open questions for the dev agent

1. **Statement ordering when there are 3+ non-preferred statements.** Document order (as authored) is recommended; chronological by `recording_date` is the alternative. Recommendation: document order (matches the schema's implicit ordering).
2. **Visual treatment of the preferred check-mark.** A `<Icon name="check_circle" />` next to the preferred statement, or a `<Chip variant="filled" label="Preferred" />`? Recommendation: the icon for compactness; chip for clarity. Pick one — note the choice in Completion Notes.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as part of Epic 3.5 sprint creation. Ready for dev. | bmad-sprint-planning |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
