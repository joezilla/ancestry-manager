# Epic 12 — Person Profile Redesign & Editing (Implementation Roadmap)

**Status:** drafted 2026-05-15. Interim epic inserted between Story 8.3 (done) and the remaining Epic 8 backlog (Stories 8.4 Backlinks Panel + 8.5 Embedded Smart Group). Approve via `/bmad-correct-course` to fold formally into `epics.md` + `sprint-status.yaml`.

**Source design package:** `design/design_handoff_rootline_person_profile/`
**Data-model reference:** `ancestry-person-model` skill output (skill loaded for this analysis)

---

## Why an interim epic

The current PersonView (`packages/web/src/features/person/PersonView.tsx`) is a 60-line bare scaffold — name + lifespan + FactsPanel + BacklinksPanel. The design package delivered a **pixel-perfect, high-fidelity** 7-tab person-centric experience including:

- A rich identity header (portrait + relationship kicker + vitals strip)
- 7 tabs (Overview · Facts · Family · Evidence · Heirlooms · Notes · Review queue · Life story locked)
- Full edit flows for core profile and relationships
- 4 modal upload/add flows (Photo · Source · Artifact · Add relative)
- Conflict preservation, surety as visual signal, three-layer evidence chain, time-bounded qualifiers, place temporal validity, AI-staged write banners, custody chains, inline citation rendering

**The data layer already supports almost all of this.** The schema (`person.schema.json`, `conclusion.schema.json`, `frontmatter-base.schema.json`) carries every field the design needs. The gap is two-fold:

1. **Read surfaces** — the existing PersonView surfaces ~15% of available person data. The design surfaces ~100%.
2. **Write operations** — we have `update_conclusion`, `create_evidence`, `create_note`, but NO operations to edit `Person.display_name` / `sex` / `tags` / `visibility` / `ancestry_record_id`, NO operation to add new Conclusions to a Person, NO operation to add/edit/delete entries in `Person.relations[]`, NO operation to create a new Person from scratch, and NO operation to attach a portrait photo. These are load-bearing for the edit pages.

---

## Existing data infrastructure (what we already have)

| Design element | Backed by | Status |
|---|---|---|
| Identity name + lifespan | `Person.display_name`, `conclusions[fact='born'/'died']` | ✅ data exists; UI bare |
| Relationship kicker ("Your great-grandmother") | derived from `LINEAGE` in design = `Person.relations[]` + recursive traversal | ❌ no helper yet |
| Portrait | `Person.portrait_attachment_id` | ❌ field missing from schema |
| Vitals strip (BORN…DIED…age) | `conclusions[fact='born'/'died']` with DateValue | ✅ data exists |
| Surety chip | `Conclusion.surety` (5-level) | ✅ schema; ❌ visual chip primitive |
| Provenance badge | `Conclusion.created_by`, `updated_by` (human/agent) | ✅ data; ✅ `ProvenanceBadge` UI primitive |
| DateValue precision rendering | `DateValue` (5 precisions) | ✅ data; ✅ `format-precise-date` helper |
| Three-layer evidence chain | `Source.evidence[]` + `Conclusion.evidence_refs[]` ("S-…#EV-…") | ✅ schema; ❌ chain UI |
| Place pill with temporal validity | `Place.historical[]` (`{from, to, name}`) | ✅ schema; ❌ resolver helper |
| LifeArc with surety saturation wash | derived from `Conclusion.year` + `Conclusion.surety` averages | ❌ no calc; no SVG primitive |
| Timeline with timebound bars | `Conclusion.qualifiers.{start_time, end_time}` | ✅ schema; ❌ rail UI |
| ConflictCard (split layout) | Multiple `Conclusion`s with same `fact` + `preferred` flag | ✅ schema; ✅ `ConflictPair` component (Story 2.6 — partial) |
| Family tab cards | `Person.relations[]` + `usePersonName` lookups | ✅ data; ❌ FamilyCard UI |
| Evidence tab (Sources → Evidence rows → conclusions) | `Source.evidence[].subject_refs[]` reverse lookup | ✅ data; ❌ Source-grouped UI |
| Heirlooms tab + custody ribbon | `Artifact.custody_chain[]` reverse-indexed by Person | ✅ schema; ❌ ribbon UI |
| Notes tab + inline citation pills | `## Note` sections in Person body; `[[type:ID]]` syntax | ✅ data; ❌ markdown render + citation chip |
| Review queue (AI-staged) | `staged_writes` table; existing `staged-writes-stream` SSE (Story 7.6) | ✅ pipeline; ❌ person-scoped filter |
| Categories on a person | `Person.tags[]` with `category:` prefix (Story 8.3) | ✅ done |
| SmartGroup membership | derived via FTS5 against Person body/display_name | ✅ index; ❌ "appears in" helper |
| AI-staged proposal banner | `list_staged_writes` filtered by `target_entity=P-…` | ✅ route; ❌ banner UI |
| Living person privacy | `Person.living` (boolean) | ❌ field missing; design needs it |

