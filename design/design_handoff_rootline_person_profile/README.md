# Handoff: Rootline — Person Profile (Read, Edit, Modals)

## Overview

This package documents the **Person Profile** feature of **Rootline**, a Material Design 3‑inspired family-tree management application. It covers the complete person-centric flow:

1. **Read view** (`profile-v2.html`) — Overview, Facts, Family, Evidence, Heirlooms, Notes, and Review queue tabs for a single person.
2. **Edit core profile** (`profile-edit.html`) — Conclusion-shape editor for name forms, sex, birth, and death.
3. **Edit relationships** (`profile-relationships-edit.html`) — Conclusion-shape editor for parents, spouses, children, siblings, and extended relationships.
4. **Four modal overlays** — Photo upload, Source upload (with two-step evidence flow), Artifact upload (with custody chain), and Add relative (parent/child/sibling).
5. **In-line delete confirmations** on Evidence rows, Sources, and Heirlooms.

The design is anchored to a Person-centric data model (see `## Data Model` below) — *surety*, *provenance*, *DateValue precision*, *conflict preservation*, the three-layer *Source → Evidence → Conclusion* chain, *time-bounded qualifiers*, *places with temporal validity*, *artifacts with custody chains*, *staged AI writes*, and *categories / SmartGroups* are all first-class UI concerns.

## About the Design Files

The files in this bundle are **design references created in HTML** — interactive React-via-Babel prototypes showing intended look and behavior, not production code to copy directly. Your task is to **recreate these designs in the target codebase's existing environment** (React, Vue, SwiftUI, native, etc.) using its established patterns and libraries. If no environment exists yet, choose the most appropriate framework for the project and implement the designs there.

The JSX files use a particular runtime pattern — inline `<script type="text/babel">` with `Object.assign(window, {...})` to share components across files. **Do not preserve this pattern in production.** Translate the components into the target codebase's module system (ES modules + bundler, or whatever applies).

## Fidelity

**High-fidelity.** Pixel-perfect mockups with final colors, typography, spacing, borders, shadows, and interaction states. Recreate the UI pixel-perfectly in the target codebase, mapping to its existing component primitives where they exist (e.g. if the target has a `<Button>` already, use it but match the M3 visual treatment defined here).

## Data Model

Rootline's archive is built on these top-level entities:

| Entity | ID prefix | What it is |
|---|---|---|
| **Person** | `P-` | A human individual. Hub of everything. |
| **Source** | `S-` | A document or digital citation (census, parish register, photo). |
| **Place** | `PL-` | A geographic location with *temporal validity* — names + borders change over time. |
| **Artifact** | `A-` | A physical family object with a custody chain. |
| **Event** | `E-` | An occurrence with multiple participants (often facts live as Conclusions instead). |
| **SmartGroup** | `SG-` | A saved FTS5 query that auto-updates as the archive grows. |

Plus three embedded sub-entities (not separate files):

| Sub-entity | ID prefix | Lives in |
|---|---|---|
| **Evidence** | `EV-` | `Source.evidence[]` — a claim *as observed in* a Source. |
| **Conclusion** | `CO-` | `Person.conclusions[]` — the user's *inferred* fact citing Evidence. Multiple per fact allowed (conflict preservation). |
| **Region** | `REG-` | `Source.regions[]` — a rectangle on a Source image with a transcription. |

### Cross-cutting types

- **DateValue** — every date carries one of five precisions: `exact`, `circa` (with `tolerance_years`), `before`, `after`, `between` (with `from` + `to`).
- **Surety** — 5-level confidence: `negligible` → `low` → `medium` → `high` → `certain`. **First-class visual signal across the UI.**
- **Provenance** — every editable field has `created_by` / `updated_by`, either `{kind: "human"}` or `{kind: "agent", model, version, prompt_template_id}`.
- **Qualifiers** — `start_time` / `end_time` for time-bounded facts (residence, occupation, marriage spans).

The full data model reference lives in the conversation; the design's *job* is to make all of these first-class entities legible to the user. Don't flatten Conclusions into single string fields — preserve their shape end-to-end.

---

## Pages

### 1 · Read view (`profile-v2.html`)

Open as the default landing page when a user clicks a person. Layout:

