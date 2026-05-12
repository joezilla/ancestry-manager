# Story 3.2: Integrate Annotorious for Image Region Annotation

Status: ready-for-dev

## Story

**As** the user,
**I want** to draw rectangles on a Source's image to mark specific regions,
**So that** I can attach claims and transcriptions to specific parts of a scan, not the whole document.

## Acceptance Criteria

**AC1 — The Source detail page from Story 3.1 has an "Annotate" toggle.** When OFF (default), the image renders as a plain `<img>` with no overlay. When ON, the image is wrapped in an Annotorious `<ImageAnnotator>` component (from `@annotorious/react@^3.x`). The toggle is a MUI `<ToggleButton>` near the image with `aria-pressed` reflecting state. Switching modes preserves region data; it just shows/hides the editing affordances.

**AC2 — In Annotate mode, the user can draw a rectangular region by click-drag.** Annotorious's built-in `RectangleTool` is the only tool exposed (no polygon, no freehand) — the schema permits polygons but v0.5 ships rectangles only. The user can resize via drag-handles and move via drag. Delete via Annotorious's standard delete-on-keypress (`Backspace` / `Delete`).

**AC3 — Keyboard navigation cycles through regions: Tab → next, Shift+Tab → previous.** Annotorious supports this natively; verify it works in our jsdom + real-browser context. Focus visible via outline-style; activated region is announced to screen readers (Annotorious sets `aria-current` on the active annotation).