---

## Backend operations gap (what we need to ADD)

### NEW operations

1. **`create_person`** — direct-execute (kind:'human') OR staged via MCP. Args: `display_name` (required), `sex`, `ancestry_record_id`, `visibility`, `tags`. Initial `conclusions[]` and `relations[]` empty.

2. **`update_person_metadata`** — patches `display_name`, `sex`, `ancestry_record_id`, `visibility`, `tags`, `living`. Mirrors `update_source_metadata` pattern. Both staged (MCP) and direct-execute (HTTP from edit page) flows.

3. **`create_conclusion`** — adds a new entry to `Person.conclusions[]`. Args: `target_entity` (PersonId), `fact`, `value`, `surety`, `evidence_refs`, `preferred`, `reasoning`, `qualifiers`. Updates other Conclusions with same `fact` to set `preferred:false` if this one is `preferred:true` (atomic on-write).

4. **`update_person_relations`** — add/edit/delete in `Person.relations[]`. Three sub-modes:
   - **add** — `{kind, other_id, surety, qualifiers, reasoning, evidence_refs}`
   - **update** — patch an existing relation by index OR by `(kind, other_id)` composite key
   - **delete** — by index OR composite key
   - **Auto-mirror flag** — optional; when true, fires a paired write on the other person with reversed `kind` (parent→child, spouse→spouse, etc.). The spec says "not auto-mirrored in storage" — so auto-mirror is a UX convenience but each direction is its own operation with its own provenance.

5. **`attach_portrait_to_person`** — links an attachment (image stored under `attachments/img/`) as the Person's portrait. Schema needs a new `Person.portrait_attachment_id?` field. Argues for sharing the upload pipeline with `upload_attachment` (Story 6.1) — the new op is the "set as portrait" affordance after upload.

### EXTENDED operations

6. **`update_conclusion`** (existing) — extend to support setting `preferred:true` with atomic flip of siblings to `preferred:false`. Currently it patches a single Conclusion by ID; the design's "preferred toggle" needs the cross-conclusion semantics.

7. **`update_source_metadata`** (existing) — confirm it supports the source-upload modal's full field set (collection, repository, captured_date, call_number, source_type). Likely yes via the existing patch shape; verify.

### SCHEMA changes (small)

8. **`Person.portrait_attachment_id?`** — new optional field in `person.schema.json`. ULID of an attachment under `attachments/img/`.

9. **`Person.living?`** — new optional boolean field. The `LivingToggle` on the death-section editor needs a persistent flag so death conclusions can be hidden without deleting them.

Each schema change is forward-compatible (additive); no migration script needed (existing data has neither field, which is valid because both are optional).

---

## Stories — sequenced for incremental shipping

7 stories. Each shippable on its own (no story leaves the SPA broken). Order roughly: visual scaffold → read tabs (incrementally) → write-side operations → edit pages → modals.

### Story 12.1 — Visual scaffold + Identity header + tab bar + Overview tab