- **Header** (`Header` from `Layout.jsx`) — sticky translucent app chrome with brand, primary nav, search, notifications, avatar.
- **Identity header** (`EnrichedIdentityHeader`) — slim. Portrait (140×140 circle, 4px white border, elev-3 shadow) with a camera-icon overlay button that opens the Photo upload modal. Right of portrait: relationship kicker (*"Your great-grandmother"*), serif name (56px Instrument Serif, italic surname in `--primary-30`), `(née Walsh)` (18px DM Sans, `--fg-3`), favorite star. Below: a one-line quick-vitals strip — `BORN 14 Mar 1894 · Skibbereen` separator `DIED 08 Nov 1972 · Boston · age 78`. Right side: hint pill (success-container background, count badge), share, print, more (icon buttons), and a filled **Edit profile** button.
- **Staged Writes banner** (`StagedWritesBanner`) — tertiary-tinted with `--tertiary-90` gradient. Shows "3 AI-staged proposals awaiting your review · by Claude Haiku" with expand chevron. Expanded: each proposal renders as a card with before→after diff, surety meter, reasoning paragraph, Spot-check / Reject / Accept buttons.
- **Tab bar** (`TabBarV2`) — sticky. Tabs in order: Overview · Facts (12) · Family (9) · Evidence (7) · Heirlooms (3) · Notes (2) · Review queue (3, tertiary accent) · Life story (locked). Active tab gets a `--primary-40` 2px underline and `--primary-30` text. Count badges are amber pills.
- **Body** — grid layout switches by tab:
  - `overview`, `family` → single full-width column
  - all other tabs → 2-column `minmax(0,1fr) 320px` with Sources sidebar

#### Overview tab
- "At a glance" header with a "Show as recorded" toggle button (top-right). When toggled, a quote block appears with the 1894 Parish Register transcription verbatim.
- **Vitals card row** — 3 paper cards (Born, Died · age 78, Surety profile). Each card has a 12px rounded icon tile (40×40, `--primary-95` bg, `--primary-40` icon for Born; `--neutral-94` for Died; success container for Surety), then a 10px uppercase label, 26px Instrument Serif date, and a place pill (plain-text style, see Place Pill below).
- **Three pillars** (`MiniTimeline`, `MiniSources`, `MiniRelations`) — 3-column grid. Each pillar is a paper card with title row + body. Pillars include a primary-95 tonal CTA at the bottom that jumps to the corresponding tab.
- **Archive snapshot** — 5 stat cards in a grid (Facts, Sources, Conflicts, Heirlooms, Sparse decades). Numbers in Instrument Serif 34px.

#### Facts tab
- Section header "Life arc · facts" with count, Filter icon-button, and "Add fact" tonal button.
- **Merge alert** (if applicable) — secondary-95 tinted banner with merge_type icon + "Compare side-by-side" CTA + dismiss button.
- **Life arc V2** (`LifeArcV2`) — gradient lifeline 1894→1972 with **surety saturation wash** (per 5-year bucket, opacity from 0.08 to ~0.78 based on average surety of facts in that period). Decade ticks, colored event dots (birth/death green, marriage amber, emigration slate, residence/other neutral). Below: meta line "1894 · 78 years · 12 facts · N sparse periods · 1972". Header includes 3-stop color key (sparse / evidenced / well-cited).
- **Timeline** (`TimelineV2`) — vertical rail with year+age gutter on the left and fact cards on the right. Each card has a colored gutter year (Instrument Serif 22px, `--primary-30`), an "age N" mono label, a node dot on the rail tinted by event type, and a paper-surface body with a **surety-tinted 3px left edge**. Card content: type label (11px uppercase, with icon), value, place pill, citation pills (hover triggers Evidence Peek floating panel at top-right). Family events render with a dashed border + "Family event" tag. AI-staged facts get a tertiary-tinted gradient + "AI-staged" pill. Conflicts render as a split card (see `ConflictCard`).

#### Family tab
- Full-width view with sections: **Parents** (3-col grid + add slot), **Spouse** (single card), **Children** (3-col + add), **Siblings** (3-col + add), **Extended relationships** (empty-state callout). Each `FamilyCard`: avatar, role kicker, name + maiden, lifespan (mono), qualifier (`--secondary-40`), and a meta row with surety meter, citation count, asymmetric flag (warning icon + `--secondary-40`), AI-staged badge (tertiary background pill), merge-candidate warning.
- Add buttons open the `AddRelativeModal` parameterized by kind.
- "Edit relationships" header CTA links to `profile-relationships-edit.html`.
- **Data quality panel** — last section with 5 rows (asymmetric, merge candidates, AI-staged, DND, average surety).

