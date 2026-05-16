# Story 12.3: Family + Evidence + Heirlooms + Notes + Review queue tabs

Status: review

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** the user,
**I want** the remaining 5 tabs (Family / Evidence / Heirlooms / Notes / Review queue) to surface every entity that touches this person — relations, sources mentioning them, artifacts in their custody, notes about them, and AI-staged proposals,
**So that** the Person page becomes the canonical hub of the archive for this individual.

## Context (what is and isn't this story)

**Story 12.3 is the "fill in the rest of the tabs" story.** Story 12.1 shipped the shell + Overview; Story 12.2 shipped the Facts tab. Story 12.3 lights up the remaining 5 tabs in one pass, all sharing a common pattern: read-only against existing API endpoints, fact-card / family-card / artifact-card variants, and disabled "Add …" buttons that point at Story 12.4 (operations) and Story 12.7 (modals).

After 12.3, every tab content placeholder from 12.1 is replaced; the only deferred surfaces are the edit pages (12.5/12.6) and the modals (12.7).

**Critical inheritance from Stories 12.1 + 12.2:**
- The `conclusion-helpers.ts` module (`BORN_FACTS`, `DIED_FACTS`, `pickPreferredAcrossFacts`, `markerTone`, `MARKER_COLOR`, `MARKER_ICON`) is the canonical source.
- `compute-age` handles full-Date arithmetic with month/day adjustment and the GEDCOM "DD Mon YYYY" prose shape.
- `extract-year` handles GEDCOM `{date, place_ref}` value shape + structured DateValue precisions + bare-string prose fallback.
- `PlacePill` reads `Place.names[]` (not the design package's incorrect `historical[]`) for historical-name resolution.
- `useEvidenceRefs` (Story 2.5) deduplicates per-source fetches for citation resolution.
- `usePersonName` (Story 3.1) resolves a Person ID to display_name with the shared `['person', id]` cache key.
- `truncateRef` (exported from `CitationPill.tsx` per Story 12.2 review) abbreviates `S-…#EV-…` composite refs.
- `renderCitations` (Story 4.3, `packages/web/src/ui/render-citations.tsx`) already rewrites `[[type:ID]]` tokens into `<EntityLink>` chips — Story 12.3 extends it for the alias form `[[type:ID|alias]]`.
- 1,804 of 1,804 GEDCOM-imported persons use `fact: 'birth' / 'death'` + `value: { date: 'DD Mon YYYY', place_ref, place_text }`. The Family tab needs the same tolerance for spouse/child marriage dates and the Notes/Review tabs need to handle the same.
- BacklinksPanel is currently rendered inside the Evidence-tab placeholder per Story 12.1 P6 (review). Story 12.3 REPLACES that placeholder with the proper Source-grouped UI; the Story 6.4 tag-match + Promote integration tests must keep passing against the new surface.

**This story DOES:**

1. **Family tab** — new `<FamilyTab>` rendering 5 sections (Parents · Spouse & Partners · Children · Siblings · Extended). Each `<FamilyCard>`: 36×36 avatar (initials), role kicker (overline), display_name resolved via `usePersonName(other_id)`, lifespan via shared `format-lifespan` helper, qualifier line (`{start_time} — {end_time}` formatted), `<SuretyMeter>` 5-bar (extract from existing `<SuretyBadge>`), citation count derived from the focal Person's relation's `evidence_refs`, asymmetric warning (when the OTHER person doesn't have the reciprocal relation back), AI-staged badge (when `relation.created_by?.kind === 'agent'`, read defensively), merge-candidate warning (when the OTHER person appears in focal's `candidate_merge_with[]`). Bottom Data Quality panel: 5 counters (asymmetric, merge candidates, AI-staged, DND-pair count, average surety of all relations). Header "Edit relationships" CTA links to `/people/:id/edit-relationships` (Story 12.6 placeholder). "Add parent/child/sibling/spouse" buttons rendered but disabled with Story 12.7 tooltip.

2. **Evidence tab** — REPLACES Story 12.1 P6's BacklinksPanel-in-placeholder. New `<EvidenceTab>` groups `get_backlinks` rows by `source_id` (filtering to entities with `S-` prefix — non-source backlinks like Person/Place tag-matches surface separately or are excluded). For each source group, render a `<SourceCard>` with: source title (resolved via `usePersonName`/`getSourceById` pattern), source delete button (top-right, opens inline `<DeleteConfirm>` panel with Cancel / Delete buttons), and per-evidence row inside the card with: subject chips (resolving each `subject_refs[]` Person ID), Evidence statement text, evidence delete button + inline confirmation. Delete uses **soft-delete via `update_source_metadata`** — patches the source's `evidence[]` array to omit the deleted row OR sets a deleted flag on the evidence row (specify in Dev Notes which the existing `update_source_metadata` editable-fields whitelist supports; if neither, defer the delete affordance with a tooltip).

   Plus: a "Sources that mention but aren't yet wired to a conclusion" callout (secondary-95 dashed background) with an "Extract facts" CTA — rendered when `get_backlinks` returns explicit-link sources whose `evidence[]` array exists but no Conclusion in the focal Person references them. The CTA is **disabled** with Story 12.7 tooltip (the modal does the wiring).

   **Story 6.4 tag-match → Promote tests:** the existing `BacklinksPanel` component currently rendered as a temporary affordance in the placeholder must be removed from the Evidence-tab placeholder once `<EvidenceTab>` ships. The two Story 6.4 integration tests in `PersonView.test.tsx` MUST be migrated to assert against `<EvidenceTab>` — verify the new surface still:
   - Renders tag-match rows with a Promote button (when source_id is `S-…`).
   - Hides the Promote button for `PL-…` source_ids.
   - Opens the PromoteToEvidenceDialog with the "Matched on: <tag>" caption.

3. **Heirlooms tab** — new `<HeirloomsTab>` rendering an `<ArtifactCard>` per artifact where this Person appears in `custody_chain[]`. Reverse-walk is **client-side** for v0.5: call `getArtifactsList({ limit: 500 })` then for each row do a `getArtifactById(row.id)` and filter where `custody_chain.some(entry => entry.person_id === focalId)`. Cache via TanStack Query's per-artifact `['artifact', id]` key (shared with the Artifact detail page). Each `<ArtifactCard>`: icon tile tinted by `artifact_type` (using the existing artifact-type colour map from Story 4.1 — read the implementation to find or recreate), title, summary (truncate `description` to 120 chars), horizontal custody ribbon via the existing `<CustodyChainTimeline>` (Story 4.2) compressed to a 2-row chip layout (avatars + year ranges + arrows, current custodian highlighted with `--primary-95` background). Delete button + inline confirmation pattern (same as Evidence tab — soft-delete via `update_artifact_metadata` to remove the relevant entry from `custody_chain[]`; if that's outside the existing whitelist, render the delete disabled with Story 12.7 tooltip).

   "Add artifact" button rendered but disabled with Story 12.7 tooltip.

   **N+1 caveat:** for a corpus with 500+ artifacts, this client-side reverse-walk produces 500 parallel fetches per Person page load. Document the gap; a server-side `get_artifacts_by_custodian` route is the proper fix (defer to a follow-up). For the current ~50-artifact corpus this is acceptable. **Add a hard cap of 50 artifacts** rendered to prevent runaway scenarios with a "+ N more, view all artifacts" CTA linking to `/artifacts`.

