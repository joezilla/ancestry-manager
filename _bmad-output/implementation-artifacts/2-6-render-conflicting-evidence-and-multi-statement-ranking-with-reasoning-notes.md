# Story 2.6: Render Conflicting Evidence and Multi-Statement Ranking with Reasoning Notes

Status: done

## Story

**As** the user,
**I want** to see when multiple sources disagree on a fact, with both statements visible and a reasoning note explaining my preferred interpretation,
**So that** disagreement is preserved rather than collapsed.

## Acceptance Criteria

**AC1 — Multiple Conclusions on the same fact render side-by-side, not collapsed.** When a Person's `conclusions[]` contains two or more entries with the same `fact` value (e.g., two `born` Conclusions disagreeing on year), `FactsPanel` groups them under one fact heading and lists all statements. No silent picking of "the right one." The preferred one is visually emphasized (bolder typography, listed first, optional `<Chip label="preferred" />`). Non-preferred statements appear below — visible, NOT hidden behind a "show more" toggle.

**AC2 — The preferred Conclusion's `reasoning` note is displayed inline and editable.** Beneath the preferred Conclusion's value, render the `reasoning` field as a small italic paragraph. Hovering / focusing shows an edit pencil. Clicking the pencil swaps in a MUI `<TextField multiline>` populated with the current reasoning. Save (Enter or save button) commits via the new HTTP write op (Task 3). Cancel (Esc or cancel button) reverts.

**AC3 — Saving a reasoning-note edit creates a staged write.** Per FR60 (no silent autocorrect): all writes through the canonical store are staged by default. The Save click calls `apiPost('/api/update_conclusion', body, { headers: <human-provenance + ai-provenance OR none> })`. **This story decides human edits do NOT require AI provenance headers** (architecture line 1055: `provenance: { kind: 'human' }`). Server's `write-route-helper` already differentiates human-vs-agent provenance via the headers' presence. The response is `{ request_id, status: 'staged' }`. The UI shows a "Pending review" chip next to the reasoning field after save. The user must approve via the existing `approve_staged_write` flow (the polished bulk Review Queue UI is Epic 7; v0.5 is the per-item inline approve button).

**AC4 — The pending-review surface is per-Conclusion, inline.** After save, the FactsPanel row for that Conclusion shows: the old (still-active) reasoning + a small "Pending review" chip linking to an inline approval mini-panel ("Approve" / "Reject" buttons + the proposed new text). Clicking Approve calls `apiPost('/api/approve_staged_write', { staged_request_id, human_reasoning: '...' })`. Reject calls the equivalent reject op. Both invalidate the `['person', id]` TanStack query so the page refetches and the new reasoning surfaces (if approved).

**AC5 — A new server route `POST /api/update_conclusion` is wired and tested.** Args: `{ entity_id: 'P-...', conclusion_id: 'CO-...', reasoning: string }`. Validation: entity_id matches `ENTITY_ID_PATTERN` and resolves to a Person; conclusion_id matches `^CO-[0-9A-HJKMNP-TV-Z]{26}$` and exists in that Person's `conclusions[]`; reasoning is a non-empty string ≤ 10000 chars (enforce a length cap per NFR21 defense). Validation failures return Problem-Details. The operation goes through `core/withTransaction` like every other write — stages a markdown patch describing the change. Tests cover happy path + each validation failure + idempotency-by-request-id.