#### Evidence tab
- Source cards rendering the **three-layer chain** (Source → N evidence → conclusions across N people).
- Each source card header has a delete button (top-right). Clicking shows inline error-tinted confirmation banner.
- Each evidence row has a delete button (visible on hover). Clicking shows inline confirmation panel under the row.
- "Sources that mention Margaret but aren't yet wired to a conclusion" callout at the bottom — secondary-95 background, dashed border, "Extract facts" CTA.

#### Heirlooms tab
- `HeirloomsPanel` — list of artifact cards. Each card has a top-right delete button (visible on hover), inline confirmation panel. Card body: icon tile (tinted by kind), title, summary, then a horizontal **custody chain** ribbon of avatars + year ranges with arrows between them. Current custodian gets a `--primary-95` background.

#### Notes tab
- `NotesFeed` — wiki-style entries with provenance tag + date. Body renders inline citation pills (`[[person:P-…]]`, `[[source:S-…]]`, `[[artifact:A-…]]`, etc.) as live entity-tinted chips.

#### Review queue tab
- Larger version of the staged writes banner cards. Each shows: AI icon, field, surety meter, provenance tag, before→after diff, reasoning, prompt-template metadata footer, and Spot check / Reject / Accept actions.

### 2 · Edit core profile (`profile-edit.html`)

A focused full-page editor. Reuses `EditHeader` (sticky breadcrumb back to profile + save status pill — pulsing amber dot when dirty, success check when saved) and `SaveBar` (sticky bottom: pending-change count in serif numeral, attribution, Preview / Discard / Save).

Four sections, each a paper-surface card:

1. **How we say her name** — list of `NameFormCard` Conclusion editors. Each card has a TextField for the value, a form picker (`maiden` / `married` / `anglicized` / `diminutive` / `religious` / `other`), a `DateValueEditor` for "when in use," a Preferred toggle (only one preferred), a SuretyControl, citation chips, provenance footer. "Add name form" appends a new Conclusion.
2. **Sex** — 4-tile chooser (female / male / other / unknown), "as recorded" text field for verbatim preservation (the data-model rule "no silent autocorrect" is enforced here), surety + citations.
3. **Born** — list of `VitalConclusionCard`s for competing interpretations. Each has the full `DateValueEditor` (precision selector segmented control + dynamic fields), `PlaceEditor`, preferred toggle, SuretyControl, citations, **reasoning textarea** ("required when surety differs from cited evidence"). "Add competing interpretation" appends a new Conclusion.
4. **Died** — same shape as Born, gated by a `LivingToggle` ("Mark as still living"). When toggled on, death conclusions hide.

### 3 · Edit relationships (`profile-relationships-edit.html`)

Same chrome as `profile-edit.html`. Five sections (Parents, Spouses & partners, Children, Siblings, Extended). Each section is a `RelEditSection` containing `RelationEditCard`s.

`RelationEditCard` content:
- **PersonPicker** — searchable list with avatar + lifespan rows. Selected person renders as a green-tinted pill with "Change" button.
- **RelationKindPicker** — segmented control (locked to "Parent"/"Child"/"Sibling" in those sections; selectable in others).
- **QualifierEditor** — start_time → end_time + reason ended ("his death", "divorced").
- **Reasoning** textarea.
- **SuretyControl**, **EvidenceChips**, **Auto-create reverse link** checkbox card (explicitly names the other person + reverse kind), **ProvenanceFooter**.

AI-staged links render with tertiary-90 gradient + "AI-staged" pill.

### 4 · Modals (overlays on top of `profile-v2.html`)

All modals use a shared `.scrim` (fixed, full-screen, `rgba(26,26,23,0.46)` backdrop, 2px blur) + `.pum` (paper card, 22px rounded, elev-5 shadow). Header has an overline label + Instrument Serif title + descriptive paragraph + close button. Footer has provenance tag + Cancel / primary CTA.

#### Photo upload (`PhotoUploadModal.jsx`)

Triggered by the camera icon overlapping the portrait. Empty state: dashed warm drop zone with cloud-upload icon, "Drag a photo here / or / Choose a file" CTA, "JPG, PNG, HEIC, TIFF · up to 25 MB · scans welcome" hint, three educational tip cards (portrait orientation, scans, one person per portrait).