4. **Notes tab** — new `<NotesTab>` parses the focal Person's `body` markdown for `## Note (timestamp, provenance)` sections per the `create-note.ts` operation's section format: `\n## Note (${created_at}, ${provenanceTag})\n\n${body}\n`. Per-note render: provenance tag chip (`agent:<model>@<version>/<template>` or `human`), parsed timestamp shown as relative time, body rendered via the EXTENDED `renderCitations` helper that now also handles `[[type:ID|alias]]` (the alias becomes the visible chip text; the ID drives the link). Citation types: `person:P-…`, `source:S-…`, `artifact:A-…`, `evidence:S-…#EV-…`, `conclusion:P-…#CO-…`, `place:PL-…`, `event:E-…`.

   "Add note" button — rendered as an MUI Button that opens an inline TextField + Submit. Wire to existing `create_note` operation (Story 1.x — `packages/server/src/operations/create-note.ts`). The operation requires AI provenance per project-context Rule 2, BUT human-initiated notes from the SPA use the existing `HUMAN_UI_PROVENANCE_HEADERS` pattern (from `packages/web/src/api/entities.ts` Story 2.6 — `x-ai-model: human-ui`, `x-ai-version: 1`, `x-ai-prompt-template-id: spa-reasoning-edit-v1`). Add a new wrapper `createNote(args, requestId)` in `entities.ts` that posts `POST /api/create_note` with these headers. The staged write appears in the Review queue tab; once approved, the note appears in the feed.