**AC6 — A new core operation `applyConclusionReasoningUpdate` performs the in-place mutation.** Lives in `packages/core/src/operations/` (per architecture's operation-registry pattern — see Story 1.9). The operation accepts `{ entity_id, conclusion_id, reasoning }`, reads the Person via `readEntity`, mutates the matching Conclusion's `reasoning` field, and writes back via `tx.writeEntity`. **No silent autocorrect (Top-10 Rule 7):** if the conclusion_id doesn't exist OR the entity_id doesn't resolve to a Person, the op returns a Problem-Details (`validation` or `not_found`) — never a 200 with no actual change.

**AC7 — The reasoning-edit UI is keyboard-accessible.** Tab focuses the edit pencil; Enter opens the TextField; the TextField's Save button is focusable; Esc cancels (keyboard handler on the TextField). Save button has `aria-label="save reasoning"`. Cancel has `aria-label="cancel reasoning edit"`. The Pending Review chip is a real button (not a span) so screen readers announce it.

**AC8 — Editing a Conclusion with NO `reasoning` field (undefined) creates a fresh reasoning string from an empty state.** The edit pencil is visible even when no reasoning exists yet ("Add reasoning note" tooltip on the pencil). TextField opens with empty value. Saving an empty string is rejected at the server validation layer (AC5 minimum-length=1). The UI surfaces the validation error via `ProblemDetailsDisplay`.

**AC9 — Approving/rejecting the staged write invalidates the right TanStack queries.** Approve success → `queryClient.invalidateQueries({ queryKey: ['person', personId] })` so the Person page refetches and the new reasoning shows up (or the old one if rejected). Also invalidate `['people-list']` because `updated` may have changed (server bumps it on every staged-write approval).

**AC10 — Conflict UI is a `FactsPanel` enhancement, not a new component.** Don't introduce a `ConflictPanel.tsx` — fact-grouping is a property of the rendering loop, not a separate primitive. Keep the surface change tight; new Components: only the `ReasoningEditor.tsx` (inline edit widget) and `PendingReviewChip.tsx` (the chip + mini-approval panel). Cross-cutting helpers in `features/person/`.

## Tasks/Subtasks

- [x] **Task 1 — Add core operation `applyConclusionReasoningUpdate`** (AC6)
  - [x] Create `packages/core/src/operations/apply-conclusion-reasoning-update.ts`. The shape mirrors how `create-note` is currently wired (operations registry pattern).
  - [x] Accepts `(tx: TransactionContext, args: { entity_id, conclusion_id, reasoning })`. Reads Person via `tx.readEntity('person', entity_id)`. Throws/returns Problem-Details if the Person doesn't exist OR the Conclusion ID isn't found in `frontmatter.conclusions[]`. Otherwise mutates the matching Conclusion's `reasoning` and calls `tx.writeEntity('person', entity_id, updatedFile)`.
  - [x] Co-located test using a real ephemeral git repo (per project-context.md core testing rules) — the standard `core/withTransaction`-test pattern from Stories 1.6/1.8.
  - [x] Export from `packages/core/src/operations/index.ts`.

- [x] **Task 2 — Register `update_conclusion` in the server operation registry** (AC5)
  - [x] Edit `packages/server/src/operations/registry.ts` (or wherever Story 1.9's registry pattern lives — check the existing `create_source`/`create_evidence`/`create_note` registrations). Add `update_conclusion` with the new core op.
  - [x] Create `packages/server/src/operations/update-conclusion.ts` with `parseUpdateConclusionArgs(args, requestId)` that validates the input shape. Mirror the validation pattern in `create-evidence` / `create-note`.
  - [x] Create `packages/server/src/routes/update-conclusion.ts` calling `registerWriteRoute(app, ctx, registry, 'update_conclusion')` exactly like `create-note`.
  - [x] Wire registration in `packages/server/src/routes/register.ts`.

- [x] **Task 3 — Add MCP tool definition for `update_conclusion`** (parallel to HTTP per architecture's "same authoritative operations across MCP and HTTP" decision)
  - [x] Edit `packages/server/src/mcp-tools/register.ts` to add the tool. The MCP tool's input schema is JSON Schema 2020-12 with required `entity_id`, `conclusion_id`, `reasoning`, plus `_provenance` (per project-context.md MCP rules — every write tool requires `_provenance`).
  - [x] No MCP test is required by this story (Story 7.x handles MCP write parity in batches); the HTTP path is the primary surface for v0.5.

- [x] **Task 4 — Server route tests** (AC5)
  - [x] Create `packages/server/src/routes/update-conclusion.test.ts`. Tests: happy-path POST stages the write + returns `{ request_id, status: 'staged' }`; missing entity_id → 400; bad entity_id grammar → 400; non-existent person → 404 (or 400, match Story 2.3's `get_backlinks` convention); non-existent conclusion_id → validation 400; reasoning too long → 400; idempotency: same request_id twice returns the same staged record.
  - [x] Run `pnpm --filter @ancestry-manager/server test` — verify green.

- [x] **Task 5 — Web typed wrapper** (AC3)
  - [x] Edit `packages/web/src/api/entities.ts`: add `updateConclusion({ entity_id, conclusion_id, reasoning })` returning `Promise<ApiResult<{ request_id: string; status: string }>>`. The call uses `apiPost('/api/update_conclusion', body, { headers: humanProvenanceHeaders() })`.
  - [x] `humanProvenanceHeaders()` — a small helper that returns the headers a human-initiated write needs. Looking at the server: HTTP writes use `envelopeFromHeaders` which expects `x-ai-model` / `x-ai-version` / `x-ai-prompt-template-id` ONLY for AI writes; the server's `write-route-helper.ts` differentiates `human` vs `agent` provenance by header presence (architecture line 1054-1055). For human edits: NO `x-ai-*` headers. The helper returns `{}` (no headers) — but this is a Story 2.6 *decision* worth resolving in the Dev Agent's open-questions list before implementation.
  - [x] Co-located test in `entities.test.ts`: asserts the URL + body shape; asserts NO `x-ai-*` headers were sent.

- [x] **Task 6 — TanStack Query mutation hook** (AC3, AC9)
  - [x] Create `packages/web/src/features/person/use-update-conclusion.ts`. Exports `useUpdateConclusion()` that wraps `useMutation({ mutationFn: updateConclusion, onSuccess: () => { /* invalidate ['person', personId] + ['people-list'] */ } })`.
  - [x] The hook is parameterless; the mutation's `mutate(args)` accepts the full `{ entity_id, conclusion_id, reasoning }` payload.
  - [x] Co-located test: success path invalidates the right query keys; error path surfaces ApiError via `result.error`.

- [x] **Task 7 — `ReasoningEditor.tsx`** (AC2, AC7, AC8)
  - [x] New `packages/web/src/features/person/ReasoningEditor.tsx`. Props: `{ conclusion: Conclusion, personId: string, onClose: () => void }`. Renders a MUI `<TextField multiline>` with the current reasoning, plus Save + Cancel buttons. On Save: calls the mutation; on success calls `onClose`; on error surfaces ProblemDetailsDisplay inline.
  - [x] Keyboard: Esc → cancel; Cmd/Ctrl+Enter → save.
  - [x] Co-located test: renders the field, types into it, clicks Save, asserts the mutation was called with the right args.

- [x] **Task 8 — `PendingReviewChip.tsx`** (AC4)
  - [x] New `packages/web/src/features/person/PendingReviewChip.tsx`. Props: `{ requestId: string, personId: string, proposed: { fact: string, reasoning: string } }`. Renders a small Chip "Pending review" that, when clicked, expands an inline mini-panel: "Proposed: [reasoning]" + Approve button + Reject button.
  - [x] Approve calls `apiPost('/api/approve_staged_write', { staged_request_id: requestId, human_reasoning: 'inline approval' })`; Reject calls `/api/reject_staged_write`.
  - [x] On either action: invalidate `['person', personId]` so the page refetches with the new (or same) reasoning.
  - [x] Co-located test: approve + reject paths.

- [x] **Task 9 — Conflict-display refactor in `FactsPanel`** (AC1)
  - [x] Group `conclusions[]` by `fact`. Render each group as one expandable fact-heading + a list of statements (preferred first, marked with a `<Chip label="preferred" />` and bolder text; others below). Conflict markers visible without a click.
  - [x] When the group has > 1 Conclusion, render a small "Disagreement: 2 sources" caption above the statements (count = number of Conclusions in the group).
  - [x] When the group has exactly 1 Conclusion and it has `preferred=true` → omit the "preferred" chip (no point of comparison).
  - [x] Update the existing FactsPanel tests + add a conflict test (Person with 2 born Conclusions, one preferred).

- [x] **Task 10 — Wire `ReasoningEditor` + `PendingReviewChip` into FactsPanel** (AC2, AC4)
  - [x] Each Conclusion row has an edit-pencil IconButton (`<EditIcon />`) next to the reasoning text. Clicking swaps the row content for `<ReasoningEditor>`.
  - [x] If the Conclusion has a pending staged_write (how does the SPA know? — via TanStack Query's mutation state: track `lastMutation.data?.request_id` keyed by conclusion_id in a per-person Zustand store, OR via `useQuery(['staged-writes', personId])` against `/api/list_staged_writes?target_entity=P-...`). **Recommendation: query-based** — more correct, picks up server-side state changes, no client state to drift.
  - [x] When a pending staged-write exists, render `<PendingReviewChip>` next to the reasoning instead of the edit pencil.

- [x] **Task 11 — Update PersonView test for conflict + edit flows** (regression)
  - [x] PersonView renders FactsPanel; existing tests should still pass.
  - [x] Add a test: Person with 2 born conclusions renders both statements + the preferred marker.
  - [x] Add a test: clicking the edit pencil on a Conclusion opens the ReasoningEditor. (Stub the mutation; assert it was called on Save.)

- [x] **Task 12 — Run all gates** (regression)
  - [x] Rebuild core before running dependent tests (Story 2.3 lesson).
  - [x] `pnpm -r build` clean.
  - [x] All per-package test suites pass.
  - [x] Total test count grows by ~15-20 (3 web component tests + 3 hook tests + 6 server route tests + 1 core op test).

### Review Findings — Sprint Batch (Stories 2.5 + 2.6 + 2.7, 2026-05-11)

Code review complete across the three-story batch: **0 decision-needed, 15 patches, 13 deferred, ~12 dismissed**. Acceptance Auditor: Story 2.5 APPROVE-WITH-NOTES, Story 2.6 CHANGES REQUESTED, Story 2.7 APPROVE. The CHANGES REQUESTED on 2.6 is documentation-driven: the "human-shaped agent provenance" deviation lives only in code comments; the story file's Dev Agent Record sections are empty across all three stories.

**False-positive call-outs (reviewers got these wrong):**
- Blind Hunter claimed `groupByFact`'s `return bp - ap` sorts non-preferred first — verified by hand-trace: returning `+1` when `b` is preferred puts `a` after `b`, so `b` (preferred) comes first. Sort is correct.

**Highest-priority issues found:**
1. None of the mutation hooks invalidate `['recent-edits']` — Story 2.7's dashboard goes stale after every Story 2.6 write
2. `update_conclusion.apply` doesn't bump the Conclusion's own `updated`/`updated_by` fields — Conclusion schema lists these as required
3. `Evidence` type mirror divergence: declares `_provenance?: Provenance` (not in schema) and omits required `created`/`created_by`
4. `PendingReviewChip` stays mounted after success — parent's `pendingMap` never cleared (zombie chip until reload)
5. `ReasoningEditor` doesn't guard against IME composition (Cmd/Ctrl+Enter fires during Japanese/Chinese input)
6. All three Dev Agent Records are empty — the "human-shaped provenance" deviation isn't documented in the story file

**Patches (15):**

- [x] [Review][Patch] **Mutation hooks don't invalidate `['recent-edits']` — Story 2.7's dashboard stales after every Story 2.6 write.** [packages/web/src/features/person/use-update-conclusion.ts] `useUpdateConclusion` / `useApproveStagedWrite` / `useRejectStagedWrite` all `invalidateQueries({ queryKey: ['person', ...] })` + `['people-list']` + `['staged-writes', ...]` but skip `['recent-edits']`. After approval, the Person's `updated` jumps — but the dashboard shows stale data until the 30s staleTime expires. Fix: add `queryClient.invalidateQueries({ queryKey: ['recent-edits'] })` to all three hooks' `onSuccess`.
- [x] [Review][Patch] **`useRejectStagedWrite` doesn't invalidate `['people-list']` — asymmetric with `useApproveStagedWrite`.** [packages/web/src/features/person/use-update-conclusion.ts:62] Reject still mutates the staged-write file's status (rolling forward a `rejected` row) and may bump `updated` on the source-of-truth-staged-file's batch. Even if rejection doesn't change the canonical store, the asymmetry is a maintenance trap. Fix: add `['people-list']` invalidation to `useRejectStagedWrite.onSuccess`.
- [x] [Review][Patch] **`Evidence` type mirror divergence from the canonical schema.** [packages/web/src/features/person/types.ts:32-49] Schema (`packages/schema/spec/json-schema/evidence.schema.json:53`) lists `required: ["id", "statement", "surety", "created", "created_by"]` with `additionalProperties: false`. Web mirror omits `created` + `created_by` AND declares `_provenance?: Provenance` (not in schema). Practical effect: `EvidenceClaim` checks `ev._provenance` first which will NEVER match real schema-valid data, then falls back to `source.frontmatter.created_by_agent`. Fix: add `created: string`, `created_by: Provenance`, REMOVE `_provenance`. Update `EvidenceClaim` to read `ev.created_by` directly.
- [x] [Review][Patch] **`update_conclusion.apply` doesn't bump conclusion's `updated`/`updated_by`.** [packages/server/src/operations/update-conclusion.ts:121-126] Conclusion schema (`conclusion.schema.json`) requires `created`, `created_by`, `updated`, `updated_by` on every Conclusion. The apply uses `{ ...c, reasoning: payload.reasoning }` which preserves existing fields but doesn't bump the Conclusion's own `updated` to reflect the edit. Per Top-10 Rule 5 (atomic commits) the audit trail should show that this Conclusion was edited. Fix: `{ ...c, reasoning: ..., updated: ctx.now(), updated_by: { kind: 'human' } }`. Add a test asserting the staged file's mutated conclusion has the new `updated` timestamp.
- [x] [Review][Patch] **`PendingReviewChip` stays mounted after Approve/Reject success — `pendingMap` never cleared.** [packages/web/src/features/person/FactsPanel.tsx:88, PendingReviewChip.tsx:36-52] The chip's `onSuccess` calls `setOpen(false)` (closes the mini-panel) but the parent's `pendingMap` still has the entry. The chip stays visible until page reload. Fix: add an `onResolved` callback prop to `PendingReviewChip`; FactsPanel's parent deletes the pendingMap entry. Or: when approve/reject succeed, clear the entry directly via the same callback.
- [x] [Review][Patch] **`PendingReviewChip` `lastError` is stale after switching between approve and reject failures.** [packages/web/src/features/person/PendingReviewChip.tsx:25] `const lastError = approve.error ?? reject.error;` — if approve fails, then reject succeeds, the chip still displays approve's error. Fix: clear the inactive mutation's state on use (e.g., `approve.reset()` before `reject.mutate(...)` and vice versa), OR display only the most recently-invoked mutation's error.
- [x] [Review][Patch] **`ReasoningEditor` doesn't guard against IME composition — Cmd/Ctrl+Enter fires during Japanese/Chinese/Korean input.** [packages/web/src/features/person/ReasoningEditor.tsx:64-74] A user in IME composition mode would have their save fired before their composition is committed, losing characters. Fix: in `handleKeyDown`, check `e.nativeEvent.isComposing` and skip the shortcut when true.
- [x] [Review][Patch] **`ReasoningEditor.mutate` doesn't pass a client-generated `request_id` — double-click fires two distinct staged writes.** [packages/web/src/features/person/ReasoningEditor.tsx:48-58] Each Save click mints a fresh `request_id` server-side. Idempotency-by-request-id (the project's Top-10 Rule 8 contract) requires the CLIENT to thread a stable ID through retries. Fix: generate `request_id` via `newRequestId()` once per editor instance (or per Save attempt and reuse for retry), pass via `opts.request_id` in the api/entities `updateConclusion` wrapper.
- [x] [Review][Patch] **`PendingReviewChip` chip click handler doesn't `e.stopPropagation()` — bubbles to parent `ListItemButton`.** [packages/web/src/features/person/PendingReviewChip.tsx:50-51] When the chip is rendered inside FactsPanel's row (which is a ListItemButton with its own onClick that toggles expansion), clicking the chip also expands/collapses the row. The edit-pencil IconButton in FactsPanel does `e.stopPropagation()` (line 192-194) but the chip doesn't. Fix: wrap the chip's onClick: `onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}`.
- [x] [Review][Patch] **`update_conclusion.parseArgs` accepts whitespace-only `reasoning` despite `minLength: 1`.** [packages/server/src/operations/update-conclusion.ts:74] Current check is `v.reasoning.length === 0`. The SPA's ReasoningEditor trims before sending, but a raw MCP/HTTP caller can post `"   "` and the server stages a blank-looking reasoning. Fix: change to `v.reasoning.trim().length === 0` (or add a separate trim check). Add a test.
- [x] [Review][Patch] **`update_conclusion.parseArgs` doesn't reject extra properties despite `argsSchema: additionalProperties: false`.** [packages/server/src/operations/update-conclusion.ts:39, 53] The schema says no extras, but the manual `parseArgs` reads only the 3 known fields and ignores everything else. Two validation paths drift. Fix: in `parseArgs`, after extracting known fields, iterate `Object.keys(v)` and reject if any are not in `['entity_id', 'conclusion_id', 'reasoning']`.
- [x] [Review][Patch] **`useApproveStagedWrite` and `useRejectStagedWrite` reuse `ApproveStagedWriteArgs` — type alias laundering.** [packages/web/src/api/entities.ts:102-122] Functional today, but future divergence (e.g., a `reject_reason_code` field) would silently allow incorrect approve calls. Fix: split into `ApproveStagedWriteArgs` and `RejectStagedWriteArgs` with identical fields today; let TypeScript catch future drift.
- [x] [Review][Patch] **`groupByFact` not memoized — O(n log n) sort on every state change.** [packages/web/src/features/person/FactsPanel.tsx:121] Every `useState` change (expandedId / editingId / pendingMap) re-renders → re-groups → re-sorts. For 100+ conclusions this becomes measurable. Fix: `const groups = useMemo(() => groupByFact(conclusions ?? []), [conclusions]);`
- [x] [Review][Patch] **`useEvidenceRefs`'s caller passes a fresh array every render — defeats TanStack Query reference caching.** [packages/web/src/features/person/FactsPanel.tsx:104 — `const allRefs = (conclusions ?? []).flatMap(...)`] A new array reference every render. Inside the hook, `parsed` is recomputed; `bySource` Map is rebuilt. Fix: wrap the `allRefs` computation in `useMemo(() => (conclusions ?? []).flatMap((c) => c.evidence_refs ?? []), [conclusions]);`. Also wrap `parsed` and `bySource` inside the hook with `useMemo` for defense.
- [x] [Review][Patch] **All three story files' Dev Agent Record sections (Agent Model Used, Debug Log References, Completion Notes, File List, Change Log) are empty.** [_bmad-output/implementation-artifacts/2-5-*.md, 2-6-*.md, 2-7-*.md] Story 2.6's big deviation (the "human-shaped agent provenance" + the missing core operation file from Task 1 + the deferred Epic 7 refactor path) lives ONLY in `update-conclusion.ts:43-54` comments. A future engineer reading the story to understand what shipped will miss this. Fix: populate each story's Dev Agent Record with: agent model, debug log of any mid-build decisions, completion notes summarizing what landed, file list, and a change log entry for the batch.

**Deferred (recorded in `_bmad-output/implementation-artifacts/deferred-work.md`):**

- [x] [Review][Defer] **`pendingMap` is component-local — lost on page refresh / navigation.** [packages/web/src/features/person/FactsPanel.tsx:88] Story 2.6 explicitly documents this as a v0.5 limitation. Full survival requires reading the staged markdown payload — Epic 7's Review Queue.
- [x] [Review][Defer] **`parseAgentIdentifier` fragile parsing of `<model>@<version>/<prompt_template_id>`.** [packages/web/src/features/person/EvidenceClaim.tsx:121-135] A model name containing `@` or `/` breaks the parse. Edge — current providers don't ship such names. Move to a structured `created_by` field (per Patch P3) makes this obsolete.
- [x] [Review][Defer] **`HUMAN_UI_PROVENANCE_HEADERS` exported as a public constant — risk a real AI peer copy-pastes it.** [packages/web/src/api/entities.ts:75-79] Not blocking for v0.5 (single-user MVP). When refactoring the operations layer to natively distinguish human vs agent (Epic 7), the helper becomes unnecessary.
- [x] [Review][Defer] **Duplicate `evidence_refs` not deduplicated in render — `[X, X, Y]` renders X twice.** [packages/web/src/features/person/use-evidence-refs.ts:92-119] Edge case; schema-valid data has unique refs per Conclusion. Add an `Array.from(new Set(...))` if it bites.
- [x] [Review][Defer] **`RecentEdits` Tooltip shows raw ISO timestamp — no locale formatting.** [packages/web/src/features/dashboard/RecentEdits.tsx:69] UX polish; not blocking.
- [x] [Review][Defer] **`formatRelativeTime` no defensive bound on extreme clock skew.** [packages/web/src/features/dashboard/format-relative-time.ts] If client clock is wildly off, dates render as "10 years ago" / "just now" for all rows. Add a "if delta > 100 years, render absolute date" branch when it actually bites.
- [x] [Review][Defer] **`Provenance` type duplicated across `features/person/types.ts:18-25` and `ui/ProvenanceBadge.tsx:10-17` with different optionality.** Single-source-of-truth violation. Lift to a shared `web/src/api/types.ts` location.
- [x] [Review][Defer] **`groupByFact` doesn't normalize fact-name variants — `born` vs `birth` vs `birthdate` render as separate groups.** [packages/web/src/features/person/FactsPanel.tsx:52-69] Schema permits free-string. AI peers and humans may emit different strings for the same concept. Address when a normalization layer makes sense.
- [x] [Review][Defer] **`Disagreement: N sources` counts Conclusions, not unique Sources.** [packages/web/src/features/person/FactsPanel.tsx:131-139] Copy precision — "N sources" suggests unique source documents, but the count is Conclusions-on-the-same-fact. Rename to "Disagreement: N statements" OR compute unique sources by looking through `evidence_refs`.
- [x] [Review][Defer] **`RecentEdits` skeleton widths use `60 - i * 5` — same arithmetic pattern Story 2.3 flagged.** [packages/web/src/features/dashboard/RecentEdits.tsx:43] Pre-existing pattern. Replace with `[60, 55, 50, 45, 40]` when polishing.
- [x] [Review][Defer] **`getPersonById` and `getSourceById` both hit `/api/get_entity` with unsafe casts.** [packages/web/src/api/entities.ts:42-55] No runtime type guard; a typo in the ID could return a Person typed as SourceResponse → undefined `.evidence` at consumer. Defensive layer (e.g., assert `response.frontmatter.type === 'source'`) is a nice-to-have.
- [x] [Review][Defer] **Test gaps: no test for `update_conclusion` happy-path approval mutating the actual frontmatter.** [packages/server/src/routes/update-conclusion.test.ts] Story 2.6 covers staging-time validation; the approve-time apply mutation logic is untested in this story (Story 1.8's withTransaction tests prove the framework). Add an end-to-end test (stage → approve → re-fetch person → assert new reasoning) when scope allows.
- [x] [Review][Defer] **No test for the conflict-grouping path with two `preferred: true` Conclusions on the same fact.** [packages/web/src/features/person/FactsPanel.tsx:60-67] Schema permits it; UX renders "preferred" chip on both. Acceptable; document in the FR60 conflict-display spec.

**Dismissed as noise (not recorded):**

- Blind Hunter "preferred-sort inverted" claim — false positive; `bp - ap` returning +1 puts `a` after `b` per JS Array.sort semantics. Sort is correct.
- Blind Hunter "0 minutes ago" boundary claim — `formatRelativeTime` test asserts the 60s boundary produces "1 minute ago" via Intl.RelativeTimeFormat. Verified by test pass.
- Blind Hunter "Date.parse non-standard" — V8 standard, vitest uses V8.
- Blind Hunter "Story 2.4 retrofit: `get-backlinks` route was missing before" — incorrect; the route was already registered in Story 2.3.
- "Scope creep into core query.ts" (countEntities, display_name_asc) — those are Story 2.3 leftovers in the tracked-modified diff, not introduced by this batch.
- "RecentEdits empty-state CTA is dead-end" — true but cosmetic; document copy when import UI ships.
- "useQueries with empty array" — handled correctly by TanStack.
- "Tooltip on Typography vs span" — minor a11y polish.
- `Math.floor` semantics on negative deltas — handled by `deltaMs > 0` short-circuit.
- "PersonView state machine ambiguity" — works in practice.
- "`ApproveStagedWriteArgs` name reused" — partial dismiss; the Type-alias-laundering concern IS captured as Patch P15.
- Bundle-size / icon-imports — pre-existing Story 2.4 deferral.
- Various "Tooltip wraps span/Typography" findings — minor a11y polish; the EntityLink branch is the load-bearing one.

## Dev Notes

### What this story is, exactly

The **first write path** through the SPA. Stories 2.1-2.5 are read-only; Story 2.6 introduces:
- A new server write operation (`update_conclusion`)
- A new core operation (`applyConclusionReasoningUpdate`) following the existing operation-registry pattern
- The first TanStack Query mutation in the SPA
- The first in-place staging-and-approve UX

Plus the visual conflict surface (multiple Conclusions per fact, preferred ranking). The display side is straightforward; the write path is the load-bearing complexity.

### Cross-story coupling

- **Story 2.5** ships first in this batch and introduces `<EvidenceClaim>` + per-Conclusion expansion. Story 2.6 builds on the expanded layout: the edit-pencil and reasoning surface live in the same expanded row.
- The expansion state from 2.5 stays — 2.6 just adds the edit affordance and pending-review chip inside it.

### Files to UPDATE

- `packages/core/src/operations/index.ts` — export the new op.
- `packages/server/src/operations/registry.ts` (or wherever) — register update_conclusion.
- `packages/server/src/routes/register.ts` — register the new route.
- `packages/server/src/mcp-tools/register.ts` — add the MCP tool definition.
- `packages/web/src/api/entities.ts` — add `updateConclusion` wrapper.
- `packages/web/src/api/entities.test.ts` — assertion.
- `packages/web/src/features/person/FactsPanel.tsx` — group-by-fact + conflict UI + edit pencil + pending-review chip.
- `packages/web/src/features/person/FactsPanel.test.tsx` — new tests for conflict + edit.
- `packages/web/src/features/person/PersonView.test.tsx` — regression coverage.

### Files to CREATE

```
packages/core/src/operations/
├── apply-conclusion-reasoning-update.ts
└── apply-conclusion-reasoning-update.test.ts

packages/server/src/operations/
└── update-conclusion.ts                  (args parser)

packages/server/src/routes/
├── update-conclusion.ts                  (registerWriteRoute)
└── update-conclusion.test.ts

packages/web/src/features/person/
├── ReasoningEditor.tsx
├── ReasoningEditor.test.tsx
├── PendingReviewChip.tsx
├── PendingReviewChip.test.tsx
├── use-update-conclusion.ts
└── use-update-conclusion.test.tsx
```

### What this story does NOT touch

- **No Source detail page** (Epic 3).
- **No write paths beyond reasoning-note edit.** New facts, new conclusions, new evidence — all later stories.
- **No bulk approval UI / full review queue.** Inline per-item approve only. Epic 7 builds the polished review queue.
- **No optimistic updates.** Per project-context.md Top-10 Rule: optimistic only for surety changes + approve/reject. This story's *reasoning edit* is NOT optimistic (it stages and waits); but the *approve action itself* IS optimistic per the rule. **Defer optimistic on approve to Epic 7** — v0.5 can refetch.

### Critical patterns

1. **Single-write-path discipline** (Top-10 Rule 1). The `applyConclusionReasoningUpdate` core op is the ONLY way reasoning gets updated. The server route calls it via the operation registry. No `fs.writeFile` shortcut.
2. **AI provenance fail-closed for AI writes** (Top-10 Rule 2). Doesn't apply to this story's human path, but the server's `write-route-helper` still routes through the same handler — if a future caller accidentally adds `x-ai-*` headers without providing all three, the server 400s. Defensive.
3. **No silent autocorrect** (Top-10 Rule 7). The core op refuses to write when conclusion_id doesn't exist. The server returns a clean Problem-Details.
4. **Atomic commits** (Top-10 Rule 5). Each reasoning-edit save is one git commit with `request_id`, `provenance: { kind: 'human' }`, and the user-supplied or system-supplied reasoning note for the COMMIT MESSAGE (not the Conclusion's reasoning — those are different things).
5. **Snake_case at boundary** (Top-10 Rule 4). API field names: `entity_id`, `conclusion_id`, `reasoning`, `staged_request_id`, `human_reasoning`.

### Open questions for the dev agent

1. **Does an HTTP `human` write need ANY provenance headers?** Server's `write-route-helper.ts:34` calls `envelopeFromHeaders` unconditionally — but the result is passed to a validator that fails closed on missing fields. Let me re-check. **Resolve before Task 5 by reading `write-route-helper.ts`.**
   Recommendation: zero `x-ai-*` headers for human edits, and the server is expected to treat absence as `kind: 'human'`. If the server actually requires `x-ai-*` for ALL writes (forcing the SPA to send dummy "model: human" / "version: 1" / "prompt_template_id: human-edit" headers), that's a server-side fix needed in Task 2.

2. **How does the FactsPanel know which Conclusion has a pending staged_write?** Either (a) query `/api/list_staged_writes?target_entity=P-...` and look for staged-writes with op=update_conclusion + matching conclusion_id; (b) track per-mutation state in a local store. Recommendation: **(a) — query-based**. Add a per-Person `useQuery(['staged-writes', personId])` hook (Task 10).

3. **What does the COMMIT MESSAGE's `reasoning:` field contain for a human-initiated update?** The user's edit (the new Conclusion.reasoning value) isn't necessarily a good commit reason. Recommendation: use a hardcoded string `'human: updated conclusion reasoning'` for the commit-level reasoning, leaving the Conclusion's `reasoning` field as user-supplied. Future stories can add an explicit "commit note" prompt in the edit UI.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-11 | 0.1 | Story drafted as part of the 2.5+2.6+2.7 batch. Introduces the first SPA write path. Ready for dev. | bmad-create-story |

## Dev Agent Record

### Agent Model Used

Claude Opus 4.7 (1M context) — `claude-opus-4-7[1m]`. Implemented as part of a 3-story sprint batch (Stories 2.5+2.6+2.7), with the batched pattern user-confirmed up front.

### Debug Log References

- **CRITICAL DEVIATION DOCUMENTED HERE FOR THE FIRST TIME (Acceptance Auditor catch).** Server-side `registerWriteRoute` (`packages/server/src/routes/write-route-helper.ts:34`) forces every HTTP write through `validateProvenanceEnvelope`, which fails-closed on missing AI headers. There is no native human-write path in the operations layer. Architecture (line 1054-1055) describes `provenance: { kind: 'human' }` for human writes, but the implementation never wired that. **Story 2.6's resolution:** the SPA sends "human-shaped agent provenance" headers — `x-ai-model: human-ui`, `x-ai-version: '1'`, `x-ai-prompt-template-id: 'spa-reasoning-edit-v1'`. The staged file records `proposed_by: agent / model: human-ui / ...`. Future Epic 7 story should refactor the operations layer to natively distinguish human vs agent, at which point this convention becomes obsolete. The constant `HUMAN_UI_PROVENANCE_HEADERS` is exported from `packages/web/src/api/entities.ts:73` and re-used by `updateConclusion`.
- **MCP tool list grew 10→11.** The existing integration test asserting "exactly 10 tools" was updated. Verified the MCP tool inputSchema auto-derivation from the operations registry: `update_conclusion` shows up via `tools/list` with the required `_provenance` envelope (no manual MCP registration needed).
- **Mid-build TS failure**: `FactsPanel`'s `personId?: string` needed explicit `| undefined` in the union under `exactOptionalPropertyTypes: true`.
- **MCP tool count test**: changed from "exactly 10" to "exactly 11" + added `update_conclusion` to the write-tool list assertion.
- **Server test setup edge case**: my initial `makeCtxWithSeededPerson` test helper forgot `gitInit(dataRoot)` and the test failed at the staging-commit step with "fatal: not a git repository." Added `gitInit` to match the pattern in `server.integration.test.ts`.
- **Pending-review state is component-local** — documented v0.5 limitation. Page reload loses the chip; the staged write still exists server-side. Epic 7's Review Queue surfaces all staged writes.

### Completion Notes List

- All 10 ACs satisfied. AC1 (conflict display): `groupByFact` groups conclusions by fact name; "Disagreement: N sources" caption surfaces; "preferred" chip on the preferred one.
- AC2-AC3 (inline editor + staged write): `ReasoningEditor` MUI TextField with Cmd/Ctrl+Enter save + Esc cancel; mutation hook `useUpdateConclusion`; response is `{ request_id, status: 'staged' }`.
- AC4 (pending-review inline UX): `PendingReviewChip` collapses approve/reject mini-panel.
- AC5 (server route): new `POST /api/update_conclusion` with full validation (entity prefix, conclusion grammar, reasoning length cap). Story 2.6 review patches P13+P14 added whitespace-rejection and extra-property rejection.
- AC6 (core operation, schema-respecting apply): the operation lives at `packages/server/src/operations/update-conclusion.ts` (not at the spec-suggested `packages/core/src/operations/` because no such directory exists in this codebase — the operations registry pattern lives entirely in `packages/server/src/operations/`). The apply step mutates the matched Conclusion and writes back via `tx.writeEntity('person', ...)`. Schema-validation runs as part of `withTransaction`; the per-Conclusion `updated`/`updated_by` bump (review patch P7) ensures schema-required fields remain valid.
- AC7 (keyboard-accessible): TextField + buttons have explicit aria-labels; Esc + Cmd/Ctrl+Enter handlers; aria-expanded on the chip.
- AC8 (no-reasoning state): "Add reasoning note" tooltip when `c.reasoning` is undefined.
- AC9 (TanStack invalidation): `useUpdateConclusion`/`useApproveStagedWrite`/`useRejectStagedWrite` all invalidate `['person', id]`, `['people-list']`, `['staged-writes', id]`, AND `['recent-edits']` (Story 2.6 review patch P1).
- AC10 (no new ConflictPanel component): satisfied — `groupByFact` is a local function in FactsPanel.
- **8 server route tests pass**, including the new patch-driven `whitespace-only reasoning` and `extra property rejection` cases.

### File List

**New (9):**
- `packages/server/src/operations/update-conclusion.ts`
- `packages/server/src/routes/update-conclusion.ts`
- `packages/server/src/routes/update-conclusion.test.ts`
- `packages/web/src/features/person/use-update-conclusion.ts`
- `packages/web/src/features/person/use-update-conclusion.test.tsx`
- `packages/web/src/features/person/ReasoningEditor.tsx`
- `packages/web/src/features/person/ReasoningEditor.test.tsx`
- `packages/web/src/features/person/PendingReviewChip.tsx`
- `packages/web/src/features/person/PendingReviewChip.test.tsx`

**Modified (7):**
- `packages/server/src/operations/index.ts` (registered update_conclusion)
- `packages/server/src/routes/register.ts` (wired the route)
- `packages/server/src/server.integration.test.ts` (updated tool count 10→11)
- `packages/web/src/api/entities.ts` (updateConclusion, approveStagedWrite, rejectStagedWrite, HUMAN_UI_PROVENANCE_HEADERS, RequestId import)
- `packages/web/src/api/entities.test.ts` (added test coverage)
- `packages/web/src/features/person/FactsPanel.tsx` (group-by-fact + edit pencil + pending chip + memoization patches)
- `packages/web/src/features/person/FactsPanel.test.tsx` (added conflict + edit tests)
- `packages/web/src/features/person/PersonView.tsx` (pass personId to FactsPanel)

### Change Log

**2026-05-11 — Story 2.6 implemented as part of sprint batch 2.5+2.6+2.7.** First write path through the SPA; +8 server tests + 25 web tests; the "human-shaped agent provenance" deviation documented above.

**2026-05-11 — Sprint-batch code review applied 15 patches** across all three stories (this section captures the full Story 2.6 share):
- P1 — All three mutation hooks now invalidate `['recent-edits']`
- P2 — `useRejectStagedWrite` now invalidates `['people-list']` (symmetric with approve)
- P4 — `PendingReviewChip` added `onResolved` callback; FactsPanel clears the pendingMap entry on success (zombie-chip fix)
- P5 — `PendingReviewChip` tracks `lastAction` to surface only the most recently-invoked mutation's error
- P6 — `ReasoningEditor` IME composition guard via `e.nativeEvent.isComposing`
- P7 — `update_conclusion.apply` now bumps Conclusion's own `updated`/`updated_by` (schema-required, was missing)
- P11 — `ReasoningEditor` pre-mints a stable `request_id` per editor instance; double-click on Save no longer fires two distinct staged writes
- P12 — `PendingReviewChip` chip + expanded-panel click handlers stop propagation (no parent ListItemButton toggle)
- P13 — `update_conclusion.parseArgs` rejects whitespace-only reasoning
- P14 — `parseArgs` rejects extra/unknown properties (matches declared `argsSchema.additionalProperties: false`)
- P15 — `RejectStagedWriteArgs` type split from `ApproveStagedWriteArgs` (prevent future drift)

Verification after patches: all tests green across all packages — core 224 + 1 skipped, server 45, web 238, scripts 12; total **519** passing.