Filled state: live preview stage + three mock previews (tree node, profile header, avatar) sized as they'll appear, then caption + year-taken + source-link dropdown + "Use as primary portrait" tonal checkbox card + filename/size row.

Validation: rejects non-images and files >25MB with a friendly red banner.

#### Source upload (`SourceUploadModal.jsx`)

Triggered by Evidence tab's "Add source" button. **Two-step flow:**

- **Step 1 · Upload & classify** — drop zone, 9-tile source-type picker (Parish register, Census, Marriage record, Death record, Passenger list, Newspaper, Letter, Photograph, Other) tinted to match source-card vocabulary, then fields: title, collection, repository, date of event, date captured, call number.
- **Step 2 · First evidence (optional)** — tertiary-tinted intro explaining the evidence-as-observed concept, image preview with a "Click an area later to anchor this evidence to a Region" tag, evidence statement textarea, subject chips (pre-seeded with focal person), skip note.

Footer primary button morphs: "Continue →" (step 1) → "Save source & evidence" / "Save source" (step 2).

#### Artifact upload (`ArtifactUploadModal.jsx`)

Triggered by Heirlooms tab's "Add artifact" button. Top row: 200×200 square photo dropzone tinted by selected kind (with giant faint icon backdrop), and the right side has name input + 9-tile kind picker (Book/bible, Photo, Jewelry, Letter, Medal, Clothing, Tool, Furniture, Other) — each tile tints its own color when selected.

Description + inscription row.

**Custody chain** section — vertical timeline rail with gradient (`--primary-70` → `--secondary-70`), three nodes:
1. Origin row: year / from (person picker dropdown) / how (inherited / gifted / bought / made / unknown).
2. Margaret's hold span — middle marker visualized as an amber pill with live year span.
3. Destination row with toggle: "Passed on" reveals year + person picker; "Don't know yet" makes the marker pulse to signal an open chain.

#### Add relative (`AddRelativeModal.jsx`)

Triggered by Family tab's "Add parent" / "Add child" / "Add sibling" slots. Parameterized by `kind` — title and copy adapt.

Top: 2-tile mode toggle (**From your tree** vs **Create new**). Existing mode shows a PersonPicker; new mode shows fields for given/surname/birth/death/sex (with the same 4-tile sex picker as the edit page).

Relationship details section: SuretyControl, qualifier (from / to / reason), reasoning textarea, **Auto-create reverse link** checkbox that names the other person + reverse kind explicitly.

---

## Interactions & Behavior

### Navigation
- Clicking a tab in `TabBarV2` updates a local `tab` state. Body grid template-columns switches by `data-tab` attribute (`overview`/`family` → 1fr, `facts` → 2-col, others → 2-col).
- "Edit profile" button links to `profile-edit.html`.
- "Edit relationships" button links to `profile-relationships-edit.html`.
- Back arrow on edit pages returns to `profile-v2.html`.

### Modals
- All open from a button on the parent page, render absolutely over `.scrim`.
- Clicking outside the dialog closes it. X button closes. Cancel closes. Save fires `onSave({...payload})` then closes.
- All open/close animations are CSS transitions (no JS spring physics).

### Hover & focus
- Buttons darken one step on hover (`--primary-40` → `--primary-30`).
- Cards lift one elevation step on hover (`--elev-1` → `--elev-2`) with a 1px translate.
- Icon buttons get a `--neutral-94` background on hover.
- Inputs show a 3px focus ring (`--ring`) on `:focus`.
- Delete icons fade in on row/card hover.

### Citation hover (Evidence Peek)
- Hovering a `.ct-pill` summons a fixed-position floating card at top-right showing source thumb with a dashed Region rectangle overlay, the transcribed Evidence statement as a pull-quote, and IDs (`S-…` / `EV-…` / `REG-…`) in mono.

### Delete confirmations
- All delete actions show an **inline error-tinted confirmation panel** (not a separate modal). Two buttons: Cancel + Delete. Confirming hides the item; cancelling restores it.
- Deletion is non-destructive state-only in the prototype — real implementation should call the appropriate backend mutation.

### Filters (Facts tab) — currently removed
- A `FilterRail` component exists but was removed from the Facts tab per design feedback. Keep the component available; reintroduce per future spec.

### Save state (edit pages)
- Any field change increments a `changeCount` and sets `saveStatus = "dirty"` → header pill turns amber with pulsing dot. Save resets to "saved". Discard reverts state.