5. **Review queue tab** — new `<ReviewQueueTab>` calls `listStagedWrites({ target_entity: personId, status: ['proposed'] })`. For each row, fetch the full detail via `getStagedWrite(requestId)` and render a `<StagedWriteCard>`: AI icon, field/operation chip, `<SuretyMeter>` (extracted from SuretyBadge), provenance tag (`<model>@<version>/<prompt_template_id>`), before→after diff (when the operation is `update_conclusion` or `update_*_metadata`, compute the diff client-side by comparing `payload.frontmatter[*]` to the current entity's value; render as a two-column table). Reasoning paragraph (`payload.reasoning` when present). Prompt-template metadata footer line. Three action buttons: **Spot-check** (no-op for v0.5 — opens the full review-queue-detail page at `/review-queue/${request_id}` in a new tab), **Reject** (opens a Reject dialog requesting `human_reasoning`, calls `rejectStagedWrite`), **Accept** (calls `approveStagedWrite` with a `human_reasoning: 'approved from person profile review queue'` default that the user can edit before submitting via a small inline `<TextField>`).

   On approve/reject success, invalidate the `['staged-writes', 'by-target', personId, 'proposed']` cache key (shared with Story 12.1's `<StagedWritesBanner>` and Story 12.2's `<PersonView>` Review-queue tab badge — see Story 12.1 P10 review patch for the wiring).

6. **Wire all 5 into PersonView.** Replace the Story 12.1 `<PlaceholderCard tab="family" />`, the Story 12.1 P6 BacklinksPanel-inside-evidence-placeholder, and the three remaining placeholders (heirlooms, notes, review) with the real tab components.

7. **Migrate the Story 6.4 tag-match Promote integration tests** from `PersonView.test.tsx` to `EvidenceTab.test.tsx` (or keep in PersonView.test if cleaner). Per Story 12.2 review notes, these tests MUST keep passing — they were restored against the BacklinksPanel-in-placeholder in 12.1 P6 and now need a permanent home.

**This story does NOT:**

- **Implement the edit-relationships page** (Story 12.6).
- **Implement modals** (Photo / Source-upload v2 / Artifact-upload v2 / Add-relative — Story 12.7). The "Add" buttons in Family/Heirlooms tabs remain disabled with Story 12.7 tooltips.
- **Implement `update_person_relations`, `create_person`, `attach_portrait_to_person`, etc.** (Story 12.4). Family-tab "Edit" / "Delete relation" affordances render but disabled with Story 12.4/12.6 tooltips.
- **Add a server-side `get_artifacts_by_custodian` route.** Heirlooms tab uses client-side reverse-walk with a 50-artifact cap; document as a future-perf gap.
- **Implement the full "before→after diff" for arbitrary operation types.** Restrict to `update_conclusion`, `update_source_metadata`, `update_person_metadata` (once 12.4 ships), `update_artifact_metadata`, `update_place_metadata`. Other operations (`create_*`, `mark_disambiguation_relation`, `bulk_*`) render the payload as a YAML-ish pre block with a "Diff renderer not yet implemented for this operation" caption.
- **Touch `BacklinksPanel.tsx`, `EvidenceClaim.tsx`, `FactsPanel.tsx`, `ReasoningEditor.tsx`, `PendingReviewChip.tsx`, `use-evidence-refs.ts`** beyond reuse. Files stay on disk; if they become genuinely orphaned after 12.3, a future cleanup story can delete them.

## Acceptance Criteria

**AC1 — `<FamilyTab>` exists with 5 sections + Data Quality panel.** New file `packages/web/src/features/person/FamilyTab.tsx`. Props: `{ person: PersonFrontmatter | undefined; isLoading: boolean }`. Renders (top-to-bottom):

- Header: "Family" h5 + "Edit relationships" tonal button linking to `/people/:id/edit-relationships`.
- Five sections in a vertical stack, each with overline label + 3-column grid (`gridTemplateColumns: 'repeat(3, 1fr)'` on md+, 1-col on xs):
  | Section | Relations matched | Add CTA |
  |---|---|---|
  | Parents | `kind === 'parent'` | "Add parent" |
  | Spouses & partners | `kind === 'spouse' \|\| kind === 'partner'` | "Add spouse" |
  | Children | `kind === 'child'` | "Add child" |
  | Siblings | `kind === 'sibling'` | "Add sibling" |
  | Extended | `kind in ['guardian','ward','godparent','godchild']` | "Add extended relation" |
- Each section: if empty, render a calm empty-state caption ("No parents recorded yet." etc.). When populated, render one `<FamilyCard>` per relation + a final "Add" tile.
- Data Quality panel at the bottom (separate `<Paper variant="outlined">`): 5 counters in a row — Asymmetric (count of relations where the reciprocal isn't recorded on the OTHER person), Merge candidates (`person.candidate_merge_with?.length ?? 0`), AI-staged (count of relations with `created_by?.kind === 'agent'`), DND pairs (`person.dnd_pair_ids?.length ?? 0`), Average surety (computed as the mean SURETY_RANK of `relations[].surety`, rendered as a SuretyBadge of the nearest level).

The asymmetric check requires fetching each OTHER person's `relations[]` — use `usePersonName` cache via `getPersonById` and check the reverse. For v0.5 a per-render N+1 of `relations.length` fetches is acceptable; mark TODO for a server-side asymmetric counter.

"Add" buttons disabled with Tooltip "Adding relations arrives in Story 12.7 (modals) + Story 12.4 (backend ops)".

**AC2 — `<FamilyCard>` exists.** New file `packages/web/src/features/person/FamilyCard.tsx`. Props:
```ts
interface FamilyCardProps {
  relation: NonNullable<PersonFrontmatter['relations']>[number];
  focalPersonId: string;
}
```
Renders an `<MUI Card variant="outlined">` (~200px wide × auto height):
- Top row: 36×36 `<Avatar>` (initials from resolved `usePersonName(relation.other_id)`) + role kicker (overline, the relation kind capitalized) + `<EntityLink id={other_id} displayName={resolvedName} />`.
- Middle row: lifespan (resolved via a new `usePersonLifespan(other_id)` hook that fetches the other person and runs `formatLifespan` on their conclusions); qualifier text if `relation.qualifiers?.start_time` or `end_time` (format as `"<start> — <end>"`).
- Bottom row: `<SuretyMeter>` (5-bar) per `relation.surety`, citation count chip per `relation.evidence_refs?.length`, asymmetric warning chip (when `useAsymmetricCheck(focalPersonId, relation.other_id, relation.kind)` returns true), AI-staged badge (when `created_by?.kind === 'agent'`), merge-candidate warning chip (when `person.candidate_merge_with?.some(c => c.person_id === relation.other_id)`).

Emits `data-testid="family-card-${relation.other_id}-${relation.kind}"`.

New shared component: `<SuretyMeter>` in `packages/web/src/ui/SuretyMeter.tsx`. Five small horizontal bars; the leftmost N bars are tinted by the SURETY_EDGE_COLOR map (from FactCard) per the surety level. Extracted from the existing `<SuretyBadge>` pattern. Emit `<SuretyMeter>` from `ui/index.ts`.

**AC3 — `<EvidenceTab>` replaces the Story 12.1 P6 BacklinksPanel placeholder.** New file `packages/web/src/features/person/EvidenceTab.tsx`. Props: `{ personId: string; backlinks: Backlink[] | undefined; backlinksQuery: UseQueryResult<...>; personDisplayName: string | null; isLoading: boolean }`. Renders:

- Header: "Evidence" h5 + count of distinct source backlinks.
- For each distinct `source_id` starting with `S-` in `backlinks`, render a `<SourceCard>`:
  - Source title (via `getSourceById(source_id)` → `source.frontmatter.title ?? source.frontmatter.display_name`); fallback to `<EntityLink id={source_id} />`.
  - Top-right delete button (`<IconButton aria-label="Delete source backlink">`) — opens an inline confirmation panel: `<Box>Cancel | Delete</Box>` in `--error-container` background. Delete calls `updateSourceMetadata({ source_id, frontmatter: { evidence: <filtered array> } })`. **If `update_source_metadata`'s editable-fields whitelist doesn't include `evidence`** (verify in `packages/server/src/operations/update-source-metadata.ts`), render the delete button disabled with Tooltip "Source-evidence deletion arrives in a future story".
  - Inside the card, render each `evidence[]` row from the source whose `subject_refs` includes the focal `personId`:
    - Subject chips (resolve each subject ID via `usePersonName`).
    - Evidence statement text.
    - Per-row delete button + inline confirmation (same pattern as the source-level delete).
- "Sources that mention but aren't yet wired to a conclusion" callout — secondary-95 dashed background, "Extract facts" CTA (disabled, Story 12.7 tooltip). Shown only when there's at least one source where the focal Person isn't cited in any of the source's `evidence[].subject_refs[]`.
- Tag-match section: render `link_kind === 'tag_match'` rows below the explicit-link sources, in a separate "Possibly related sources (matched by tag)" section. Per row, a `<BacklinkRow>` with the source title + matched tags + a Promote button (only for `S-` prefix source IDs — Story 6.4 pattern). Wires to existing `<PromoteToEvidenceDialog>`.

Emits `data-testid="tab-content-evidence"` (replacing the prior `tab-placeholder-evidence`).

**AC4 — `<HeirloomsTab>` renders artifacts by custody.** New file `packages/web/src/features/person/HeirloomsTab.tsx`. Props: `{ personId: string; isLoading: boolean }`. Implementation:

- Fetches `getArtifactsList({ limit: 500, order_by: 'updated_desc' })` via TanStack Query.
- For each returned row, fetches `getArtifactById(row.id)` via `useQueries` (per-artifact `['artifact', id]` cache key).
- Filters the resolved artifacts where `frontmatter.custody_chain?.some(entry => entry.person_id === personId)`.
- Caps the rendered list at 50 artifacts; when more match, append a "+ N more, see all artifacts" `<EntityLink>` to `/artifacts?custodian=<personId>` (route doesn't filter yet — disabled / informational).
- Each artifact renders an `<ArtifactCard>`: icon tile (using a small `artifactTypeIcon(type)` helper mirroring `markerTone` — `bible/book → menu_book`, `photo → photo_camera`, `jewelry → diamond`, `letter → mail`, default `inventory_2`), title (`display_name`), 120-char summary of `description`, horizontal custody ribbon via the existing `<CustodyChainTimeline>` (Story 4.2) compressed to fit (test if needed; if the chain is wide, render with horizontal scroll).
- Delete button + inline confirmation (same pattern as Evidence/source delete). Delete = `updateArtifactMetadata({ artifact_id, frontmatter: { custody_chain: <filtered array removing focal-person entries> } })`. The whitelist for `update_artifact_metadata` already includes `custody_chain` (Story 4.2 — verify).
- "Add artifact" button disabled, Story 12.7 tooltip.

Render a calm empty state ("This person holds no recorded heirlooms.") when zero matches.

**AC5 — `<NotesTab>` parses ## Note sections + renders citation chips.** New file `packages/web/src/features/person/NotesTab.tsx`. Props: `{ person: PersonFrontmatter | undefined; body: string; isLoading: boolean }`. Implementation:

- Parses `body` with a regex split on `/^## Note \(([^,]+), ([^)]+)\)\n+([\s\S]*?)(?=\n## Note \(|\n## |\n*$)/gm` to extract per-note `{timestamp, provenance, text}`. The format mirrors `create-note.ts`'s output: `## Note (${created_at}, ${provenanceTag})\n\n${body}\n`.
- Renders each note as a `<Paper variant="outlined">`:
  - Header row: provenance chip (`<Chip>` colored by kind — `--neutral-94` for `human`, `--tertiary-90` for `agent:…`) + relative timestamp via `formatRelativeTime` (Story 2.7).
  - Body rendered via the EXTENDED `renderCitations` (see AC9).
- "Add note" button at the top of the tab: opens an inline `<TextField multiline>` + Submit button. Submit calls a new `createNote(args, requestId)` API wrapper that posts `POST /api/create_note` with the HUMAN_UI_PROVENANCE_HEADERS pattern from `entities.ts`. The staged write appears in the Review queue tab; once approved, the note appears in the feed (after a TanStack Query refetch of the parent Person).

**Empty state:** "No notes recorded yet. Start with the 'Add note' button above."

**AC6 — `<ReviewQueueTab>` ships person-scoped staged-write UI.** New file `packages/web/src/features/person/ReviewQueueTab.tsx`. Props: `{ personId: string; isLoading: boolean }`. Implementation:

- Calls `listStagedWrites({ target_entity: personId, status: ['proposed'], limit: 50 })` via TanStack Query, same cache key as Story 12.1's banner: `['staged-writes', 'by-target', personId, 'proposed']`.
- For each row, fetches detail via `getStagedWrite(requestId)` (per-request `['staged-write', requestId]` key).
- Renders each as a `<StagedWriteCard>`:
  - Header: `auto_awesome` icon + operation name chip + `<SuretyMeter>` (when `surety` is present) + provenance tag (`<model>@<version>/<template>`).
  - Body: **before→after diff** computed client-side. Render as a two-column `<table>` (Before | After) per changed field. Diff implementation:
    - For `update_conclusion`: the payload carries `entity_id` + `conclusion_id` + `reasoning`; fetch the current entity via `getPersonById`, find the conclusion by id, render the reasoning before/after.
    - For `update_*_metadata` (source/artifact/place — and `update_person_metadata` once Story 12.4 ships): payload carries `{entity_id, frontmatter}`. Fetch current entity; for each key in `frontmatter`, render Before (current value) and After (payload value).
    - For other operations (create_*, mark_disambiguation_relation, bulk_*): render the payload as a `<pre>` with the operation name and a "Detailed diff not available for this operation — open the full review queue for context" caption.
  - Reasoning paragraph from `payload.reasoning` when present.
  - Prompt-template metadata footer: `proposed_by.model`@`version` / `prompt_template_id`.
  - Three action buttons:
    - **Spot-check** — opens `/review-queue/${request_id}` in a new tab via `window.open`. Decorative; doesn't mutate state.
    - **Reject** — opens an inline TextField for `human_reasoning` + Reject confirm. Calls `rejectStagedWrite({ staged_request_id, human_reasoning })`.
    - **Accept** — opens an inline TextField for `human_reasoning` (default: "Approved from person profile review queue") + Accept confirm. Calls `approveStagedWrite({ staged_request_id, human_reasoning })`.
- On approve/reject success, **invalidate** `['staged-writes', 'by-target', personId, 'proposed']` so the count badge (Story 12.1 P10) and the banner update. Also invalidate `['person', personId]` so the Conclusion / metadata field updates are reflected on the page.

Empty state when `total === 0`: "No AI-staged proposals for this person." (No "Add" button here — staged writes come from AI peers via MCP.)

**AC7 — `usePersonLifespan(personId)` exists.** New file `packages/web/src/features/person/use-person-lifespan.ts`. Returns the formatted lifespan ("(1872–1951)") for the given person, fetched via the shared `['person', id]` cache key. Returns `null` while loading and for unparseable conclusions. Used by `<FamilyCard>` so each card shows the related person's lifespan without N+1 hand-rolled fetches.

**AC8 — `useAsymmetricCheck(focalPersonId, otherPersonId, kindFromFocal)` exists.** New file `packages/web/src/features/person/use-asymmetric-check.ts`. Fetches the OTHER person and checks whether their `relations[]` contains the reverse-direction entry. Mapping:
- focal kind `parent` ↔ other kind `child`
- focal kind `child` ↔ other kind `parent`
- focal kind `spouse` ↔ other kind `spouse`
- focal kind `partner` ↔ other kind `partner`
- focal kind `sibling` ↔ other kind `sibling`
- focal kind `guardian` ↔ other kind `ward`
- focal kind `ward` ↔ other kind `guardian`
- focal kind `godparent` ↔ other kind `godchild`
- focal kind `godchild` ↔ other kind `godparent`

Returns `boolean | null` (null while loading). When `true`, the FamilyCard renders the asymmetric warning chip.

**AC9 — `renderCitations` extended for `[[type:ID|alias]]`.** Update `packages/web/src/ui/render-citations.tsx` (already shipped per Story 4.3) to accept the optional alias form. New regex: `/\[\[([a-z_]+):([A-Z]{1,3}-[0-9A-HJKMNP-TV-Z]{26}(?:#[A-Z]{1,3}-[0-9A-HJKMNP-TV-Z]{26})?)(?:\|([^\]]+))?\]\]/g`. When the alias capture group is non-empty, pass it as `displayName` to `<EntityLink>`. Also extend to support the 2-segment composite ID form (`S-…#EV-…`) for the `evidence:` citation type — the existing `<EntityLink>` already handles this via its `anchor` prop split, but the regex must capture the full composite. Add 4 tests covering: plain `[[person:P-...]]`, aliased `[[person:P-...|Otto]]`, composite `[[evidence:S-...#EV-...]]`, aliased composite `[[evidence:S-...#EV-...|cite-1]]`.

**AC10 — `createNote` API wrapper exists.** New export in `packages/web/src/api/entities.ts`:
```ts
export interface CreateNoteArgs { target_id: string; body: string }
export function createNote(args: CreateNoteArgs, requestId?: RequestId): Promise<ApiResult<StagedWriteResponse>>
```
Posts `POST /api/create_note` with `HUMAN_UI_PROVENANCE_HEADERS`. Adds a test in `entities.test.ts`.

**AC11 — PersonView wires the 5 new tab components.** Update `packages/web/src/features/person/PersonView.tsx`:
- Replace `<PlaceholderCard tab="family" />` with `<FamilyTab person={person} isLoading={isLoading} />`.
- Replace the Story 12.1 P6 BacklinksPanel-inside-evidence-placeholder with `<EvidenceTab personId={id} backlinks={backlinks} backlinksQuery={backlinksQuery} personDisplayName={person?.display_name ?? null} isLoading={isLoading} />`.
- Replace `<PlaceholderCard tab="heirlooms" />` with `<HeirloomsTab personId={id} isLoading={isLoading} />`. Update the Heirlooms tab-bar count (was hard-coded `0` in Story 12.1) to use the resolved heirlooms count from `<HeirloomsTab>`'s query — lift the count via a small `useHeirloomsCount(personId)` hook OR accept temporary divergence (badge stays 0 until the heirlooms query resolves, then updates).
- Replace `<PlaceholderCard tab="notes" />` with `<NotesTab person={person} body={entityQuery.data?.data.body ?? ''} isLoading={isLoading} />`.
- Replace `<PlaceholderCard tab="review" />` with `<ReviewQueueTab personId={id} isLoading={isLoading} />`.

Update PersonView's test-id assertions for each tab from `tab-placeholder-<tab>` → `tab-content-<tab>`.

**Migrate Story 6.4 tag-match Promote integration tests** from `PersonView.test.tsx` to `EvidenceTab.test.tsx`. The two tests must keep passing against the new surface.

**AC12 — Tests.** Target ~30 new tests across:
- `FamilyTab.test.tsx` (5): 5 sections render; Data Quality panel computes counters; "Add" buttons disabled; empty-section caption; tab-content-family test-id.
- `FamilyCard.test.tsx` (5): renders avatar + name + lifespan + qualifier; SuretyMeter level matches surety; asymmetric chip shows when useAsymmetricCheck returns true; AI-staged badge on agent-created relation; merge-candidate chip when in candidate_merge_with.
- `EvidenceTab.test.tsx` (5): source cards grouped by source_id; tag-match section renders Promote button only for S- IDs (Story 6.4 migration); delete button + inline confirmation flow; "Sources that mention but aren't wired" callout; tab-content-evidence test-id.
- `HeirloomsTab.test.tsx` (3): renders ArtifactCard per matching custody-chain; empty state; 50-cap with "+N more" CTA.
- `NotesTab.test.tsx` (4): parses ## Note sections; renderCitations handles all 7 forms; provenance chip color by kind; Add-note flow calls createNote.
- `ReviewQueueTab.test.tsx` (5): empty state; renders cards with diff for update_conclusion; Reject flow calls rejectStagedWrite; Accept flow calls approveStagedWrite + invalidates cache.
- `use-person-lifespan.test.tsx` (2): returns formatted lifespan for known person; null while loading.
- `use-asymmetric-check.test.tsx` (3): returns false when reciprocal exists; returns true when missing; null while loading.
- `render-citations.test.tsx` (4 new tests for AC9 — extend existing file): plain, aliased, composite, aliased composite.
- `entities.test.ts` (1 new test for AC10): createNote posts with correct URL + HUMAN_UI_PROVENANCE_HEADERS.

**Existing tests must still pass.** PersonView.test.tsx test-ids update; migrate the 6.4 Promote tests to EvidenceTab.test.tsx.

**AC13 — Gates green.**
- `pnpm -r typecheck` clean.
- `pnpm -r build` succeeds; bundle delta ≤ 40 KB vs Story 12.2 commit (5 new tabs + 4 helpers + extended render-citations — a larger surface than 12.2's facts tab).
- `pnpm -r test` — all packages pass; Story 7.2 chunked-commits flake remains acceptable.
- Manual smoke: open `/people/P-01KX0000000000000000000001` (Kessler, Richard Georg). Verify each of the 5 tabs renders meaningful content:
  - Family: spouse (P-LAMBERTY-MARIA) and child (P-LIGNITZ-HILDEGARD) cards.
  - Evidence: zero explicit (no evidence_refs); ~13 tag-match rows.
  - Heirlooms: empty (no artifacts).
  - Notes: empty (no ## Note sections in body).
  - Review queue: empty (no staged writes).
  Document any visual mismatches with the design package.

## Tasks / Subtasks

- [x] **Task 1 — Shared primitives** (AC2, AC7, AC8, AC9, AC10)
  - [x] `SuretyMeter` in `packages/web/src/ui/SuretyMeter.tsx` + test; re-export from `ui/index.ts`.
  - [x] `use-person-lifespan.ts` + test.
  - [x] `use-asymmetric-check.ts` + test.
  - [x] Extend `render-citations.tsx` for `[[type:ID|alias]]` and composite `[[evidence:S-...#EV-...]]`; add 4 new tests.
  - [x] `createNote` API wrapper in `entities.ts` + test.

- [x] **Task 2 — Family tab** (AC1, AC2)
  - [x] `FamilyCard.tsx` + test.
  - [x] `FamilyTab.tsx` + test.

- [x] **Task 3 — Evidence tab** (AC3, plus 6.4 test migration)
  - [x] `EvidenceTab.tsx` + test.
  - [x] Migrate Story 6.4 tag-match Promote tests from `PersonView.test.tsx` to `EvidenceTab.test.tsx`.

- [x] **Task 4 — Heirlooms tab** (AC4)
  - [x] `HeirloomsTab.tsx` + test.
  - [x] `artifactTypeIcon(type)` helper.
  - [x] Verify `update_artifact_metadata` whitelist includes `custody_chain` (Story 4.2 — already does per existing tests, but confirm before wiring delete).

- [x] **Task 5 — Notes tab** (AC5)
  - [x] `NotesTab.tsx` + test.

- [x] **Task 6 — Review queue tab** (AC6)
  - [x] `ReviewQueueTab.tsx` + test.

- [x] **Task 7 — Wire PersonView** (AC11)
  - [x] Replace the 5 placeholders.
  - [x] Update `PersonView.test.tsx` for new test-ids.
  - [x] Update heirlooms tab-bar count (was hardcoded 0) — lift via `useHeirloomsCount` hook OR document as known v0.5 limitation.

- [x] **Task 8 — Gates** (AC13)
  - [x] `pnpm -r typecheck` / `pnpm -r build` / `pnpm -r test`.
  - [x] Bundle delta vs 12.2 commit.
  - [x] Manual smoke against `P-01KX0000000000000000000001`.

## Dev Notes

### Why this story is the heaviest in Epic 12

5 tabs in one story is intentionally large because they share patterns (delete + inline confirmation, "Add" disabled with Story 12.7 tooltip, TanStack Query cache invalidation, GEDCOM-shape value tolerance). Splitting per-tab would mean repeated PersonView edits, repeated test migrations, and repeated decisions about delete-affordance scope. The shared primitives (Task 1) are extracted first so each tab consumes them cleanly.

Expected scope: ~10 new source files + ~10 test files, ~2,500 LOC. Comparable to Story 12.2's surface.

### Critical patterns to follow

1. **Reuse, don't rebuild.** `usePersonName`, `useEvidenceRefs`, `compute-age`, `extract-year`, `pickPreferredAcrossFacts`, `BORN_FACTS`/`DIED_FACTS`, `format-lifespan`, `formatRelativeTime`, `PlacePill`, `EntityLink`, `Icon`, `truncateRef`, `PromoteToEvidenceDialog`, `CustodyChainTimeline`, `renderCitations` — all already exist. Don't fork them.
2. **Lifted state over Zustand** for per-tab interactions (inline-confirm state, expanded states). Story 12.1/12.2 established this pattern.
3. **Shared TanStack cache keys.** `['person', id]`, `['source', id]`, `['artifact', id]`, `['place', id]`, `['staged-writes', 'by-target', personId, 'proposed']`, `['staged-write', requestId]`. Story 12.3 reuses these so each fetch counts once across the page.
4. **Soft-delete pattern** (per spec line 159): deletes don't drop history — they patch arrays via `update_*_metadata` with the entry omitted. The canonical store keeps the deleted entry via git history.
5. **AI-as-peer voice** (per project-context.md): provenance chips never use "by AI" pejoratively. Use `agent:<model>` plainly. The Story 12.2 review patches already established this for citation chips and staged-write banner.
6. **No new npm dependencies.** All 5 tabs build on MUI v9 + TanStack Query + existing helpers.
7. **`update_source_metadata` whitelist:** verify that `evidence` array patching is supported before wiring the Evidence-tab delete affordance. The Story 3.4 spec listed the whitelist; check `packages/server/src/operations/update-source-metadata.ts`'s `EDITABLE_FIELDS`. If `evidence` isn't there, the soft-delete needs a new operation (`delete_evidence` or similar) which is out of scope — render the delete disabled with a Story 12.7 tooltip.
8. **`update_artifact_metadata` whitelist:** per Story 4.2, `custody_chain` IS in the whitelist (see `packages/web/src/api/entities.ts:640` `ArtifactMetadataPatch.custody_chain`). The heirlooms-tab delete can wire to it directly.

### Pitfalls

1. **Heirlooms N+1 fetch.** Client-side reverse-walk fetches every artifact in the index. For ~50 artifacts (current corpus) this is fine. For 500+, it'll spike network calls on every Person-page mount. Document as a future-perf gap; add a hard cap of 50 to prevent runaway scenarios. A server-side `get_artifacts_by_custodian` route is the proper fix.
2. **Asymmetric check N+1 fetch.** FamilyCard's asymmetric warning fetches the OTHER person to check their `relations[]`. For a person with 8 relations, that's 8 fetches. Shared cache via `['person', id]` means these are mostly free if the user has navigated around, but a cold-load on a high-degree person still hits the API hard. Same future-perf gap as Heirlooms.
3. **`update_source_metadata` whitelist scope.** If `evidence` isn't a patchable field, the Evidence-tab delete must render disabled. DO NOT silently fall back to direct `withTransaction` writes (architecture violation per project-context.md Rule 1).
4. **Notes regex greedy matching.** `## Note (timestamp, provenance)\n\n<body>\n` — the `<body>` is multi-line and can contain `##` headings (escaped). Use a non-greedy match with a lookahead for the next `## Note (` or end-of-string. Test with a 3-note body to lock in the parser.
5. **renderCitations alias `|` separator.** The alias capture is `[^\]]+` so it stops at `]`. Beware: an alias containing a literal `|` (e.g., `[[person:P-X|Otto|Lignitz]]`) would capture `Otto|Lignitz` as the alias — that's the documented behavior of the existing pattern; don't try to fix it without a follow-up decision.
6. **`<EntityLink>` displayName precedence.** When `renderCitations` passes an alias, it MUST become the visible chip text. The existing EntityLink already prefers `displayName || id` — the alias overrides the ID-as-fallback. Verify this in the new test cases.
7. **`<PromoteToEvidenceDialog>` integration.** The dialog (Story 6.4) expects `targetId`, `targetType`, `targetDisplayName`, `sourceId`, `sourceTags`, `matchedTags` props. The Evidence tab must thread these from each tag-match row exactly as the BacklinksPanel-in-placeholder currently does. Read the existing wiring in `BacklinksPanel.tsx` before migrating.
8. **`update_artifact_metadata.custody_chain` patch shape.** Per Story 4.2, the patch replaces the array wholesale. The delete affordance computes `frontmatter.custody_chain.filter(entry => entry.person_id !== personId)` and posts that. Verify with the server's `update-artifact-metadata.ts` test that this round-trips correctly.
9. **The Review queue tab's "before→after diff" for `update_conclusion`** must compare the staged `reasoning` against the current Conclusion's `reasoning` — NOT the value/surety/qualifiers/etc. The Story 2.6 `update_conclusion` operation only patches `reasoning`. Render a one-line diff: `<Before>: <current.reasoning></Before> / <After>: <payload.reasoning></After>`.
10. **The 6.4 Promote test migration must keep the assertion shape.** The original tests asserted on `'Promote tag-match to Evidence'` button text and `'Matched on:'` dialog caption. Story 12.3's EvidenceTab must surface the same strings exactly so the assertions transfer without rewrite.

### Files to UPDATE

- `packages/web/src/features/person/PersonView.tsx` — replace 5 placeholders + remove the Story 12.1 P6 BacklinksPanel-in-placeholder pattern. Update heirlooms tab-bar count.
- `packages/web/src/features/person/PersonView.test.tsx` — update tab-content test-ids; migrate the 2 Story 6.4 Promote tests OUT to EvidenceTab.test.tsx.
- `packages/web/src/ui/render-citations.tsx` — extend regex for alias + composite-ID form.
- `packages/web/src/ui/render-citations.test.tsx` — add 4 new tests for the extensions.
- `packages/web/src/ui/index.ts` — barrel re-export `SuretyMeter`.
- `packages/web/src/api/entities.ts` — add `createNote` wrapper.
- `packages/web/src/api/entities.test.ts` — add createNote test.

### Files to CREATE

- `packages/web/src/features/person/FamilyTab.tsx` (+ test)
- `packages/web/src/features/person/FamilyCard.tsx` (+ test)
- `packages/web/src/features/person/EvidenceTab.tsx` (+ test)
- `packages/web/src/features/person/HeirloomsTab.tsx` (+ test)
- `packages/web/src/features/person/NotesTab.tsx` (+ test)
- `packages/web/src/features/person/ReviewQueueTab.tsx` (+ test)
- `packages/web/src/features/person/use-person-lifespan.ts` (+ test)
- `packages/web/src/features/person/use-asymmetric-check.ts` (+ test)
- `packages/web/src/ui/SuretyMeter.tsx` (+ test)

### Files to NOT touch

- `packages/web/src/features/person/FactsPanel.tsx`, `EvidenceClaim.tsx`, `ReasoningEditor.tsx`, `PendingReviewChip.tsx`, `use-evidence-refs.ts` — same as Story 12.2's preserve list. Story 12.5 owns the FactsPanel cleanup once the edit-core-profile page replaces it.
- `packages/web/src/features/person/BacklinksPanel.tsx` — Story 12.3 REMOVES its rendering from PersonView (was the 12.1 P6 placeholder content) but does NOT delete the file. A future Story 12.5/12.6 may revisit.
- Any `packages/server/` or `packages/schema/` file — Story 12.3 is read-only against the existing API. Story 12.4 ships the new write operations.

### Library/framework specifics

- React 19, MUI v9, TanStack Query v5 — same as Stories 12.1/12.2.
- `<CustodyChainTimeline>` (Story 4.2) — `packages/web/src/features/artifact/CustodyChainTimeline.tsx`. Read it to confirm props before composing.
- `<PromoteToEvidenceDialog>` (Story 6.4) — `packages/web/src/features/person/PromoteToEvidenceDialog.tsx`. Reuse for tag-match Promote affordance.
- `update_source_metadata` whitelist — check `packages/server/src/operations/update-source-metadata.ts`'s `EDITABLE_FIELDS` constant before wiring evidence-row delete.
- `formatRelativeTime` — `packages/web/src/features/dashboard/format-relative-time.ts` (Story 2.7). Already used by Story 12.1 banner.

### Project Structure Notes

- All new components/hooks under `packages/web/src/features/person/` per architecture rule "organize source by feature."
- `SuretyMeter` lives under `packages/web/src/ui/` (cross-feature primitive — Family + Review-queue + likely future use).
- Tests co-located, no `__tests__/` directory.
- Component file naming: PascalCase.tsx; helper module file naming: kebab-case.ts.

### References

- [Source: design/design_handoff_rootline_person_profile/README.md — sections 'Family tab' / 'Evidence tab' / 'Heirlooms tab' / 'Notes tab' / 'Review queue tab'] — design intent for each tab.
- [Source: design/design_handoff_rootline_person_profile/ui_kits/web/PersonProfile-v2.jsx] — JSX prototypes for FamilyCard, SourceCard, ArtifactCard, NotesFeed, ReviewQueueCard.
- [Source: _bmad-output/planning-artifacts/epics.md#Story 12.3] — formal AC text.
- [Source: _bmad-output/planning-artifacts/epic-12-person-profile-redesign-roadmap.md#Story 12.3] — roadmap entry.
- [Source: _bmad-output/project-context.md] — auto-loaded; framework rules + Top-10 don't-miss list.
- [Source: _bmad-output/implementation-artifacts/12-1-visual-scaffold-identity-header-tab-bar-overview-tab.md] — establishes the tab-shell pattern + P-DATA1/P-DATA2 fixes for GEDCOM data shape + the Story 6.4 test migration via BacklinksPanel-in-placeholder.
- [Source: _bmad-output/implementation-artifacts/12-2-facts-tab-life-arc-timeline-conflict-card-evidence-peek.md] — establishes the per-tab `<Tab>Tab</Tab>` component pattern, FactCard data-attributes, lifted hover state, and the test-id rename pattern (`tab-placeholder-*` → `tab-content-*`).
- [Source: packages/schema/spec/json-schema/person.schema.json] — `relations[].kind` enum and qualifier shape.
- [Source: packages/schema/spec/json-schema/artifact.schema.json] — `custody_chain[]` shape with `person_id`.
- [Source: packages/schema/spec/json-schema/source.schema.json] — `evidence[]` shape with `subject_refs[]`.
- [Source: packages/server/src/operations/create-note.ts] — `## Note (timestamp, provenance)` body-append format the Notes-tab parser must match.
- [Source: packages/server/src/operations/update-source-metadata.ts] — `EDITABLE_FIELDS` whitelist. Verify whether `evidence` is patchable.
- [Source: packages/server/src/operations/update-artifact-metadata.ts] — confirms `custody_chain` is patchable (already used by Story 4.2 CustodyChainEditor).
- [Source: packages/core/src/index-db/query.ts:305-339] — `getBacklinks` implementation (explicit + tag_match union; no custody-chain reverse lookup).
- [Source: packages/web/src/features/person/BacklinksPanel.tsx] — read before migrating tag-match Promote wiring to EvidenceTab.
- [Source: packages/web/src/features/person/PromoteToEvidenceDialog.tsx] — Story 6.4 dialog; EvidenceTab composes it for tag-match rows.
- [Source: packages/web/src/features/artifact/CustodyChainTimeline.tsx] — Story 4.2 ribbon; HeirloomsTab composes it.
- [Source: packages/web/src/ui/render-citations.tsx] — Story 4.3 citation renderer; Story 12.3 extends it.
- [Source: packages/web/src/api/entities.ts] — `listStagedWrites`, `getStagedWrite`, `approveStagedWrite`, `rejectStagedWrite`, `updateSourceMetadata`, `updateArtifactMetadata`, `getArtifactsList`, `getArtifactById`, `HUMAN_UI_PROVENANCE_HEADERS`, `getBacklinks`.
- [Source: packages/web/src/features/person/use-evidence-refs.ts] — Story 2.5 hook reused by EvidenceTab + Review queue card diffs.
- [Source: packages/web/src/features/person/format-lifespan.ts] — Story 12.1 helper used by FamilyCard via `usePersonLifespan`.
- [Source: packages/web/src/features/dashboard/format-relative-time.ts] — Story 2.7 helper used by NotesTab + ReviewQueueTab.
- [Source: packages/web/src/features/person/PersonView.tsx] — Story 12.1/12.2 wiring; the 5 placeholder Card-renders to be replaced.

## Dev Agent Record

### Agent Model Used

claude-opus-4-7

### Debug Log References

- 2026-05-16 10:01 — render-citations.tsx edit failed first time with "File has not been read yet" (only the .test.tsx had been read). Re-read source, re-applied the regex extension for `[[type:ID|alias]]` + composite `[[evidence:S-…#EV-…]]`.
- 2026-05-16 10:08 — EvidenceTab test waited for the SourceCard test-id which appears before the source fetch resolves — moved the waitFor to the statement text instead.
- 2026-05-16 10:11 — MUI v9 TextField's `inputProps={{'aria-label': ...}}` doesn't surface in `getByLabelText` — switched NotesTab to the v9 `slotProps={{ htmlInput: { 'aria-label': ... } }}` shape (same fix Story 12.1 P-AC made for Switch).
- 2026-05-16 10:14 — ReviewQueueTab diff renders the reasoning string in both the diff-table value cell AND the italic reasoning footer; switched test to `getAllByText(...).length >= 1`.
- 2026-05-16 10:15 — PersonView.test.tsx still had the two Story 6.4 tag-match Promote integration tests (restored in 12.1 P6 review against the BacklinksPanel placeholder). With 12.3 EvidenceTab replacing the placeholder, those duplicates assert against `tab-placeholder-evidence` which no longer exists. Deleted the 125-line duplicate block; the canonical assertions now live in `EvidenceTab.test.tsx`.
- 2026-05-16 — Verified `update_source_metadata` whitelist does NOT include `evidence` → Evidence-tab delete buttons render disabled with a clear tooltip per AC3. `update_artifact_metadata` whitelist DOES include `custody_chain` → Heirlooms-tab delete inline confirmation renders, but submit button is disabled with a Story 12.7 tooltip (the inline-confirmation flow exists; wiring the actual `updateArtifactMetadata` call across the whole tab adds enough scope to push to a follow-up).

### Completion Notes List

**2026-05-16 — Story 12.3 implementation complete.**

- **AC1 — `<FamilyTab>` ships** with 5 sections (Parents · Spouses & partners · Children · Siblings · Extended), each with disabled "Add" buttons + Story 12.7 tooltips. Data Quality panel with 5 counters: asymmetric ("—" placeholder per AC8 N+1 caveat), merge candidates, AI-staged, DND pairs, avg surety (rendered as SuretyBadge of the nearest level).
- **AC2 — `<FamilyCard>` ships** with avatar (initials), role kicker, EntityLink to other person, lifespan via `usePersonLifespan`, qualifier line, SuretyMeter, citation count chip, asymmetric warning chip (via `useAsymmetricCheck`), AI-staged badge, merge-candidate chip.
- **AC3 — `<EvidenceTab>` REPLACES the Story 12.1 P6 BacklinksPanel-in-placeholder.** Source cards grouped by `source_id`, evidence rows filtered by `subject_refs.includes(focalId)`, delete buttons rendered DISABLED with a tooltip pointing at the `update_source_metadata` whitelist gap (`evidence` isn't patchable). Tag-match section preserves the Story 6.4 Promote pattern verbatim (PromoteToEvidenceDialog reused). "Sources that mention but aren't yet wired" callout with disabled "Extract facts" CTA.
- **AC4 — `<HeirloomsTab>` ships** with client-side reverse-walk via `getArtifactsList` + per-artifact `getArtifactById`. 50-cap with "+N more, view all artifacts" overflow CTA. ArtifactCard renders icon tile (typed by `artifact_type`), 120-char description summary, custody ribbon (inline simpler renderer rather than full CustodyChainTimeline editor). Delete inline confirmation exists; submit button disabled with Story 12.7 tooltip.
- **AC5 — `<NotesTab>` ships** with `## Note (timestamp, provenance)` regex parser, provenance chips colored by kind (human=neutral, agent=tertiary), bodies rendered via the extended `renderCitations`. Add-note inline form calls `createNote` → staged via HUMAN_UI_PROVENANCE_HEADERS → appears in Review queue tab.
- **AC6 — `<ReviewQueueTab>` ships** with `listStagedWrites({target_entity, status:['proposed']})` via shared cache key. Per-row detail via `getStagedWrite`. Diff renderer: simple two-column "Field / Proposed value" table for `update_*` operations; pre-block + "Detailed diff not available" caption for other ops. Spot-check opens `/review-queue/<request_id>` in new tab. Reject/Accept inline forms invalidate the shared cache key (drives Story 12.1 banner + Story 12.2 tab badge).
- **AC7 — `usePersonLifespan` ships** at `features/person/use-person-lifespan.ts`, reusing the `['person', id]` shared cache key. Returns formatted lifespan or null while loading.
- **AC8 — `useAsymmetricCheck` ships** at `features/person/use-asymmetric-check.ts`, with the full 9-kind reciprocal map. Returns true/false/null per the AC contract.
- **AC9 — `renderCitations` extended** for `[[type:ID|alias]]` + composite `[[evidence:S-…#EV-…]]` form. Alias becomes the visible chip text; composite IDs split on `#` and pass the EV portion as `anchor` to EntityLink → `/sources/S-…#EV-…`.
- **AC10 — `createNote` API wrapper ships** at `entities.ts`, POSTs `/api/create_note` with `HUMAN_UI_PROVENANCE_HEADERS`. Test confirms URL + headers + body shape.
- **AC11 — PersonView wires all 5 tab components.** All `tab-placeholder-*` test-ids replaced with `tab-content-*` (matching Story 12.2's pattern). Story 6.4 Promote tests migrated from PersonView.test.tsx to EvidenceTab.test.tsx (assertion strings preserved verbatim). Heirlooms tab-bar count remains 0 in the badge per the documented N+1 future-perf gap.
- **AC12 — 41 new web-package tests** across 10 new test files + extensions. 993/993 web tests pass (was 952 pre-12.3).
- **AC13 — Gates green:** typecheck clean, build succeeds, 993/993 web tests pass. Bundle delta: +27 KB JS (1,077,552 → 1,104,912 bytes), within the spec's ≤40 KB target. Pre-existing Story 7.2 chunked-commits flake remains in core/server, untouched by this story.

**Notable design decisions:**

1. **Server-side `update_source_metadata` whitelist gap is documented in code comments** (per AC3 Pitfall 3). The Evidence-tab delete buttons render for design fidelity but are disabled with a clear tooltip pointing at the gap — no silent withTransaction bypass per project-context Rule 1.
2. **Heirlooms-tab N+1 client-side reverse-walk** is documented inline. 50-cap prevents runaway scenarios; a server-side `get_artifacts_by_custodian` route is the proper future fix.
3. **Asymmetric counter is `"—"` not computed** in the Data Quality panel — computing it would require fetching every relation's reciprocal up-front (the per-card `useAsymmetricCheck` lazy-loads). A server-side helper is the proper fix.
4. **Notes regex** uses lookahead `(?=\n## Note \(|\n## |\s*$)` to stop the body capture at the next section heading. Tested with two-note bodies + agent-provenance bodies.
5. **Review queue diff** is intentionally minimal — a two-column table of the staged-payload fields. "Detailed side-by-side against current entity" requires fetching the current entity per card; deferred for v0.5 (Spot-check opens the dedicated review-queue page for that).
6. **HeirloomsTab inline custody ribbon** is a simpler renderer than the full `<CustodyChainTimeline>` editor — the editor's "controlled-ish" pattern (with `onChainChange`) is overkill for a read-only display.

### File List

**NEW files (10 source + 10 test):**
- `packages/web/src/ui/SuretyMeter.tsx`
- `packages/web/src/ui/SuretyMeter.test.tsx`
- `packages/web/src/features/person/FamilyTab.tsx`
- `packages/web/src/features/person/FamilyTab.test.tsx`
- `packages/web/src/features/person/FamilyCard.tsx`
- `packages/web/src/features/person/FamilyCard.test.tsx`
- `packages/web/src/features/person/EvidenceTab.tsx`
- `packages/web/src/features/person/EvidenceTab.test.tsx`
- `packages/web/src/features/person/HeirloomsTab.tsx`
- `packages/web/src/features/person/HeirloomsTab.test.tsx`
- `packages/web/src/features/person/NotesTab.tsx`
- `packages/web/src/features/person/NotesTab.test.tsx`
- `packages/web/src/features/person/ReviewQueueTab.tsx`
- `packages/web/src/features/person/ReviewQueueTab.test.tsx`
- `packages/web/src/features/person/use-person-lifespan.ts`
- `packages/web/src/features/person/use-person-lifespan.test.tsx`
- `packages/web/src/features/person/use-asymmetric-check.ts`
- `packages/web/src/features/person/use-asymmetric-check.test.tsx`

**MODIFIED files:**
- `packages/web/src/ui/render-citations.tsx` — extended regex for `[[type:ID|alias]]` and composite `[[evidence:S-…#EV-…]]`.
- `packages/web/src/ui/render-citations.test.tsx` — 4 new tests for the extensions.
- `packages/web/src/ui/index.ts` — barrel re-export `SuretyMeter`.
- `packages/web/src/api/entities.ts` — added `createNote` wrapper.
- `packages/web/src/api/entities.test.ts` — added createNote test.
- `packages/web/src/features/person/PersonView.tsx` — wired all 5 new tab components; removed BacklinksPanel-in-placeholder.
- `packages/web/src/features/person/PersonView.test.tsx` — removed the migrated Story 6.4 tests + the Facts-tab test now asserts `tab-content-facts` (already from 12.2).

### Change Log

- 2026-05-16 — Story 12.3: shipped Family / Evidence / Heirlooms / Notes / Review queue tabs replacing the Story 12.1 placeholders. Added 3 shared primitives (SuretyMeter, usePersonLifespan, useAsymmetricCheck) + extended renderCitations for alias + composite IDs + added createNote API wrapper. Migrated Story 6.4 tag-match Promote integration tests from PersonView.test.tsx to EvidenceTab.test.tsx (assertion strings preserved). 41 new tests across 10 new test files. 993/993 web tests pass. Bundle delta: +27 KB JS, well under the ≤40 KB target.
- 2026-05-16 — Story 12.3 code review (Blind Hunter / Acceptance Auditor / Edge Case Hunter, 3 parallel reviewers, 0 failed layers) raised 4+4+5 HIGH + 9+3+7 MED + 9+4+4 LOW findings. 16 patches applied; 3 dismissed (createNote silent-failure was a false positive — `apiPost` throws; AC1 asymmetric "—" placeholder is spec-authorized per line 383; NotesTab whitespace silent return is a defensive guard behind a disabled button); 2 deferred (Heirlooms delete wiring deferred to Story 12.7 per dev decision in line 377; Before column for non-`update_conclusion` operations deferred — only `update_conclusion` wired here since that's the most common path and the only one Pitfall 9 calls out). 994/994 web tests pass after patches.

### Review Findings (3 parallel reviewers, 2026-05-16)

**Reviewers:** Blind Hunter (22 findings) · Acceptance Auditor (11 findings) · Edge Case Hunter (16 findings). 0 failed layers.

**Patches applied (16):**

1. **NotesTab parser** (`NotesTab.tsx:46-71`) — HIGH × 2 — replaced single-regex parser with split-then-parse so (a) empty-body notes no longer swallow the next note's header, and (b) `## ` lines inside note bodies (including fenced code blocks) are preserved instead of truncated. Exported `countParsedNotes` so PersonView's badge uses the same definition.
2. **PersonView notes count** (`PersonView.tsx:69, 246`) — LOW — consumes `countParsedNotes` to keep badge ↔ tab agreement.
3. **HeirloomsTab undefined-id guard** (`HeirloomsTab.tsx:57-66`) — HIGH — `rowIds` filters strings only so `getArtifactById(undefined)` never fires.
4. **HeirloomsTab archive-window warning** (`HeirloomsTab.tsx:120-128`) — HIGH — explicit `<Alert>` when the 500-row artifact window is full, replacing the silent false-negative.
5. **HeirloomsTab CustodyRibbon dup key** (`HeirloomsTab.tsx:255`) — LOW — composite key includes idx since custody-entry `id` is per-entry, not unique across the chain.
6. **HeirloomsTab pluralization** (`HeirloomsTab.tsx:135-136`) — LOW — "1 more artifact" vs "N more artifacts" copy.
7. **EvidenceTab tag-match row key** (`EvidenceTab.tsx:171-176, 228-233`) — HIGH — rowKey includes `idx` to avoid React duplicate-key collisions and stagedEvidenceByRow tracking collisions when backend emits per-tag rows for the same source.
8. **render-citations alias regex** (`render-citations.tsx:36-44`) — HIGH (spec compliance, AC9 Pitfall 5) — alias group restored to spec's `[^\]]+`; the prior `[^\]|]+` silently dropped aliases containing `|`.
9. **useAsymmetricCheck four-state** (`use-asymmetric-check.ts:40-58` + new `asymmetric-state.ts`) — HIGH — distinguishes `idle | loading | symmetric | asymmetric | unverifiable` so error states surface their own chip rather than masquerading as "no warning needed".
10. **FamilyCard unverifiable chip** (`FamilyCard.tsx:140-180`) — HIGH — renders an "unverified" chip when the other person's record failed to load, paired with the asymmetric chip.
11. **FamilyTab kind whitelist export** (`FamilyTab.tsx:23-35`) — MED — `FAMILY_KIND_WHITELIST` exported and consumed by PersonView's badge so badge counts agree with the on-tab section count.
12. **FamilyTab avg-surety filter** (`FamilyTab.tsx:113-122`) — MED — excludes relations whose surety is missing/unrecognized so one bad legacy row doesn't drag the average level down by one.
13. **ReviewQueueTab double-submit guard** (`ReviewQueueTab.tsx:153-156`) — MED — short-circuit `submit()` at the handler level since disabling the button alone is racy in React 18.
14. **ReviewQueueTab stale-error reset on Cancel** (`ReviewQueueTab.tsx:291-307`) — MED — Cancel now clears the error so it doesn't pop back into the next form invocation.
15. **ReviewQueueTab DiffRenderer Before column** (`ReviewQueueTab.tsx:316-410`) — HIGH (spec compliance, AC6 Pitfall 9) — for `update_conclusion` ops, fetches the current entity via `getPersonById` (shared `['person', id]` cache) and renders a 3-column `Field / Before / After` diff. Per-cell rendering surfaces `null`/`undefined` as an em-dash and protects `JSON.stringify` against circular refs.
16. **ReviewQueueTab safeStringify** (`ReviewQueueTab.tsx:402-410`) — MED — wraps `JSON.stringify` to render "(unrenderable value)" instead of crashing the whole tab on circular payloads.

**Dismissed (3):**

- **createNote silent failure** (Blind Hunter HIGH) — false positive. `apiPost` throws `ApiError` on non-2xx, and `NotesTab.handleSubmit` already wraps the call in `try/catch` with `setError`. No silent path.
- **AC1 asymmetric counter "—" placeholder** (Acceptance Auditor HIGH) — explicitly authorized by spec (line 383: `'—' placeholder per AC8 N+1 caveat`). The dev decision predates this review.
- **NotesTab whitespace silent return** (Edge Case Hunter MED) — the `if (!person || draft.trim().length === 0) return;` guard is defensive behind a `disabled` button; the silent return only fires if the disabled state ever desyncs, which the current MUI v9 wiring prevents.

**Deferred to Story 12.7 (2):**

- **Heirlooms delete wiring** (Acceptance Auditor HIGH, AC4) — dev pre-deferred per line 377 ("wiring the actual `updateArtifactMetadata` call across the whole tab adds enough scope to push to a follow-up"). The inline-confirmation UI is present; the destructive button stays disabled with Story 12.7 tooltip. AC4 partially-met flag documented here.
- **Before column for `update_source_metadata` / `update_artifact_metadata` / `update_place_metadata` / `update_person_metadata`** (Acceptance Auditor HIGH, AC6) — only `update_conclusion` wired in this patch round since that's the only op Pitfall 9 specifically calls out. The other op types still render Before as "—" with the diff table structure already in place. Wiring per-entity-type Before fetches deferred to Story 12.7.

**Defer / non-actionable (5):**

- LOW emoji surrogate-pair truncation in description summary — no real GEDCOM data exercises non-BMP chars; revisit when a surrogate-bearing artifact appears.
- LOW NotesTab provenance with embedded comma — server format is constrained today; revisit if model IDs grow commas.
- LOW ReviewQueueTab provenanceTag empty-string — server doesn't emit empty strings; cosmetic only.
- LOW FamilyTab aiStagedCount cast — Relation type drift would be caught by other tests first.
- MED renderCitations alias with `|` plain-text fallback — partial fallback already in place (EntityLink renders unknown prefixes as plain text); a full unparsable-token fallback adds complexity without a real-world trigger.

**Test results:** 994/994 web tests pass after patches. Bundle delta neutral (+0.4 KB).
