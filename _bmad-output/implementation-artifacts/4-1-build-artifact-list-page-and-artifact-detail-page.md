# Story 4.1: Build Artifact List Page and Artifact Detail Page

Status: review

## Story

**As** the user,
**I want** to browse Artifacts as first-class entities,
**So that** family heirlooms and physical objects have a permanent home in the archive.

## Acceptance Criteria

**AC1 — Route `/artifacts` renders a real `<ArtifactsListView>`.** Add a new top-level route to `router.tsx`. The route is NOT scaffolded by Story 3.5.5 (which only added `/tree`, `/import`, `/import/reports/:date`, `/backup`, `/disambiguation/:slug`, `/settings`) — `/artifacts/:id` exists but the `/artifacts` index doesn't. This story adds it. AppShell left-rail gains an "Artifacts" entry between "Sources" and "Inbox" with the Material Symbols Rounded glyph `inventory_2`.

**AC2 — Route `/artifacts/:id` renders a real `<ArtifactView>`.** Existing Story 2.1 placeholder at `packages/web/src/routes/artifacts-detail.tsx` (renders `Artifact — {id}`) is replaced.

**AC3 — Artifacts list shape.** `<ArtifactsListView>` queries `/api/query?type=artifact&order_by=created_desc` (the existing query route already supports type filtering — verify and add type='artifact' support if missing) and renders a paginated table of all Artifacts. Each row: accession ID (the artifact's `id` — `A-<ULID>`, in `var(--font-mono)` per Rootline), display_name, type (e.g., bible, photograph, medal — free-text field on the schema), current custodian (Person link), updated-relative-time.

**AC4 — Artifact detail page layout.** `<ArtifactView>` shows: display_name as page title (Instrument Serif via the theme's h1), description (markdown), current custodian via `<EntityLink>` to a Person, the custody chain timeline (placeholder for Story 4.2 — render an empty timeline with "Add custody link" affordance), acquisition records (placeholder for Story 4.3 — render an empty list with "Add acquisition record" affordance), attached photos (placeholder — render an empty gallery), and condition notes (markdown, read-only in this story; editable in a future polish story).

**AC5 — Create new Artifact.** A "+ New artifact" button at the top of `/artifacts` opens a dialog with two required fields (description + current custodian Person picker) and saves via a new `create_artifact` server op. Schema mirrors the existing artifact.schema.json shape. On save, navigate to the new Artifact's detail page.

**AC6 — Server op: `create_artifact`.** Pattern matches `create_source` from Story 1.x. Mints an `A-<ULID>` server-side (or accepts client-minted per Story 3.3 P3 idempotency pattern). Whitelist initial fields: `display_name` (optional — falls back to "Untitled artifact"), `description` (required), `current_custodian_id` (required — must be `P-<ULID>`), `artifact_type` (optional), `tags`, `visibility`. Stages a write per FR60. Update the `update_artifact_metadata` op for later stories to edit non-initial fields.

**AC7 — Server op: `update_artifact_metadata`.** Same architecture as `update_source_metadata` (Story 3.4). Whitelist: `display_name`, `description`, `current_custodian_id`, `artifact_type`, `tags`, `visibility`, `condition_notes`. Boundary validation: reject whitespace-only display_name (P7 lesson); `current_custodian_id` must match `^P-[0-9A-HJKMNP-TV-Z]{26}$`. Provenance + custody chain (`custody_chain[]`) + acquisition records (`acquisition_records[]`) are touched by Story 4.2 and 4.3 respectively — this story builds the read-only render only.

**AC8 — MCP tool-count update.** This story registers 2 new write tools (`create_artifact` + `update_artifact_metadata`). Combined with Story 5.1's `update_place_metadata` and Story 5.3's `mark_disambiguation_relation` (if shipped in the same sprint), bump the assertion in `server.integration.test.ts`. Coordinate the bump with whichever story merges last.

**AC9 — Tests.** Server: `create_artifact` happy path + validation errors (missing custodian, whitespace display_name); `update_artifact_metadata` happy path + boundary rejections. Web: `<ArtifactsListView>` renders rows from `/api/query`; `<ArtifactView>` renders all sections; create-dialog validation + navigation-on-success.

**AC10 — Empty state.** When `/api/query?type=artifact` returns zero rows, the list page renders a friendly empty state with the "+ New artifact" button as the primary action. Don't render an empty table.

## Tasks/Subtasks

- [ ] **Task 1 — Schema check** (AC6)
  - [ ] Read `packages/schema/spec/json-schema/artifact.schema.json`. Confirm fields: `display_name?`, `description?`, `current_custodian_id?`, `artifact_type?`, `tags?`, `visibility`, `custody_chain?`, `acquisition_records?`, `condition_notes?`, `attached_photos?`.
  - [ ] Add missing fields as needed; run `pnpm --filter @ancestry-manager/schema build`.
  - [ ] Mirror in `packages/web/src/features/person/types.ts` (or new `features/artifact/types.ts`).

- [ ] **Task 2 — Server: `create_artifact` op + route** (AC6)
  - [ ] Pattern follows `create_source.ts`. Mint `A-<ULID>` via `newArtifactId()` from `@ancestry-manager/core` (already exists). Accept optional client-supplied `artifact_id` for two-step flows (P3 lesson).
  - [ ] Validate required: `description: string` (non-empty after trim), `current_custodian_id: P-<ULID>`.
  - [ ] `apply()` writes a new artifact MD file at `artifacts/<A-...>.md`.

- [ ] **Task 3 — Server: `update_artifact_metadata` op + route** (AC7)
  - [ ] Twin of `update-source-metadata.ts`. Whitelist + parseArgs + apply merge.
  - [ ] All P3/P4/P6/P7 review patches apply by analogy: whitespace-title rejection, no URL field here (skip P4), no DateValue field directly here (DateValue lands in Story 4.2's `custody_chain` entries).

- [ ] **Task 4 — Server: register routes + tool count** (AC8)
  - [ ] `operations/index.ts`, `routes/register.ts`.
  - [ ] Coordinate `server.integration.test.ts` tool-count bump with Story 5.1 (+1) and Story 5.3 (+1) — final count = 13 + 1 (5.1) + 1 (5.3) + 2 (this story) = 17 if all three stories merge.

- [ ] **Task 5 — Web: API client + hooks** (AC3, AC5, AC7)
  - [ ] Add `getArtifactsList(args)`, `getArtifactById(id)`, `createArtifact(args, requestId?)`, `updateArtifactMetadata(args, requestId?)` to `packages/web/src/api/entities.ts`.
  - [ ] Add mutation hooks `useCreateArtifact`, `useUpdateArtifactMetadata` under `packages/web/src/features/artifact/`.
  - [ ] Add `ARTIFACT_QUERY_KEYS` + `invalidateArtifactQueries` mirroring `source-query-keys.ts`.

- [ ] **Task 6 — Web: `<ArtifactsListView>` component** (AC1, AC3, AC10)
  - [ ] Mirrors `<SourcesListView>` (Story 3.1) — paginated table.
  - [ ] "+ New artifact" button opens `<CreateArtifactDialog>` (sub-component).
  - [ ] Empty state.

- [ ] **Task 7 — Web: `<ArtifactView>` component** (AC2, AC4)
  - [ ] Header: display_name in `<h1>` (Instrument Serif via theme).
  - [ ] Sections: Description (markdown render), Current custodian (`<EntityLink>` to Person), Custody chain (placeholder Box with "Add custody link" — actual implementation in Story 4.2), Acquisition records (placeholder), Attached photos (placeholder), Condition notes (read-only markdown).
  - [ ] "Edit metadata" button toggles `<ArtifactMetadataEditor>` (mirrors `<SourceMetadataEditor>` from Story 3.4) for `display_name`, `description`, `current_custodian_id`, `artifact_type`, `tags`, `visibility`, `condition_notes`.

- [ ] **Task 8 — Web: route registration** (AC1, AC2)
  - [ ] `packages/web/src/router.tsx`: add `{ path: 'artifacts', element: <ArtifactsList /> }` route. The detail route `/artifacts/:id` already exists; replace its placeholder element with `<ArtifactView />`.
  - [ ] AppShell left-rail: add "Artifacts" between "Sources" and "Inbox" with icon `inventory_2`.

- [ ] **Task 9 — Tests** (AC9)
  - [ ] Server: `create_artifact.test.ts`, `update_artifact_metadata.test.ts` (route tests, idempotency, boundary rejections).
  - [ ] Web: `ArtifactsListView.test.tsx`, `ArtifactView.test.tsx`, `CreateArtifactDialog.test.tsx`, hooks tests.
  - [ ] `router.test.tsx`: add `/artifacts` happy-path assertion; update `/artifacts/:id` heading expectation.
  - [ ] `AppShell.test.tsx`: add "Artifacts" to the nav-list assertion.

- [ ] **Task 10 — Gates**: typecheck / test / build, full sprint pipeline.

## Dev Notes

### What this story is, exactly

The "Artifacts as first-class" surface. Story 1.x's GEDCOM import has no concept of artifacts (GEDCOM 5.5.1 doesn't model them); artifacts are created by the user via this story. Stories 4.2 + 4.3 add the custody chain + acquisition records on top. This story builds the shell + the read-mode + the metadata editor.

### Critical patterns to follow

1. **Top-10 Rule 1 — single-write-path.** Both `create_artifact` and `update_artifact_metadata` go through staged writes.
2. **Top-10 Rule 4 — snake_case at data boundaries** for all field names crossing HTTP/MCP/MD-frontmatter.
3. **Story 3.4 review P7 — whitespace-only display name rejection** at the server boundary.
4. **Story 3.3 review P3 — accept optional client-minted `artifact_id`** in `create_artifact` for future two-step flows.
5. **Story 3.5 design system tokens** apply: pill buttons, hairline cards, sentence case, Material Symbols Rounded icons via `<Icon>` from `packages/web/src/ui/`.
6. **Story 5.2 `<DateInput>`** is the canonical date editor — `condition_notes` doesn't need it but Story 4.2's `custody_chain` will.

### Files to UPDATE

- `packages/schema/spec/json-schema/artifact.schema.json` (if shape needs extending)
- `packages/web/src/routes/artifacts-detail.tsx` — replace placeholder with `<ArtifactView />`
- `packages/web/src/router.tsx` — add `/artifacts` route
- `packages/web/src/router.test.tsx` — add list + detail assertions
- `packages/web/src/AppShell.tsx` — add Artifacts nav-rail entry
- `packages/web/src/AppShell.test.tsx` — extend nav-list assertion
- `packages/web/src/api/entities.ts` — add 4 wrappers
- `packages/web/src/features/person/types.ts` (or `features/artifact/types.ts`) — add `ArtifactFrontmatter`
- `packages/server/src/operations/index.ts` — register 2 new ops
- `packages/server/src/routes/register.ts` — register 2 new routes
- `packages/server/src/server.integration.test.ts` — bump tool count

### Files to CREATE

- `packages/server/src/operations/create-artifact.ts`
- `packages/server/src/operations/update-artifact-metadata.ts`
- `packages/server/src/routes/create-artifact.ts`
- `packages/server/src/routes/create-artifact.test.ts`
- `packages/server/src/routes/update-artifact-metadata.ts`
- `packages/server/src/routes/update-artifact-metadata.test.ts`
- `packages/web/src/routes/artifacts-list.tsx`
- `packages/web/src/features/artifact/ArtifactsListView.tsx` (+ test)
- `packages/web/src/features/artifact/ArtifactView.tsx` (+ test)
- `packages/web/src/features/artifact/ArtifactMetadataEditor.tsx` (+ test)
- `packages/web/src/features/artifact/CreateArtifactDialog.tsx` (+ test)
- `packages/web/src/features/artifact/use-create-artifact.ts` (+ test)
- `packages/web/src/features/artifact/use-update-artifact-metadata.ts` (+ test)
- `packages/web/src/features/artifact/artifact-query-keys.ts`

### What this story does NOT touch

- **Custody chain editor** — Story 4.2.
- **Acquisition records editor** — Story 4.3.
- **Photo attachments** — placeholder only; future polish story handles upload + display.
- **Condition assessment** — `condition_notes` is editable text; structured condition fields are post-MVP.
- **QR-code printing** (#67 from the brief) — explicitly out of scope, post-MVP.

### Library / framework requirements

- No new dependencies. Reuses MUI, TanStack Query, the existing `<Icon>` / `<EntityLink>` / `<ProblemDetailsDisplay>` primitives.

### Previous-story intelligence

- **Story 3.1's `<SourcesListView>` is the architectural twin** for `<ArtifactsListView>` — paginated table + filter chips (no filters needed in v0.5 list).
- **Story 3.4's `<SourceMetadataEditor>` is the twin** for `<ArtifactMetadataEditor>` — same RHF-free hand-validation pattern, same staged-write + PendingReviewChip + isLocalSaving guard (P5 lesson).
- **Stories 5.1 + 5.3** ship before this in the sprint per the critical path. Pick up any new helpers (e.g., `validateDateValueAtBoundary` if extracted to a shared module in 5.1) rather than duplicating.

### Open questions for the dev agent

1. **Pluralizing routes.** `/artifacts` (list) + `/artifacts/:id` (detail) mirrors `/sources` + `/sources/:id`. Confirm during implementation.
2. **`current_custodian_id` change tracking.** When the user updates `current_custodian_id` via the metadata editor, is that "moving the artifact"? Should it ALSO append a new custody chain entry? Recommendation: NO for v0.5 — keep the two surfaces independent. The user can manually add a custody-chain transition via Story 4.2's editor if they want the change tracked there.
3. **Person-picker UX.** Selecting `current_custodian_id` requires a Person search/picker. Reuse Story 2.3's people-list paginated table? Build a small autocomplete? Recommendation: small autocomplete sourced from `/api/query?type=person&search=<text>` — Story 8.1 already has the search infrastructure.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as part of Epic 5 + Epic 4 sprint creation. Ready for dev. | bmad-sprint-planning |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