### Drag and drop (modals)
- Photo and Source upload modals support drag-drop of files. CSS `.is-over` modifier scales the drop zone by 1.02 and shifts the border color.
- File reading happens via `FileReader` for image previews; PDFs render as an icon thumb.

### Surety as visual signal
- Every fact card has a 3px left edge tinted by surety (`certain`=`--primary-40`, `high`=`--primary-60`, `medium`=`--secondary-60`, `low`=`--secondary-70`, `negligible`=`--neutral-70`).
- SuretyMeter is a 5-bar visualization. SuretyControl is the clickable input variant.

### Living person privacy
- `LivingToggle` on the death section. When on, death conclusions hide and the toggle text explains the privacy implication ("Death details hidden · profile shown as 'living' on public-tree exports").

---

## State Management

Each page maintains local state:

### Read view (`profile-v2.html`)
- `tab`, `filter`, `hoveredSource`, `hoveredFact`, `peek` (for citation hover preview), `photoOpen`, `photo`, `sourceOpen`, `artifactOpen`, `addRelKind`, `deletedEv`, `confirmEv`, `deletedSrc`, `confirmSrc`, `deletedArt`, `confirmArt`.

### Edit core (`profile-edit.html`)
- `draft` (full Conclusion-shape state), `changeCount`, `saveStatus`, `photoOpen`, `photo`.

### Edit relationships (`profile-relationships-edit.html`)
- `draft` (grouped by parents/spouses/children/siblings/others), `changeCount`, `saveStatus`.

### Real implementation
- Wire all `draft` state to your data layer. Saves should call backend mutations that respect the Conclusion-shape (preferred flag, surety, evidence_refs, qualifiers, reasoning).
- Auto-mirror should create a reverse relation on the other person's record. Each direction stays independently editable (per data model).
- Deletes are soft per data model — record `deleted` provenance, don't drop history.
- AI-staged writes route to `staging/` and require approval before becoming canonical.

---

## Design Tokens

All tokens live in `colors_and_type.css` as CSS custom properties. Translate to your design-token system.

### Colors

**Primary · Forest green** — brand, primary actions, certain/high surety.
```
--primary-10: #04210f   --primary-50: #2f8560   --primary-95: #e3f1ea
--primary-20: #093d1e   --primary-60: #4ea07c   --primary-99: #f4faf6
--primary-30: #11572d   --primary-70: #74b89a
--primary-40: #1f6b4a   --primary-80: #a0d0bb     ← brand: --primary-40
--primary-90: #cce6da
```

**Secondary · Amber patina** — highlights, focused person, medium surety, warnings.
```
--secondary-10 #2a1a02   --secondary-50 #a87b35   --secondary-95 #fbf1e6
--secondary-20 #463008   --secondary-60 #c89858   ← key amber: --secondary-60
--secondary-30 #644714   --secondary-70 #ddb380
--secondary-40 #855f20   --secondary-80 #ecccab
--secondary-90 #f6e3cf
```

**Tertiary · Slate blue** — info, citations, AI-related affordances.
```
--tertiary-10 #0c1d2e   --tertiary-50 #5882ad   --tertiary-90 #dfeaf3
--tertiary-20 #1a3450   --tertiary-60 #779dc4
--tertiary-30 #2a4c70   --tertiary-70 #9bb8d5
--tertiary-40 #3d6691   --tertiary-80 #bfd2e6
```

**Neutral · Warm paper / cream** — backgrounds, surfaces, text.
```
--neutral-5  #0e0e0c   --neutral-50 #6e6e67   --neutral-94 #ecebe4
--neutral-10 #1a1a17   --neutral-60 #898982   --neutral-96 #f3f1ea  ← app bg
--neutral-20 #2b2b27   --neutral-70 #a6a69e   --neutral-98 #f8f7f1
--neutral-30 #3d3d38   --neutral-80 #c5c5bd   --neutral-99 #fcfbf5  ← paper
--neutral-40 #54544e   --neutral-90 #e3e2db   --neutral-100 #ffffff
```

**Semantic**
```
--success #2f8560    --warning #c89858    --error #b3261e    --info #3d6691
--success-container #cce6da    --warning-container #f6e3cf
--error-container #f9dedc      --info-container #dfeaf3
```