**Scope:**
- Align `rootlineTheme.ts` with `colors_and_type.css` (M3-inspired tokens — primary forest green, secondary amber patina, tertiary slate blue, neutral warm paper, semantic + surety colors).
- Wire `Instrument Serif`, `DM Sans`, `JetBrains Mono`, `Material Symbols Rounded` into `index.html` (Story 3.5.1 already did some of this — verify and complete).
- New `EnrichedIdentityHeader` component: 140×140 circular portrait (placeholder for now — Story 12.7's photo upload completes it), relationship kicker, serif name with italic surname in `--primary-30`, lifespan vitals strip, action buttons (share / print / more / **Edit profile**).
- New `TabBarV2` component with 7 tabs + count badges + active-tab underline + sticky positioning.
- New `OverviewTab` content: "At a glance" header with "Show as recorded" toggle, 3 vital cards (Born / Died / Surety profile), 3-pillar mini-cards (MiniTimeline / MiniSources / MiniRelations), Archive snapshot 5-card grid.
- New `StagedWritesBanner` (collapsed by default) filtered by `target_entity=P-<id>` via existing `/api/list_staged_writes`.
- Replace `packages/web/src/features/person/PersonView.tsx` body — keep the existing data-fetching shape (`use-person-detail`); render the new layout.

**Data sources (no new backend):**
- `Person.display_name`, `Person.conclusions[]` (already loaded)
- `get_backlinks` for "mentions" count
- `list_staged_writes?target_entity=P-…` for staged-writes banner
- `listCategories` for category chips (read-only; click navigates to `/categories/:tag`)

**New helper (frontend):**
- `useLineagePath(personId)` — recursive relations traversal to derive "Your great-grandmother" kicker. Solo-user N is bounded; can be a synchronous walk over `Person.relations[]` cached via TanStack Query.
- `Place` resolver helper for historical-name rendering (e.g., "Skibbereen (1894 — UKGBI)"). Reads `Place.historical[]`.

**Tests:** ~15 — identity header rendering, tab bar active state, Overview vital cards, staged-writes banner expand/collapse, lineage kicker resolution.

**Out of scope:** Photo upload (Story 12.7), the other 6 tab contents (Stories 12.2 / 12.3), edit pages (Stories 12.5 / 12.6).

---

### Story 12.2 — Facts tab (LifeArc + Timeline + ConflictCard + Evidence Peek)

**Scope:**
- New `LifeArcV2` component: SVG-based gradient lifeline from earliest year (first born conclusion) to latest year (death or "living"). 5-year bucket surety-saturation wash (opacity 0.08–0.78 from `average(buckets.facts.map(c=>c.surety))`). Decade tick marks. Colored event dots (`birth/death=primary`, `marriage=secondary`, `emigration=tertiary`, `residence/other=neutral`). Meta line below: "year · age · fact count · sparse periods · year".
- New `TimelineV2` component: vertical rail with year+age gutter. Each `FactCard` has surety-tinted 3px left edge, citation pills, AI-staged tertiary tint, conflict split layout. Family events render with dashed border + "Family event" tag.
- New `CitationPill` component: hoverable; summons `EvidencePeek` floating panel (fixed top-right) with source thumbnail, dashed Region rectangle overlay, transcribed Evidence statement as pull-quote, `S-…#EV-…#REG-…` mono IDs.
- Reuse existing `ConflictPair` (Story 2.6) — verify it matches the design's split layout or extend.
- "Add fact" tonal button — opens edit flow (deferred to Story 12.5; show disabled until then with helpful tooltip).

**Data sources (no new backend):**
- `Person.conclusions[]` — primary loop
- `Source.evidence[]` reverse-lookup via existing `getSourceById` for citation peek
- Place historical-name resolver helper (introduced in 12.1)

**New helper (frontend):**
- `useSourceById(id)` TanStack hook (reads via existing `/api/get_entity`)
- LifeArc bucketing helper: `bucketConclusionsBy5Years(conclusions, span)` → `{[startYear]: {surety_avg, fact_count}}`
- "Decade tick" helper

**Tests:** ~20 — LifeArc rendering with deterministic conclusions, Timeline FactCard variants (preferred / alternate / conflict / AI-staged / family-event), CitationPill hover triggers Peek, peek renders source thumb + statement, click-out dismisses.

**Out of scope:** Editing facts (Story 12.5).

---

### Story 12.3 — Family + Evidence + Heirlooms + Notes + Review queue tabs

**Scope (five tabs, one story — they all reuse the same backend reads and share patterns):**

**Family tab:**
- `FamilyCard` per Person reference: avatar, role kicker, lifespan, qualifier ("1916 — 1956 (his death)"), surety meter, citation count, asymmetric warning, AI-staged badge, merge-candidate warning.
- Sections: Parents (3-col + Add slot), Spouse (single + Add), Children (3-col + Add), Siblings (3-col + Add), Extended (empty-state callout).
- Data quality panel at bottom: asymmetric, merge candidates, AI-staged, DND, average surety counters.
- "Edit relationships" header CTA → links to `/people/:id/edit-relationships` (Story 12.6).
- "Add parent/child/sibling/spouse" → opens `AddRelativeModal` (Story 12.7).

**Evidence tab:**
- Source cards grouped by `Source.id`. Each card header: source title + delete button. Each evidence row: subject pill + statement + delete button + inline confirmation panel.
- "Sources that mention but aren't yet wired to a conclusion" callout — secondary-95 dashed background, "Extract facts" CTA.
- Delete = soft-delete via `update_source_metadata` (mark evidence as deleted; preserve in canonical store with provenance).

**Heirlooms tab:**
- `HeirloomsPanel`: list of `ArtifactCard` for artifacts where this Person appears in `custody_chain[]`. Card body: icon tile, title, summary, horizontal custody ribbon (avatars + year ranges + arrows; current custodian highlighted).
- Delete button + inline confirmation.
- "Add artifact" → opens `ArtifactUploadModal` (Story 12.7).

**Notes tab:**
- `NotesFeed`: parses Person body for `## Note (timestamp, provenance)` sections; renders each entry with provenance tag, date, and body.
- Inline citation pills: parser for `[[person:P-…]]`, `[[source:S-…]]`, `[[artifact:A-…]]`, `[[evidence:S-…#EV-…]]`, `[[conclusion:P-…#CO-…]]`, `[[place:PL-…]]`, `[[event:E-…]]`, with `|alias` support. Renders as entity-tinted chips that resolve to detail links.
- "Add note" → uses existing `create_note` operation (Story 1.x).

**Review queue tab:**
- Person-scoped staged-write list filtered by `target_entity=P-<id>`. Each card has surety meter, before→after diff, reasoning paragraph, prompt-template metadata footer, Spot-check / Reject / Accept buttons.
- Uses existing `bulk-approve` / `bulk-reject` / `approve-staged-write` / `reject-staged-write` routes.

**Data sources (no new backend):**
- `Person.relations[]` + `usePersonName(other_id)` for FamilyCards
- `get_backlinks?id=P-…` for sources mentioning this person → groups by Source
- `query?type=artifact` filtered to artifacts where `custody_chain[].person_id === <person>` (need server-side filter or client-side reverse-walk)
- Person body markdown parsing (no API; client-side regex parse on body)
- `list_staged_writes?target_entity=P-…`

**Possible backend extension:**
- `get_backlinks` may not currently surface artifacts whose custody chain references the person. If not, either extend `get_backlinks` or add a new helper. Verify before writing the story.

**Tests:** ~25 — FamilyCard variants, Evidence tab grouping + delete confirmation, custody ribbon rendering, notes parser handles all citation forms, review queue accept/reject from person-scoped view.

**Out of scope:** Edit-relationships page (Story 12.6), modals (Story 12.7).

---

### Story 12.4 — Backend operations: `create_person` + `update_person_metadata` + `create_conclusion` + `update_person_relations` + `attach_portrait_to_person`

**The load-bearing backend gap.** Without this, Stories 12.5/12.6/12.7 cannot ship.

**Scope:**

1. **Schema extensions** (additive, no migration):
   - `Person.portrait_attachment_id?: string` (ULID of attachment under `attachments/img/`)
   - `Person.living?: boolean` (default `false`)
   - Update `person.schema.json`; bump nothing (additive).

2. **`create_person` operation:**
   - Args: `display_name` (required, ≤200 chars, control-char sanitized), `sex?`, `ancestry_record_id?`, `visibility?`, `tags?`, `living?`.
   - Buildpayload: `{ person_id: newPersonId(), display_name, sex, ancestry_record_id, visibility, tags, living, created_by: provenance }`.
   - Apply: `tx.writeEntity('person', { frontmatter: { ...newFrontmatterBase(...), display_name, ...optional, conclusions: [], relations: [] }, body: '' })`.
   - Both **staged** (MCP) and **direct-execute** (HTTP from "Create new" mode in `AddRelativeModal`) flows. Registry-driven for the MCP path; route handler for the direct path.

3. **`update_person_metadata` operation:**
   - Patches `display_name`, `sex`, `ancestry_record_id`, `visibility`, `tags`, `living` (only the fields present in the patch).
   - Mirrors `update_source_metadata`: whitelist editable fields, reject extras, validate per field, read existing entity, merge, write.
   - Same dual MCP-stage + HTTP-direct shape.

4. **`create_conclusion` operation:**
   - Args: `target_entity` (PersonId), `fact`, `value`, `surety`, `evidence_refs?`, `reasoning?`, `qualifiers?`, `preferred?`.
   - Mirrors `update_conclusion` but APPENDS to `target.conclusions[]` rather than patches by ID.
   - **Atomic preferred-flip**: if `preferred:true`, all sibling Conclusions with same `fact` get `preferred:false` in the same write transaction.
   - Surety-divergence rule: if `surety` differs from cited evidence by >1 step, `reasoning` required (per design behavior #2).

5. **`update_person_relations` operation:**
   - Three sub-modes via discriminated args:
     - `action: 'add'` — `{kind, other_id, surety, evidence_refs?, qualifiers?, reasoning?}`. Appends to `Person.relations[]`.
     - `action: 'update'` — `{relation_index OR (kind, other_id), patch: {...}}`. Patches one entry.
     - `action: 'delete'` — `{relation_index OR (kind, other_id)}`. Removes one entry.
   - **Optional auto-mirror flag** — when true, the operation queues TWO writes (this person AND the `other_id` person) in one `withTransaction()`. Both directions get distinct provenance (the user's action), but their surety values default-mirror. The schema-spec wording "not auto-mirrored in storage" is preserved because both writes are explicit in the operation; the UX convenience is the dual-fire, not a silent sync.

6. **`attach_portrait_to_person` operation:**
   - Args: `person_id`, `attachment_id` (must reference an existing attachment under `attachments/img/`).
   - Validates: attachment file exists on disk, attachment image MIME (jpg/png/heic/tiff), file size ≤ 25 MB (matches design hint).
   - Patches `Person.portrait_attachment_id` to the given id.
   - The actual photo upload reuses existing `upload-attachment.ts` (Story 6.1). This op is the "set as primary portrait" finalizer.

7. **Operation registry registration** — register all 5 ops in `buildDefaultRegistry()`.

8. **MCP tool surface extension** — each op gets an MCP tool registered in `mcp-tools/register.ts`. The 21-tool count from Story 7.7 jumps to **26** — call this out explicitly in the story.

9. **Route registration** — for each op, a `POST /api/<op_name>` route via the existing write-route-helper pattern. Plus the HTTP-direct mode for `create_person` (when used from `AddRelativeModal` in "Create new" mode without AI provenance).

**Tests:** ~40 — for each of the 5 operations: parseArgs validation cases (8 per op average), apply round-trip, MCP tool dispatch, HTTP route happy + error paths. Plus integration: create_person → update_person_metadata → create_conclusion → update_person_relations chain.

**Out of scope:** SPA wiring (Stories 12.5+).

---

### Story 12.5 — Edit core profile page (`/people/:id/edit`)

**Scope:**
- New route: `/people/:id/edit` → `EditCoreProfilePage` component.
- Sticky `EditHeader` (breadcrumb back to profile + save status pill with pulsing-amber dirty / success-check saved).
- Sticky `SaveBar` (pending-change count in serif, attribution, Preview / Discard / Save buttons).
- Four sections, each a paper-surface card:
  1. **How we say her name** — list of `NameFormCard` (Conclusion editors for `fact:'name'`). Each card: name TextField, form picker (maiden/married/anglicized/diminutive/religious/other), `DateValueEditor` for "when in use," Preferred toggle (one per fact), SuretyControl (5-bar clickable), citation chips, provenance footer. "Add name form" appends a new Conclusion via `create_conclusion`.
  2. **Sex** — 4-tile chooser, "as recorded" text field, SuretyControl, citations. Uses `update_person_metadata` (sex field) + optionally `create_conclusion` for the as-recorded annotation.
  3. **Born** — list of `VitalConclusionCard` (one preferred + alternates for `fact:'born'`). Each card: `DateValueEditor` (precision segmented control + dynamic fields per design), `PlaceEditor`, preferred toggle, SuretyControl, citation chips, reasoning textarea. "Add competing interpretation" → `create_conclusion`.
  4. **Died** — same shape as Born. Gated by `LivingToggle` (persists `Person.living=true` via `update_person_metadata`); when true, death conclusions hide.

- New `DateValueEditor` shared primitive (also used by Story 12.6) — segmented control for the 5 precisions + dynamic fields. Extension of existing `DateInput` (Story 5.2).
- New `PlaceEditor` shared primitive — search box → PersonPicker-style picker over `query?type=place`; selected place renders as a pill with "Change" button.
- New `SuretyControl` — clickable 5-bar variant of existing `SuretyMeter`.
- Save invokes the appropriate Story-12.4 operation(s) batched in one logical transaction. Idle dirty state warns on navigation away.

**Data sources:**
- `Person.conclusions[]` for current state
- `query?type=place` for PlaceEditor
- `get_entity` for cite-source resolution in citation chips
- Operations from Story 12.4 for writes

**Tests:** ~20 — each section's edit flow, dirty state propagation, preferred-toggle exclusivity, surety-divergence reasoning required, save fires the right ops, discard reverts.

**Out of scope:** Edit-relationships page (Story 12.6), modals (Story 12.7).

---

### Story 12.6 — Edit relationships page (`/people/:id/edit-relationships`)

**Scope:**
- New route: `/people/:id/edit-relationships` → `EditRelationshipsPage`.
- Same `EditHeader` + `SaveBar` chrome as Story 12.5.
- Five sections: Parents, Spouses & partners, Children, Siblings, Extended (guardian/ward/godparent/godchild). Each is a `RelEditSection` rendering `RelationEditCard`s.
- Each `RelationEditCard`:
  - `PersonPicker` — searchable list with avatar + lifespan. Selected: green-tinted pill with "Change" button. Search uses `/api/search?text=<q>&type=person`.
  - `RelationKindPicker` — segmented control (locked to the section's kind; selectable in Extended).
  - `QualifierEditor` — `{start_time, end_time, reason_ended?}` ("his death", "divorced").
  - `Reasoning` textarea.
  - `SuretyControl`, `EvidenceChips`.
  - **Auto-create reverse link** checkbox card explicitly names the OTHER person + reverse kind ("Also record: P-DANIEL → child → P-MARGARET").
  - `ProvenanceFooter`.
- AI-staged links: tertiary-90 gradient + "AI-staged" pill.
- Add / edit / delete invokes `update_person_relations` from Story 12.4 with the right action mode and optional auto-mirror.

**Data sources:**
- `Person.relations[]` for current state
- `searchEntities({text, type:'person'})` for PersonPicker
- `get_entity` for related-person details
- Operations from Story 12.4

**Tests:** ~15 — add relation with auto-mirror writes both directions, edit relation patches by composite key, delete relation works, asymmetric warning surfaces, AI-staged pill shows for staged relations.

**Out of scope:** AddRelativeModal (Story 12.7) — that's the inline "Add parent/child/sibling" from the Family tab; this story's page is the full-detail editor.

---

### Story 12.7 — Person-centric modals (Photo + Source upload v2 + Artifact upload v2 + Add relative)

**Scope:**

**`PhotoUploadModal`:**
- Triggered by camera-icon overlap on portrait.
- Empty state: dashed warm drop zone with cloud-upload icon, "Drag a photo here / Choose a file" CTA, "JPG/PNG/HEIC/TIFF · up to 25 MB · scans welcome" hint, three educational tip cards.
- Filled state: live preview stage + three mock-display previews (tree node, profile header, avatar) sized as they'll appear, caption field + year-taken field + source-link dropdown + "Use as primary portrait" toggle + filename/size row.
- Validation: reject non-images + files > 25 MB with red banner.
- On save: uploads via existing `upload-attachment` route, then fires `attach_portrait_to_person` (Story 12.4) if "Use as primary portrait" is set.

**`SourceUploadModal` (two-step):**
- Step 1 — Upload & classify: drop zone, 9-tile source-type picker (Parish register / Census / Marriage record / Death record / Passenger list / Newspaper / Letter / Photograph / Other), fields (title, collection, repository, date of event, date captured, call number).
- Step 2 — First evidence (optional): tertiary-tinted intro, image preview with "Click an area later to anchor this evidence to a Region" tag, evidence statement textarea, subject chips (pre-seeded with the focal person), skip note.
- Footer primary button morphs: "Continue →" → "Save source & evidence" / "Save source".
- Uses existing `create_source` (Story 1.7) for the source row + existing `create_evidence` (Story 1.x) for the optional evidence write.

**`ArtifactUploadModal`:**
- Top row: 200×200 photo dropzone (tinted by selected kind, with giant faint icon backdrop) + name input + 9-tile kind picker (Book/bible / Photo / Jewelry / Letter / Medal / Clothing / Tool / Furniture / Other).
- Description + inscription rows.
- Custody chain section — vertical timeline rail (`--primary-70 → --secondary-70` gradient), three nodes: Origin (year / from PersonPicker / how-acquired select), Margaret's hold span (amber pill with live year span), Destination (toggle Passed on / Don't know yet).
- Uses existing `create_artifact` (Story 4.1).

**`AddRelativeModal`:**
- Triggered by Family tab's "Add parent/child/sibling/spouse" slots OR Edit Relationships page's "Add" buttons.
- Parameterized by `kind` — title and copy adapt.
- 2-tile mode toggle: **From your tree** (PersonPicker via `/api/search`) vs **Create new** (given/surname/birth/death/sex fields + 4-tile sex picker).
- Relationship details: SuretyControl, qualifier `{start_time, end_time, reason_ended}`, reasoning textarea, Auto-create reverse link checkbox card.
- On save:
  - "From your tree" mode → `update_person_relations(action:'add')` with optional auto-mirror.
  - "Create new" mode → `create_person` first (Story 12.4), then `update_person_relations(action:'add')` with the new id.

**Shared:** All four modals use the `.scrim` + `.pum` pattern (per design), close-on-click-outside, Cancel/X close, Save fires `onSave` then closes.

**Data sources / operations:**
- Existing: `upload-attachment`, `create_source`, `create_evidence`, `create_artifact`, `search`, `get_entity`
- Story 12.4: `create_person`, `update_person_relations`, `attach_portrait_to_person`

**Tests:** ~25 — Photo modal validation + portrait attach, Source modal step transitions + skip-evidence, Artifact custody chain editor, AddRelativeModal both modes + auto-mirror.

**Out of scope:** Editing existing photos/sources/artifacts beyond the modals (those are separate views).

---

## Summary table

| Story | What ships | Backend dependency | Estimated impact |
|---|---|---|---|
| **12.1** | Visual scaffold + Identity header + tab bar + Overview tab | none (reuses existing reads) | ~12 new files; ~15 tests; theme alignment |
| **12.2** | Facts tab — LifeArc + Timeline + ConflictCard + Citation Peek | none (reuses existing reads) | ~10 new files; ~20 tests |
| **12.3** | Family + Evidence + Heirlooms + Notes + Review queue tabs | optional: extend `get_backlinks` for artifact custody-chain reverse lookup | ~15 new files; ~25 tests |
| **12.4** | 5 new server ops + 2 schema additions | this story IS the backend gap | ~10 new server files; ~40 tests; 5 new MCP tools (21 → 26) |
| **12.5** | Edit core profile page | depends on 12.4 | ~12 new files; ~20 tests |
| **12.6** | Edit relationships page | depends on 12.4 | ~10 new files; ~15 tests |
| **12.7** | 4 modals (Photo, Source v2, Artifact v2, Add relative) | depends on 12.4 | ~12 new files; ~25 tests |

**Approximate totals:** ~80 new files, ~160 new tests, ~5,000 new LOC. Comparable to Story 8.2 in scope (which was a single story; this is split across 7).

---

## Decisions (resolved 2026-05-15)

The user answered the 7 open questions:

1. ✅ **Visibility** — write the field on the edit page without enforcing it in the read view. Document the no-enforcement caveat inline.
2. ✅ **MCP tool count** — OK to grow past 21. The 5 new tools (12.4) take it to 26; any test hard-coding the count must be updated.
3. ✅ **Schema additions** — `portrait_attachment_id?` + `living?` added as additive optional fields. No migration script.
4. ✅ **`create_person` surface** — exposed via **both** direct-execute HTTP (for `AddRelativeModal`'s "Create new" mode) and MCP (for AI peers building tree). Staged when initiated via MCP with `_provenance`; direct when initiated via HTTP with `kind:'human'`.
5. ✅ **8.4 / 8.5 deferral** — Stories 8.4 (Backlinks Panel) and 8.5 (Embedded Smart Group) defer to **after** Epic 12. Some Epic 12 surfaces (Family tab data-quality, Notes inline citations) may reduce 8.4 scope.
6. ✅ **Living-person privacy** — edit-only for MVP. When `Person.living=true`, the death section of the edit page hides; read view continues to show death conclusions if present; GEDCOM export unchanged.
7. ✅ **Auto-mirror default** — **ON** by default in `AddRelativeModal` and the relationships editor. User can uncheck per-add.

---

## Sprint plan

**Sprint shape:** 7 stories. Sequence enforces dependencies:
- 12.1 → 12.2 → 12.3 in parallel after the theme/identity foundation
- 12.4 must complete before 12.5/12.6/12.7
- 12.5, 12.6, 12.7 can ship in any order after 12.4

**Recommended cadence:**
- Week 1: Story 12.1 + Story 12.4 (parallel — front-end scaffold + back-end gap)
- Week 2: Story 12.2 + Story 12.3 (read tabs)
- Week 3: Story 12.5 + Story 12.6 (edit pages)
- Week 4: Story 12.7 (modals) + integration polish

After Epic 12: resume current backlog — **Story 8.4** (Backlinks Panel) → **Story 8.5** (Embedded Smart Group) → **Epic 9** (Dashboard & Mobile Capture).

---

## Next steps

1. **User reviews this roadmap** + answers the 7 open questions.
2. Run `/bmad-correct-course` to formally:
   - Insert Epic 12 into `epics.md` with the 7 stories.
   - Insert Epic 12 + stories into `sprint-status.yaml` between Story 8.3 (done) and Story 8.4 (backlog).
   - Set Epic 12 status to `in-progress` and Story 12.1 to `backlog` (or `ready-for-dev` after `/bmad-create-story`).
3. Run `/bmad-create-story` to draft Story 12.1 (theme + scaffold).
4. Implement via `/bmad-dev-story`.

If you want, I can also produce a **light visual fidelity audit** — surface the design's M3 tokens against the existing `rootlineTheme.ts` and call out where the theme already covers vs where it'll need extension. That would scope Story 12.1 more precisely.