**AC4 — Region coordinates are normalized 0..1 (matches `region.schema.json`'s rectangle shape).** Annotorious internally uses image-pixel coordinates; the store layer converts to/from normalized values when persisting. A region drawn from x=100 y=100 w=200 h=300 on a 1000×1500 image stores as `{ x: 0.1, y: 0.067, w: 0.2, h: 0.2 }`.

**AC5 — Each region gets a ULID-prefixed ID (`REG-<26-char>`).** Generated client-side via `ulid` when the region is first created. The ID survives the Annotorious-internal-id ↔ canonical-id bridge.

**AC6 — Drawing/editing/deleting a region creates a STAGED write.** Per FR60: every write goes through `core/withTransaction` and is staged by default. A new server operation `update_source_regions` accepts `{ entity_id: 'S-...', regions: Region[] }` and replaces the Source's `regions[]` array. The operation goes through the existing `registerWriteRoute` + operation-registry pattern from Story 2.6.

**AC7 — Saves are debounced.** Drawing a region triggers many intermediate Annotorious events. The SPA debounces saves at 1000ms (configurable) so a normal drag produces one staged write at the end, not a flood. Each save sends the FULL regions array (atomic-replace), with a stable `request_id` per debounce window (Top-10 Rule 8 idempotency).

**AC8 — Regions are rendered consistently on subsequent visits.** Region overlays render even when Annotate mode is OFF — just as static, non-interactive shapes. The user sees "here are the regions" without entering edit mode. Annotorious's "presentation mode" handles this OR a simple read-only overlay implementation does.

**AC9 — The pending-review surface (Story 2.6's `<PendingReviewChip>`) appears next to the image when a regions write is staged but not yet approved.** Reuses the existing chip primitive. The chip is positioned in the image's top-right or below it (visual choice during implementation). Clicking opens the inline Approve/Reject mini-panel.

**AC10 — Tests cover: rectangle creation, region persistence to the server with normalized coordinates, debounce behavior (rapid edits → one staged write), validation rejection (bad shape kind / out-of-range coordinates), region rendering in read-only mode, keyboard navigation.** Some Annotorious-internals are hard to test in jsdom — document any deferred-to-manual gates in the Debug Log.

## Tasks/Subtasks

- [ ] **Task 1 — Add `@annotorious/react@^3.x` to `packages/web/package.json`** (AC1)
  - [ ] `pnpm install` from repo root. Verify peer-deps match (React 19; check Annotorious compatibility — may need to verify @annotorious/react v3.x supports React 19. If it lags, surface in Debug Log + propose alternative.).
  - [ ] Verify `pnpm --filter @ancestry-manager/web build` clean.

- [ ] **Task 2 — Add core operation `update_source_regions`** (AC6)
  - [ ] Create `packages/server/src/operations/update-source-regions.ts`. Mirror `update-conclusion.ts` shape.
  - [ ] Args: `{ entity_id: 'S-...', regions: Region[] }`. Each Region must match the schema (id format, shape.kind=rectangle, normalized coords). The op's `argsSchema` mirrors the regions array shape.
  - [ ] `parseArgs`: validate entity_id pattern (`^S-[0-9A-HJKMNP-TV-Z]{26}$`), regions is array, each region matches the region schema (id pattern, shape, coordinates in range). Reject extra properties (matches Story 2.6 patch P14 discipline).
  - [ ] `apply`: read Source via `readEntity('source', entity_id)`, replace `frontmatter.regions` with the new array, write back with bumped `updated` + `updated_by: { kind: 'human' }`.
  - [ ] Register in `packages/server/src/operations/index.ts` + new route file `packages/server/src/routes/update-source-regions.ts` (one-liner registerWriteRoute) + wire into `routes/register.ts`.

- [ ] **Task 3 — Server route tests** (AC6, AC10)
  - [ ] `packages/server/src/routes/update-source-regions.test.ts`. Pattern mirrors `update-conclusion.test.ts`.
  - [ ] Tests: happy-path stage; bad entity_id prefix; regions not an array; coordinate out-of-range (x > 1, w ≤ 0); bad region id format; rejects extra properties; idempotency by `x-request-id`.
  - [ ] Update the existing MCP tool-count test (10→11 was Story 2.6; now 11→12).

- [ ] **Task 4 — Web typed wrapper + mutation hook** (AC6, AC7)
  - [ ] Add `updateSourceRegions(args, requestId?)` to `packages/web/src/api/entities.ts`. Same pattern as `updateConclusion` from Story 2.6 (sends `HUMAN_UI_PROVENANCE_HEADERS`).
  - [ ] New hook `packages/web/src/features/source/use-update-source-regions.ts` — `useMutation` wrapping the wrapper; invalidates `['source', id]`, `['recent-edits']`, `['people-list']` (in case a backlink-bearing Person has its `updated` bumped indirectly — defensive), and `['staged-writes', id]` on success.

- [ ] **Task 5 — `RegionAnnotator.tsx` — Annotorious wrapper component** (AC1-AC5, AC7, AC8)
  - [ ] Props: `{ imageUrl: string, regions: Region[], annotateMode: boolean, onChange: (regions: Region[]) => void }`.
  - [ ] In Annotate mode: render `<ImageAnnotator>` (from `@annotorious/react`) with `tools={[ 'rectangle' ]}` and `annotations={...}` initialized from `regions`. Wire `onCreateAnnotation` / `onUpdateAnnotation` / `onDeleteAnnotation` to compute the new regions array + call `onChange`.
  - [ ] Coordinate normalization layer: when Annotorious emits a region in pixel coords, divide by `imageNaturalWidth` / `imageNaturalHeight` (read once when the image loads). When passing regions IN to Annotorious, multiply.
  - [ ] In presentation mode (annotateMode=false): render the same `<ImageAnnotator>` with `tools={[]}` AND `readonly` so existing regions show as static overlays without editing affordances. (Or render a simpler custom SVG overlay if Annotorious read-only mode is awkward.)
  - [ ] Generate region IDs via `ulid()` from the existing `ulid` package (pinned ^2.x).

- [ ] **Task 6 — Debounce save logic in `SourceView.tsx`** (AC6, AC7)
  - [ ] When `RegionAnnotator`'s `onChange` fires, the parent stores the new regions in local state AND schedules a debounced save (1000ms). Implement via a `useRef` for the timer ID + `clearTimeout` on each new change.
  - [ ] The debounce window has a single, stable `request_id` (mint via `newRequestId()`); after the save fires successfully OR the user navigates away, the next change window mints a fresh one. This way rapid edits coalesce into one staged write with one ULID.
  - [ ] On successful save, the SPA also captures the staged `request_id` from the response and threads it into a `pendingMap`-style state for the PendingReviewChip (AC9).

- [ ] **Task 7 — `<PendingReviewChip>` wired to the regions save** (AC9)
  - [ ] When a regions write is staged, render the existing `<PendingReviewChip>` (from `features/person/` — reuse, don't duplicate) next to the image with `requestId` + `personId={sourceId}` (the chip's `personId` prop name is generic — it's the entity scope for cache invalidation; rename or accept the generic).
  - [ ] On approve/reject, the chip's `onResolved` callback clears the pending state.
  - [ ] **Decision needed:** move `PendingReviewChip` from `features/person/` to a more entity-neutral location (e.g., `packages/web/src/ui/`) given multiple feature directories will use it? Recommendation: leave in `features/person/` for now; lift to `ui/` in a future cleanup story when a third caller arrives.

- [ ] **Task 8 — Read-only region overlay rendering** (AC8)
  - [ ] When `annotateMode === false`, the image still shows the regions as colored rectangles (slight fill + border, no resize handles). Implement either via Annotorious's read-only mode (`disableEditor`) OR a tiny SVG overlay positioned over the `<img>`.
  - [ ] Each rendered region has a small label (the region's truncated ID — first 6 chars after `REG-`) so the user can mentally map "this rectangle = that attachment" once Story 3.3 lands.

- [ ] **Task 9 — Update SourceView to include the annotate toggle + RegionAnnotator** (AC1)
  - [ ] Add a MUI `<ToggleButton>` near the image; `aria-pressed` reflects state.
  - [ ] Replace the plain `<img>` from Story 3.1 with `<RegionAnnotator>` (which internally renders the `<img>` plus the overlay).
  - [ ] State: `annotateMode: boolean` via `useState`. Default OFF.

- [ ] **Task 10 — Tests** (AC10)
  - [ ] Unit tests for the coordinate-normalization helper (image px ↔ normalized 0..1).
  - [ ] Test: rapid `onChange` calls within 1000ms produce ONE network call (use `vi.useFakeTimers` to control the debounce).
  - [ ] Test: stale-id idempotency — calling save twice with the same debounce window's `request_id` results in one staged write (verify via fetchSpy call count + the server's `processed_requests` dedupe).
  - [ ] Component tests: ToggleButton state, region rendering in read-only mode.
  - [ ] **Manual gate**: Annotorious's keyboard navigation is hard to test in jsdom (focus/keyboard events on canvas-backed elements). Document as a manual smoke in the Debug Log — verify Tab/Shift+Tab cycles through regions in a real browser.

- [ ] **Task 11 — Run all gates**
  - [ ] Rebuild core (defensive — Story 2.3 lesson).
  - [ ] `pnpm -r build` clean.
  - [ ] All per-package tests green.
  - [ ] **Manual smoke (NFR-1 for image-display perf):** open `/sources/:id` for a real Source with a 5MB+ scan; verify the image renders within reasonable time, regions can be drawn smoothly, save fires once after debounce.

## Dev Notes

### What this story is, exactly

The **first visual editing surface** in the SPA — the user can finally draw on a document. Story 2.6 was the first write path (text edit); Story 3.2 is the first write path that uses a third-party UI library. The integration risk is real: Annotorious is a Canvas/SVG-based annotation library that may have quirks with React 19 + Vite + Vitest's jsdom environment. Surface integration issues fast.

### Risks worth flagging upfront

1. **`@annotorious/react@^3.x` compatibility with React 19.** Annotorious's docs may lag React 19 by a release; verify peer-deps before starting Task 5. If incompatible, options: (a) downgrade React (no — Story 2.1 is committed), (b) use the framework-agnostic `@annotorious/openseadragon` adapter, (c) hand-roll a tiny SVG overlay (cuts Annotorious entirely; we lose keyboard nav for free but gain control).
2. **Keyboard nav in jsdom** — likely untestable in vitest. Document as manual gate.
3. **Server `update_source_regions` operation** — the schema-strict validation on every region in the array is non-trivial. May surface schema-validation drift between core's `validate` and the operation's `parseArgs`. Use the Story 2.6 lesson: declare strict + reject extras.

### Critical patterns to follow (project-context.md)

1. **Framework Rules > Region Annotation: Annotorious only.** No custom Canvas + no other annotation libs. v0.5 ships rectangles only (the schema permits polygons but the UI doesn't expose them).
2. **Top-10 Rule 8 (idempotency-via-ULID).** Each debounce window has one stable `request_id` so retries / network blips coalesce.
3. **Top-10 Rule 1 (single-write-path).** Every region change goes through `update_source_regions` → `withTransaction` → atomic git commit. No direct file writes.
4. **NFR1 — < 5s SPA load at 5,000-entity corpus.** Image rendering shouldn't block the entity-list pages; Annotorious is lazy-loaded only on the SourceView. Verify the bundle doesn't grow catastrophically; consider `React.lazy` for the RegionAnnotator if Annotorious is heavy.

### Files to UPDATE

- `packages/web/package.json` — add `@annotorious/react@^3.x`
- `packages/server/src/operations/index.ts` — register update_source_regions
- `packages/server/src/routes/register.ts` — wire the route
- `packages/server/src/server.integration.test.ts` — bump MCP tool count 11→12
- `packages/web/src/api/entities.ts` — add `updateSourceRegions` wrapper
- `packages/web/src/features/source/SourceView.tsx` — add annotate toggle + RegionAnnotator + pending chip
- `packages/web/src/features/source/use-source-detail.ts` — no changes expected, but verify region rendering after the source query resolves

### Files to CREATE

```
packages/server/src/operations/
└── update-source-regions.ts

packages/server/src/routes/
├── update-source-regions.ts
└── update-source-regions.test.ts

packages/web/src/features/source/
├── RegionAnnotator.tsx
├── RegionAnnotator.test.tsx
├── use-update-source-regions.ts
├── use-update-source-regions.test.tsx
└── region-coordinates.ts                    (pixel↔normalized helper)
└── region-coordinates.test.ts
```

### What this story does NOT touch

- **No attachment editing.** Story 3.3 attaches transcription/claim/note to regions.
- **No metadata editing.** Story 3.4.
- **No polygons.** v0.5 ships rectangles only; schema permits polygons but the UI doesn't.
- **No image upload or replacement.** The image is whatever's in `image_local_path` / `external_image_url`; later stories handle uploads.

### Library / framework requirements

- **`@annotorious/react@^3.x`** — pinned in project-context.md. Verify React 19 compatibility before deep work.
- **`ulid@^2.x`** — already installed; use for region ID generation client-side.
- **No new MUI components needed** — ToggleButton is in MUI core.

### Previous-story intelligence

- **Story 2.6 is the template.** Server operation pattern, mutation hook pattern, PendingReviewChip wiring all follow 2.6 exactly. The biggest difference: 2.6 had a single-string payload; 3.2 has an array of structured Region objects with strict shape validation.
- **Story 2.6 patches P11 (client-generated request_id)** must be applied here from the start — the debounce window owns one stable ULID for the entire window.
- **Story 2.6 patch P13 (whitespace rejection)** has no direct analog here (regions aren't strings), but the spirit applies: validate every field strictly at the server boundary.
- **Story 3.1 must land first.** SourceView must exist before 3.2 wraps the image in RegionAnnotator.

### Open questions for the dev agent

1. **React 19 compatibility of `@annotorious/react@^3.x`** — verify before starting. If it lags, propose alternative + surface to user.
2. **Debounce ON-CHANGE vs ON-BLUR.** AC7 says debounce. Recommendation: debounce + flush-on-blur (when user clicks outside the image or toggles Annotate off). The flush-on-blur is a safety net so unsaved edits aren't lost if the user navigates away.
3. **Region color / labeling** — UX choice. Recommendation: thin outlined rectangle with the MUI theme's `primary.main` color, plus a tiny `REG-xxx` text label in the corner.
4. **Save retry on transient failure.** TanStack mutation default is `retry: 0`. Recommendation: keep `retry: 0`; surface failure via `ProblemDetailsDisplay` next to the image. The user can re-trigger the save by editing again.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-11 | 0.1 | Story drafted as part of Epic 3 bulk creation. First annotation-library integration; risk flagged for React 19 compatibility check. Ready for dev. | bmad-create-story |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