**Semantic roles (light mode)**
```
--bg #f3f1ea       --surface #fcfbf5       --surface-variant #ecebe4
--fg-1 #1a1a17     --fg-2 #54544e          --fg-3 #6e6e67   --fg-4 #a6a69e
--border-1 rgba(26,26,23,0.08)    --border-2 rgba(26,26,23,0.14)
--accent #1f6b4a   --accent-bg #e3f1ea
--ring 0 0 0 3px rgba(31,107,74,0.28)
```

### Typography

```
Display:  Instrument Serif (display, hero text, page titles, person names)
Body/UI:  DM Sans (all interface text, weights 300/400/500/600/700)
Mono:     JetBrains Mono (dates, GEDCOM IDs, source references)
```

**Scale**
```
display-lg 56px / 1.05 / -0.02em
display    44px / 1.08 / -0.015em
display-sm 36px / 1.12 / -0.01em
headline   28px / 1.2  / -0.01em / 600
title-lg   22px / 1.25 / -0.005em / 600
title      18px / 1.3 / 600
title-sm   16px / 1.35 / 600
body-lg    16px / 1.55
body       14px / 1.5
body-sm    13px / 1.5
label      12px / 1.5 / 500 / +0.02em
overline   11px / 500 / +0.12em / uppercase
```

### Spacing (4px base)

```
1: 4    5: 20    9: 48
2: 8    6: 24    10: 64
3: 12   7: 32    11: 80
4: 16   8: 40    12: 96
```

### Radii

```
xs: 4    md: 12    xl: 24    full: 999px
sm: 8    lg: 16    2xl: 32
```

### Elevation (warm two-layer shadows)

```
--elev-0 none
--elev-1 0 1px 2px rgba(20,30,22,.06),  0 1px 3px rgba(20,30,22,.04)
--elev-2 0 1px 2px rgba(20,30,22,.06),  0 2px 6px rgba(20,30,22,.06)
--elev-3 0 2px 4px rgba(20,30,22,.05),  0 6px 14px rgba(20,30,22,.08)
--elev-4 0 4px 8px rgba(20,30,22,.06),  0 12px 24px rgba(20,30,22,.10)
--elev-5 0 8px 16px rgba(20,30,22,.08), 0 24px 48px rgba(20,30,22,.14)
```

### Motion

```
--ease-standard: cubic-bezier(0.2, 0, 0, 1)
--ease-standard-decel: cubic-bezier(0, 0, 0, 1)
--ease-standard-accel: cubic-bezier(0.3, 0, 1, 1)
--ease-emphasized: cubic-bezier(0.2, 0, 0, 1)

--dur-short:  150ms   (hovers)
--dur-medium: 240ms   (state changes)
--dur-long:   400ms   (sheet/drawer)
```

No bounces. No spring overshoot. Material 3 easings only.

---

## Iconography

**Material Symbols Rounded** from Google Fonts CDN.

```html
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,300..700,0..1,-25..200"/>
```

- Default: outlined, weight 400, grade 0, optical size 24
- Active/selected nav items: filled variant (`FILL` 1)
- No emoji anywhere
- No PNG icons

Common glyphs used: `park` (tree), `family_restroom`, `person_add`, `cake` (birth), `favorite` (marriage), `church`, `history_edu` (death), `directions_boat`, `child_care`, `local_florist`, `eco` (hints, success), `auto_awesome` (AI), `psychology` (reasoning), `crop_free` (region), `attachment` (citation), `compare_arrows` (conflict), `merge_type`, `warning` (asymmetric).

---

## Assets

- `assets/logo.svg` — Rootline wordmark (mark + word). Generated SVG: branching pedigree with one amber node.
- `assets/logo-mark.svg` — Mark alone.

No real photography in the package. Drawer/preview media use tonal gradient placeholders or live-uploaded files via FileReader.

In the target codebase, source the real Rootline brand assets if they exist, or refresh these.

---

## Behavior to Implement Carefully

These deserve special attention because they reflect data-model constraints, not just visual flourishes:

1. **Conflict preservation** — never silently drop alternate Conclusions. The split `ConflictCard` is the canonical UI; preferred flag controls which renders large. Editing flow allows adding more Conclusions, not replacing.
2. **Surety divergence reasoning** — if a Conclusion's surety differs by more than one step from underlying Evidence, the reasoning field becomes required. Surface as inline validation.
3. **Original-as-recorded** — sex and name fields preserve the verbatim transcription. The "Show as recorded" toggle on the Overview tab reveals the parish-register entry. Do not silently normalize.
4. **Place temporal validity** — Place pills should resolve to the historical name for the year in question (e.g., "Skibbereen, Cork, UKGBI (1894)" with `now Skibbereen, Co. Cork, Ireland` annotation).
5. **DateValue precision** — render the same `<DateValueChip>` for all five precisions: `exact`, `circa` (+ tolerance), `before`, `after`, `between` (range). The editor lets users pick precision then fills the matching fields.
6. **Three-layer evidence chain** — citation pills point to `S-…#EV-…` composite refs. Hover summons the Evidence Peek; the Evidence tab renders the full chain.
7. **Auto-mirror** — when creating a relationship, default to mirroring the reverse direction. The data model expects each direction recorded independently with its own surety/provenance — don't silently sync the surety scores.
8. **AI-staged writes** — never mark AI-generated Conclusions as canonical. Route to the Review queue tab with the full diff + reasoning + prompt-template metadata. Human approval transforms them into canonical Conclusions.
9. **Asymmetric relations** — when a parent→child link exists on A but the reverse child→parent doesn't exist on B, surface the "asymmetric" warning. Don't auto-repair silently.
10. **Merge candidates / DND pairs** — `candidate_merge_with[]` populates a comparison flow (not built here, but the alert and data quality counter point to it).

---

## Files in this Bundle

```
design_handoff_rootline_person_profile/
├── README.md                              ← you are here
├── colors_and_type.css                    ← all design tokens
├── assets/
│   ├── logo.svg
│   └── logo-mark.svg
└── ui_kits/web/
    ├── profile-v2.html                    ← read view
    ├── profile-edit.html                  ← edit core (name, sex, born, died)
    ├── profile-relationships-edit.html    ← edit family
    ├── Primitives.jsx                     ← Button, IconButton, Chip, Avatar, TextField, Switch, Card, Toast
    ├── Layout.jsx                         ← Header, Footer, PageLayout, PageHero, PageSection
    ├── PersonProfile-v2.jsx               ← all read-view components
    ├── PersonProfileEdit.jsx              ← edit-core components
    ├── PersonRelationshipsEdit.jsx        ← relationships-edit components
    ├── PhotoUploadModal.jsx
    ├── SourceUploadModal.jsx
    ├── ArtifactUploadModal.jsx
    ├── AddRelativeModal.jsx
    ├── profileData-v2.jsx                 ← sample data — Margaret O'Sullivan, sources, etc.
    ├── app.css                            ← shared layout + button + form primitives
    ├── layout.css                         ← header / footer / hero
    ├── profile.css                        ← shared profile chrome
    ├── profile-v2.css                     ← read-view styles
    ├── profile-edit.css                   ← edit-core + all modal styles
    └── profile-rel-edit.css               ← relationships-edit styles
```

Open `profile-v2.html` in a browser to interact with the read view. From there, the **Edit profile** button → core editor; the **Family tab + Edit relationships** button → relationships editor; the **Photo / Source / Artifact / Add relative** buttons → respective modals.

## Implementation Notes

- **Fonts** — Instrument Serif, DM Sans, JetBrains Mono are Google Fonts. If your target uses a paid foundry, substitute fonts of comparable proportions (serif: warm display serif with italic; sans: humanist geometric).
- **Material Symbols** — load via Google Fonts CDN with the full `opsz,wght,FILL,GRAD@20..48,300..700,0..1,-25..200` axis ranges so `FILL 1` works for active nav.
- **The JSX runtime in this prototype** uses inline Babel + `Object.assign(window, {...})` for cross-file sharing. Do not preserve this. Translate to ES modules in your build system.
- **Sample data** is in `profileData-v2.jsx` — Margaret O'Sullivan, her family, her sources. The shapes there mirror the real Rootline schema. Use as fixtures for unit / Storybook tests.
- **Tailwind / utility classes** — none of the styles use a utility framework. They're hand-written CSS targeting BEM-like class names. If your codebase uses Tailwind, translate spacing/colors to its scale; if it uses CSS Modules or styled-components, port section by section.
- **Accessibility** — most interactive controls have ARIA labels and roles. Modals have `role="dialog" aria-modal="true"`. Verify keyboard nav (Esc to close, Tab through focusable controls) in your implementation.
