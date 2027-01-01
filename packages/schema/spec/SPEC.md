# ancestry_manager — Native Schema Specification

**Version:** 1
**Status:** Draft (v0.1 deliverable)
**Date:** 2026-05-10
**License:** Apache 2.0 (see root `LICENSE`)

This document specifies the **native canonical schema** of the `ancestry_manager` archive: the on-disk representation of every entity, the cross-references between them, and the invariants the system maintains. It is paired with machine-readable JSON Schema 2020-12 files in `json-schema/`.

The schema is a **superset of GEDCOM 7**: every concept GEDCOM 7 expresses can be represented here, plus first-class Artifacts with custody chains, a three-layer evidence model (Source → Evidence → Conclusion) that preserves disagreement rather than collapsing it, statement-level provenance with surety on every claim, AI-peer provenance fields treated identically to human provenance, and per-entity visibility classifications. GEDCOM 5.5.1 import and GEDCOM 7 export are documented-lossy paths to and from this canonical model; the model itself is the source of truth.

This specification is sufficient — together with its JSON Schema files — for an independent re-implementation of the canonical store. The application code (`packages/core`, `packages/server`, `packages/web`) is a reference implementation, not an authority over the schema. If application and spec disagree, the spec wins.

---

## 1. Foundational Principles

The schema is governed by five irreducible principles, restated here from the product brief because they constrain every design choice below:

1. **The research artifact must outlive the tool.** Plain-text markdown + stable opaque IDs + git. Readable in any text editor without `ancestry_manager` installed (NFR8). Recoverable from a fresh clone of the git repo alone (NFR10).
2. **A claim and its source are separate things.** Three-layer evidence model — Source → Evidence → Conclusion — never collapsed. Conflicting claims preserved with reasoning notes, not chosen away.
3. **Friction at capture causes permanent loss.** Sources may exist with only a tag (no transcription, no Person assignment) and remain fully valid records.
4. **Objects exist outside any tool.** Artifacts are first-class entities with permanent accession IDs and full custody chains.
5. **AI is a peer collaborator.** AI-originated writes carry full provenance (model + version + date + prompt template) and are subject to the same epistemic discipline as human writes. The system raises the bar for AI to "peer," not lower it to "fallible assistant."

---

## 2. Directory Layout

Every entity is one file. Files are plain-text markdown with YAML frontmatter at the top and free-form markdown body content below.

```
<data-repo>/
├── people/              (P-<ULID>.md)
├── sources/             (S-<ULID>.md)
├── places/              (PL-<ULID>.md)
├── artifacts/           (AR-<ULID>.md; older artifacts may be A-<ULID>.md, still valid)
├── events/              (E-<ULID>.md)
├── smart-groups/        (SG-<ULID>.md)
├── attachment-records/  (AT-<ULID>.md)
├── saved-views/         (TV-<ULID>.md)
├── todos/               (TD-<ULID>.md)
├── albums/              (AL-<ULID>.md)
├── photos/              (PH-<ULID>.md)
├── inbox/          (untriaged Source files + attached scans before classification)
├── staging/        (open AI-peer proposals, batch-organized, git-tracked; never bucketed)
├── attachments/    (binary files: scan images, photos, audio, PDFs)
│   ├── img/
│   └── doc/
├── reports/        (generated artifacts — GEDCOM fidelity reports, backup-restore tests)
├── .ancestry-layout.json          (entity folder layout; absent = flat — see below)
└── .ancestry-manager-state/       (derived index — gitignored; rebuildable)
    └── index.db
```

The app's runtime settings file, `.ancestry-manager.toml`, lives in the **app** folder (where the server is started), not in the data repo.

`inbox/` and `staging/` are part of the canonical store and are committed to git. `attachments/` and `reports/` are also committed (binary blobs included). With a blob store configured (Story 26.4), new binaries go to the store instead (text files stay under `attachments/`), and blob clean-ups commit a report under `reports/maintenance/`. The `.ancestry-manager-state/` directory holding the derived SQLite index is **gitignored** — it is rebuildable from the canonical files and must not pollute git history. It also holds machine-local working files: `server.lock`, upload spools (`upload-tmp/`), temporary copies (`tmp/`) and the blob upload ledger (`blob-uploads.log`, used by the clean-up's grace period).

### 2.0 `staging/`: open proposals only (Story 26.9)

- An AI proposal is a file `staging/<batch_id>/<request_id>.md`. **`staging/` holds only open (`proposed`) proposals.**
- **The commit that records a decision** (approve, reject, bulk approve or bulk reject) **deletes the staged file.** The decided proposal stays in git history: its content is the file just before that commit, and its decision is in the commit message as machine-readable lines:
  - `staged_decision: approve` or `reject`;
  - `staged_request_id: <id>` (one decision) or `staged_request_ids: <id>, <id>, …` (a bulk chunk);
  - `decided_at: <ISO time>`;
  - for an approval with edits, `edited_payload: <JSON on one line>` (the payload that was applied).
  The human reasoning stays in `reasoning:`; it is never parsed for the decision.
- A proposal that is not committed yet when it is decided is committed first (`stage(pre-decision): …`), so history always has it.
- Files decided before Story 26.9 still carry `status: approved|rejected` inside them. A one-time archive commit (`archive(staging): …`, run by `pnpm staging:archive`) removes them; history keeps them.
- **The index's staged-writes table keeps every proposal**, open and decided. A full rebuild reads open ones from `staging/` and decided ones from history (the newest deletion of each path). A staged file that was deleted without a recorded decision is reported and skipped.
- Reverting a decision commit brings the file back as `proposed`, so the proposal is open again.

### 2.1 Entity folder layouts: flat and hash buckets (Story 26.6)

An entity folder has one of two layouts, recorded for the whole repo by the tracked file `.ancestry-layout.json` at the repo root:

| Layout | Marker | Entity file path |
|---|---|---|
| **flat** | no `.ancestry-layout.json` (or `"entity_layout": "flat"`) | `<folder>/<ID>.md`, e.g. `people/P-01HX5K3J9P0E2VKQ8M2NWNZA0X.md` |
| **bucketed-v1** | `{ "entity_layout": "bucketed-v1", "since": "<ISO time>" }` | `<folder>/<c>/<ID>.md`, e.g. `people/X/P-01HX5K3J9P0E2VKQ8M2NWNZA0X.md` |

- **The bucket `<c>`** is the **last character of the ID** (of the ULID part after the prefix), uppercase. It is one of the 32 Crockford base32 characters `0123456789ABCDEFGHJKMNPQRSTVWXYZ`, so files spread evenly over 32 folders. No two buckets differ only in case, so the layout is safe on case-insensitive disks.
- **Only ID-shaped files in one-character bucket folders (or directly in the folder) are entities.** The file name must look like an ID (`<PREFIX>-….md`), so a `README.md` or notes file in an entity folder is ignored. Any other subfolder (for example `people/notes/`) and anything deeper is not an entity file.
- **A file in the wrong bucket for its ID** (including a lowercase bucket folder) is not an entity either: the app reports it and doesn't read it. An ID found in both layouts is read from the repo's layout and the other copy is reported. Index rebuilds and backup restores list these as warnings, not failures.
- **Symbolic links** to entity files or bucket folders are followed.
- **The marker is written only by the one-time reshard** (Story 26.7, which moves the files in the same commit). An unknown `entity_layout` value stops the app rather than letting it guess.
- **Readers accept both layouts** (they look in the repo's layout first). Writers use the repo's layout, and a write removes any copy left in the other layout in the same commit, so an ID is never in two places.
- **`staging/` is never bucketed.**
- **Git history has both layouts:** commits before the reshard use flat paths. Reverting such a commit in a bucketed repo is refused, because it would recreate flat files.
- **External scripts** that open entity files directly must follow this rule (or simply look in both places), and must not assume `<folder>/<ID>.md`.

---

## 3. Entity Types

Six top-level entity types are recognized (eight counting `SmartGroup` and `SavedView`, which are metadata-only). Each has its own ID prefix, its own directory, and its own JSON Schema.

| Type | Prefix | Directory | Schema | Description |
|---|---|---|---|---|
| **Person** | `P-` | `people/` | `person.schema.json` | A human; the primary unit of genealogy. |
| **Source** | `S-` | `sources/` | `source.schema.json` | A photographed or scanned document, or a digital citation. First-class. |
| **Place** | `PL-` | `places/` | `place.schema.json` | A location with temporal validity (names + borders change over history). |
| **Artifact** | `AR-` (legacy `A-`) | `artifacts/` | `artifact.schema.json` | A physical family object (medal, bible, photograph, letter, etc.). First-class. New artifacts get `AR-` (Story 35.5). Story 13.2's migration renamed the artifacts that existed then from `A-` to `AR-`, but artifacts created between Story 13.2 and Story 35.5 carry `A-`: ids are stable forever, so `A-` stays a valid artifact prefix in every reference and those files are never renamed. `pnpm artifacts:prefix-check --repo <data repo>` counts both (read-only). |
| **Event** | `E-` | `events/` | `event.schema.json` | A discrete historical occurrence (marriage, baptism, census enumeration, etc.). Optional pattern — many workflows put the equivalent data in per-Person Conclusions instead. Both patterns are supported. |
| **Attachment** | `AT-` | `attachment-records/` | `attachment.schema.json` | A file attachment (image / PDF / audio / video / transcript / GEDCOM / binary). First-class entity referenced by Source / Artifact / Person / Event via the `attachments[]` array. Binary lives at `attachments/<kind>/<basename>` (schema_version 1, or 2 with `storage: git`) or in the blob store keyed by `sha256` (schema_version 2, `storage: blob`, Story 26.4); the entity record lives at `attachment-records/AT-<ULID>.md` (or `attachment-records/<c>/AT-<ULID>.md` in the bucketed layout, §2.1). Story 13.1. |
| **SavedView** | `TV-` | `saved-views/` | `saved-view.schema.json` | A saved tree-explorer research view (metadata-only): its `name`, and a `view` recording *what* is shown — center Person, visible Persons, parent-set choices, sideways-nudged cards, zoom — never computed coordinates. Research notes are the markdown body. Story 18.1. |

**Sub-entity types** (embedded within their parent's frontmatter, not separate files):

| Sub-type | Prefix | Embedded in | Schema | Description |
|---|---|---|---|---|
| **Evidence** | `EV-` | `Source.evidence[]` | `evidence.schema.json` | A claim *as observed in* a Source. |
| **Conclusion** | `CO-` | `Person.conclusions[]`, `Place.*`, `Artifact.*`, `Event.*` | `conclusion.schema.json` | The user's inferred fact about an entity. |
| **Region** | `REG-` | `Source.regions[]` | `region.schema.json` | A rectangular or polygonal region on a Source image with an attached transcription / claim / note. Optional `attachment_id` (which of the Source's attachments it is drawn on) and `page` (1-based, multi-page files); regions without `attachment_id` belong to the Source's main image (Story 20.5). |
| **To-do** | `TD-` | `todos/` | `todo.schema.json` | A research to-do about a record (usually a Person): something missing, inconsistent, duplicated, unsourced, or an open question, with status open/done/wontfix. Written directly, not staged — notes about the research, not claims (Story 22.1). |
| **Album** | `AL-` | `albums/` | `album.schema.json` | A photo album; nests (parent_id) and holds photos in order; a photo can be in several (Story 24.1). |
| **Photo** | `PH-` | `photos/` | `photo.schema.json` | A photograph: front and optional back image, date, place, people (with optional face boxes), events it shows, back transcription, notes (Story 24.1). |
| **Collection** | `CL-` | `collections/` | `collection.schema.json` | A titled set of sources (e.g. a family's letters); nests (`parent_id`); `sources[]` is a set, and membership never changes the source. Pages list the sources by document date (Story 31.1). |

**Document date and people on a source (Story 31.1).** A Source may carry `document_date` (a DateValue: when the document itself was written, such as a letter's date; distinct from `date_published`) and `people[]`, entries `{person_id, role}` with role `writer`, `recipient` or `mentioned` (several people per role; one person may hold several roles; each pair once). Roles are not Evidence and create no backlinks. Neither field has a default, so sources without them keep no such keys.

**Document text.** A document's transcription (as written) is the Markdown body of its Attachment record (`transcription_language` optional). Its translations are separate Markdown files, one per language code, at `translations/AT-<ULID>/<language>.md` (BCP 47: `en`, `de`, `en-GB`), listed on the Attachment as `translations[]` (language, path, updated). Both are kept in git.

All IDs — top-level and sub-entity — are ULIDs (Crockford-base32, 26 characters) with a type prefix. IDs are **unique across the entire archive forever** (NFR13). The `<TYPE>-` prefix is part of the ID; references must include the prefix.

---

## 4. Universal Frontmatter

Every entity file's frontmatter contains the following fields, defined in `frontmatter-base.schema.json`:

```yaml
id: P-01HX5K3J9P0E2VKQ8M2NWNZA0X       # type-prefixed ULID; immutable
type: person                            # discriminator; matches prefix + directory
schema_version: 1                       # schema version this entity was written under
created: 2026-05-10T14:30:00Z           # UTC ISO 8601
created_by:                             # Provenance — human or attributed agent
  kind: human                           # OR { kind: agent, model, version, prompt_template_id }
updated: 2026-05-10T14:30:00Z
updated_by:
  kind: human
visibility: private                     # private | family_only | public
tags: []                                # free-form tags + categories
```

### 4.1 Stable IDs

IDs are generated as `<TYPE>-<ULID>` where ULID is the 26-character Crockford-base32 encoding of a timestamp + random component (see ULID spec). The prefix is one of `P`, `S`, `PL`, `A`, `E` (entities) or `EV`, `CO`, `REG`, `N` (sub-entities), `batch`, `request` (operations).

**ID invariants:**

- IDs are assigned exactly once, at creation. Never re-used, never re-assigned.
- IDs are opaque. Do not parse them for sorting, equality, or display logic. Use the ULID library's exported helpers if you need monotonic ordering.
- References use ULIDs, never display labels. `[[person:Otto Reppot]]` is invalid; `[[person:P-01HX...]]` is valid.

### 4.2 Schema Versioning

`schema_version` records which schema version the entity was written under. The current spec is version 1; later versions advance the integer. Schema changes require migration scripts in `packages/core/src/migrations/` that rewrite all affected files and update their `schema_version`.

### 4.3 Provenance

Every `created_by` and `updated_by` is either `{ kind: "human" }` or `{ kind: "agent", model, version, prompt_template_id }`. AI-originated writes **must** include all four agent fields; the data-access library fails closed if any are absent.

The same provenance shape is used in commit messages (encoded as `provenance: agent:<model>@<version>/<prompt_template_id>` for AI; `human` for human).

**v1.5 (Story 27.3):** both shapes may carry an optional `user` (a username such as `alex`) when the app runs in auth mode: the account that made the change, or that an agent acted for. Staged proposals record it in `proposed_by.user`, and decision commits add a `decided_by: <username>` trailer. In local (single-user) mode it is absent.

### 4.4 Visibility Classifications

`visibility` is one of `private`, `family_only`, `public`. Default: `private`. The web UI does not surface this field in MVP; it is data-model-only (NFR22). Year-1+ post-MVP features (share links, multi-user editing) will enforce.

### 4.5 Tags

`tags` is a free-form array of strings. Tags serve three purposes:

- **Capture-without-classification:** an inbox Source tagged `trip-2026-04-cologne-archives` is fully valid without other identification (FR18).
- **Tag-match backlinks:** Sources tagged with `place:cologne` surface as backlinks on Persons whose `residence` Conclusion references Cologne (FR37).
- **Categories:** tags with prefix `category:` constitute the Categories system (FR35). Categories can be nested (`category:family/reppot`) and an entity can belong to many simultaneously.

Tag values are case-sensitive and use lowercase + hyphens by convention. No tag-value taxonomy is enforced by the schema; the application may suggest taxonomy but never reject a tag for failing it.

### 4.6 Markdown Body

Below the frontmatter `---` separator is free-form markdown body content. For Person/Place/Artifact/Event entities, the body is the wiki-style narrative page about the entity. For Source entities, the body is typically an optional narrative description; the structured content (regions, evidence) lives in frontmatter.

The body supports **inline citation syntax** (see §6) and **embedded queries** (Smart Group / query results inline, FR38 — post-v0.5 syntax `{{smart-group: <id>}}` resolved by the rendering layer).

The web app renders the body (and each `## Note (…)` section on an entity's Notes tab) as **GitHub-flavored Markdown**: headings, emphasis, strikethrough, lists, task lists, tables, blockquotes, code, links. A single line break is kept as a line break. Raw HTML is never rendered, and link URLs are sanitized. Citation tokens (`[[person:P-…|text]]`, `[[source:S-…#EV-…]]`) render as in-app links except inside code. A leading `# <title>` line (written by importers) is not repeated under the page's own heading. MCP clients are told the same rules in the server's instructions and on `create_note` / `create_artifact`.

---

## 5. Surety Levels

Every claim — Evidence or Conclusion — carries a `surety` enum value:

| Level | Meaning |
|---|---|
| `negligible` | Speculation or unconfirmed hint. May be useful as a search target but not as a basis for inference. |
| `low` | Weak evidence; multiple alternative interpretations are plausible. |
| `medium` | Reasonable confidence; corroborated by at least one credible Source. *Default for AI-originated Evidence.* |
| `high` | Strong direct evidence (e.g., baptismal record naming the parents). |
| `certain` | Effectively beyond doubt (e.g., a death certificate naming the deceased). |

`surety` is **required** on every Evidence and Conclusion. The UI surfaces it via a `<SuretyBadge>` component with a documented color mapping (to be specified during Story 2.4; the schema does not prescribe colors).

**Surety invariants:**

- AI-originated Evidence defaults to `medium` unless the AI peer explicitly specifies higher with reasoning (FR44).
- AI never auto-promotes an Evidence into a Conclusion. Promotion is always an explicit human action (FR44).
- Conclusion surety may differ from underlying Evidence surety; differences > 1 level require an explicit `reasoning` note.

---

## 6. Inline Citation Syntax

Cross-references within markdown bodies and within structured text fields use wiki-style double-bracket links with a type prefix:

| Form | Resolves to |
|---|---|
| `[[person:P-01HX...]]` | A Person detail page. Renders as the person's display name. |
| `[[source:S-01HX...]]` | A Source detail page. |
| `[[place:PL-01HX...]]` | A Place detail page. |
| `[[artifact:AR-01HX...]]` | An Artifact detail page (an older `[[artifact:A-01HX...]]` works the same). |
| `[[event:E-01HX...]]` | An Event detail page. |
| `[[source:S-01HX...|the 1900 census]]` | Display alias. The text after `|` is the rendered display; the ID after `:` is the link target. |

Inline citations are resolved by the rendering layer (web UI). The canonical markdown body always uses ULIDs, never display labels.

References to **sub-entities** (Evidence, Conclusion, Region) use composite paths:

- `[[evidence:S-01HX...#EV-01HX...]]` — Evidence within a Source.
- `[[conclusion:P-01HX...#CO-01HX...]]` — Conclusion on a Person.
- `[[region:S-01HX...#REG-01HX...]]` — Region on a Source.

Composite refs in structured frontmatter (`evidence_refs: ["S-01HX...#EV-01HX..."]`) use the same syntax minus the type prefix.

---

## 7. Three-Layer Evidence Model

The schema separates three distinct epistemic layers. Each entity-page is the assembly of these layers, never their collapse.

### 7.1 Source

A Source is a *thing*: a document, a photograph, a scan, a web page, an oral recording. Sources are independent first-class entities. A Source may exist:

- With nothing attached (an inbox photo waiting to be classified).
- With one or more **Regions** annotating parts of its image (FR17).
- With one or more **Evidence** claims observed within it.

Sources do not assert facts about Persons or Places directly. They are containers for Evidence.

### 7.2 Evidence

An Evidence claim is a *statement as observed in a Source*. Examples:

- "Otto Reppot, age 43, born Cologne" (from a 1900 census enumeration).
- "Maria Schmidt and Otto Reppot, married 12 May 1880, witnesses: Hans Müller, Klara Schmidt" (from a parish marriage register).

Evidence is embedded in the parent Source's `evidence[]` array. Each Evidence has:

- A unique ID (`EV-<ULID>`).
- A `statement` (the verbatim or near-verbatim text).
- One or more `subject_refs` (entity IDs this claim is about).
- An optional `region_id` pointing to where on the Source image this claim is observed.
- Optional `attachment_ids`: the scans or files (`AT-` ids, each one of the Source's `attachments[]`) the claim was read from (Story 20.5).
- A `surety` level (the surety attached to the Evidence claim itself; defaults to `medium` for AI).
- Optional statement-level qualifiers (`start_time`, `end_time`, `recorder`, `recording_date`).
- An optional `reasoning_note` for context.
- Full provenance (`created_by`).

Evidence is closer to the raw record than to interpretation. It is the bridge between the Source and any Conclusion.

### 7.3 Conclusion

A Conclusion is *the user's inferred fact* about an entity, citing Evidence by composite ID. Examples:

- A Person's `born` Conclusion: `value: { precision: "exact", value: "1857-04-12", surety: "high" }`, citing one or more Evidence in baptismal records and the census.
- A Person's `died` Conclusion: `value: { precision: "between", from: "1908-04-08", to: "1908-04-12", surety: "medium" }`, citing the Kölnische Zeitung obituary.

Conclusions are embedded in their target entity (Person, Place, Artifact, Event) in the `conclusions[]` array (Person) or analogous structures (Place uses `names[]` and `hierarchy[]`, Artifact uses `custody_chain[]`, Event uses `participants[]`). Each Conclusion has:

- A unique ID (`CO-<ULID>`).
- A `fact` name (`born`, `died`, `name`, `residence`, etc. — free string for forward compatibility).
- A `value` (string for free-text facts; `DateValue` for dates; structured objects for richer facts).
- A `surety` level.
- An `evidence_refs[]` array of composite Source/Evidence references.
- An optional `attachment_ids[]` array: media attached to the fact or event (Attachment `AT-` ids) (Story 21.5).
- An optional `reasoning` note.

Structured values (objects) commonly use these keys, all optional: `date`, `place_text`, `place_ref` (`PL-`), `title` (a custom event's name), `description` (the fact's text), `value` (plain text), `spouse` and `spouse_ref` (`P-`). The app shows all of them on the fact card; `update_conclusion` changes them with `value_patch` (shallow merge; `null` removes a key).
- A `preferred` boolean.
- Statement-level qualifiers (`start_time`, `end_time`).
- Full provenance and update tracking.

A Person's gallery is its `attachments[]` (role `portrait`, `primary_scan`, `supporting_scan` or `other`, optional `caption`) together with the media on its Conclusions (`attachment_ids`). `update_person_attachments` edits gallery entries — set or clear a caption, change the role, or remove an entry from the person; removing never deletes the Attachment record, which facts or sources may still use (Story 21.6).

`delete_conclusion` removes a Conclusion from its Person outright (staged; approval makes one git commit, so history keeps it). Media records it linked are kept, no sibling is promoted if it was preferred, and `[[conclusion:CO-…]]` links in notes are left as they are (Story 21.7).

### 7.4 Conflict Preservation

When two Conclusions disagree on the same fact, **both are kept**. Exactly one may be marked `preferred: true`. The `reasoning` field on the preferred Conclusion explains the preference. The non-preferred Conclusions remain visible.

Example: A Person has two `born` Conclusions:

```yaml
conclusions:
  - id: CO-01HX...A
    fact: born
    value: { precision: exact, value: 1857-04-12, surety: high }
    surety: high
    evidence_refs: ["S-01HX...B#EV-01HX...C"]  # baptismal record
    reasoning: "Baptismal record at St. Severin's parish; unambiguous date."
    preferred: true
    ...
  - id: CO-01HX...D
    fact: born
    value: { precision: circa, value: 1858, surety: low }
    surety: low
    evidence_refs: ["S-01HX...E#EV-01HX...F"]  # family bible inscription
    reasoning: "Family bible inscription added later; inconsistent with the parish record. Kept for completeness."
    preferred: false
    ...
```

The web UI displays both, with `preferred: true` visually emphasized. The `reasoning` is the load-bearing field — it explains why one is preferred, not just that one is.

### 7.5 Multi-Statement Ranking

`preferred` is binary (one preferred per fact). For fine-grained ranking, additional Conclusions on the same fact are simply non-preferred — they are listed in chronological order of creation by default. Future schema versions may introduce explicit `rank` if multi-way ranking is needed.

---

## 8. Date Values

Historical genealogical dates are frequently imprecise. The `DateValue` type (see `date-value.schema.json`) captures imprecision honestly with five precision modes:

| Precision | Required Fields | Example |
|---|---|---|
| `exact` | `value` (YYYY-MM-DD) | `{ precision: "exact", value: "1857-04-12", surety: "high" }` |
| `circa` | `value` (YYYY, YYYY-MM, or YYYY-MM-DD), optional `tolerance_years` (default 5) | `{ precision: "circa", value: "1850", tolerance_years: 5, surety: "low" }` |
| `before` | `value` | `{ precision: "before", value: "1857", surety: "medium" }` |
| `after` | `value` | `{ precision: "after", value: "1850", surety: "medium" }` |
| `between` | `from`, `to` | `{ precision: "between", from: "1908-04-08", to: "1908-04-12", surety: "high" }` |

Every `DateValue` carries an embedded `surety` because dates and their surety are tightly coupled.

Display normalization is a UI-layer concern, not a schema-layer concern. The schema stores the precision-tagged structure; the renderer formats `circa 1850`, `before 1857`, `between 1908-04-08 and 1908-04-12`, etc.

---

## 9. Smart Defaults

The data-access library enforces defaults that bias toward research-grade rigor:

- **Typed user input through forms defaults to `type: conclusion`** with a `source_attached: true` flag if a Source was referenced (FR14). Promotion to Evidence (or other layers) is at most one explicit action away.
- **AI-originated Evidence defaults to `surety: medium`** (FR44). AI may specify higher with reasoning; default is conservative.
- **AI never auto-promotes to Conclusion.** A separate `propose_conclusion_promotion` MCP tool exists for v0.5+, but actual promotion is always human-driven.
- **A Source is valid with only `id`, `type`, `schema_version`, `created`, `created_by`, `updated`, `updated_by`, `visibility`, and at least one tag** (FR18). No transcription, Person assignment, title, or other fields are required.

---

## 10. No Silent Autocorrect

System-driven normalization that **changes** user-entered data is never persisted directly. It is staged as a proposed write the user reviews and approves. Examples:

- Date parsing (`12 May 1880` → `1880-05-12`) is *display-time* if the user typed it; *staged-write* if the system re-derives it during import.
- Name normalization (`Mueller` → `Müller`) is staged if the system applies it; never silent.
- Place reconciliation (matching a typed place name to a known Place entity) is staged.

Pure-display formatting (rendering `1850-01-15` as `15 January 1850` in the UI) is fine without staging — the persisted form is unchanged.

---

## 11. Relationships and Reciprocity

Reciprocal relationships (parent ↔ child, spouse ↔ spouse) are **not auto-mirrored** in the canonical store. Each direction is recorded explicitly to preserve per-direction provenance and surety. The derived SQLite index materializes the reverse direction for fast query.

**Pedigree (Story 18.1).** A `parent` or `child` relation may carry `pedigree`: `birth` (the default when absent), `adoptive`, or `candidate` — a hypothesis still being tested, whose evidence note is the relation's `reasoning`. A child may have any number of parent sets; the tree explorer groups a child's parents into couples (by their spouse/partner relations) and lets the researcher choose which set to follow. Both directions of a parent/child pair should carry the same pedigree; `update_person_relations` with auto-mirror keeps them in step.

This means: if you assert "Person P-A is parent of Person P-B" in P-A's frontmatter, you should *also* assert "Person P-B is child of Person P-A" in P-B's frontmatter. The data-access library's `withTransaction()` helper performs both writes atomically; the user-facing API exposes a single "add relationship" operation that emits both directions in one logical commit.

---

## 12. Migration Strategy

Schema changes advance `schema_version` and require a migration script.

### Migration file convention (established by Story 13.2)

The project's first migration (`2026-05-18-attachments-as-entities.ts`) sets the convention that every subsequent schema-version-bump migration follows:

- **Location:** `packages/core/src/migrations/`
- **Filename:** `<ISO-date>-<kebab-case-slug>.ts` where `<ISO-date>` is the calendar date the migration was authored. ISO date order doubles as schema-version-bump order; the slug is a short human-readable description.
- **Shape:** Each migration file exports a default-shaped value of the `Migration` interface declared in `packages/core/src/migrations/types.ts`:
  - `id: string` — stable migration ID (filename without `.ts`)
  - `description: string` — one-line human-readable description
  - `run(opts: MigrationOptions): Promise<MigrationReport>` — the actual migration logic
- **Idempotency:** Re-running a migration on already-migrated data must be a no-op. The convention is to detect per-entity migration state via either `schema_version` bumps OR a structural marker (e.g., the presence of an `attachments[]` array post-Story-13.2). The returned `MigrationReport.no_op: true` signals "already migrated."
- **Forward-only:** Migrations never roll back schema. Once a data repo advances to schema_version N, it cannot return to N-1 without restoring from git history. This is intentional — the migration's git commit is the audit trail (Critical Rule 10), and `git revert` is the rollback mechanism if needed.
- **Atomic commit:** A migration writes all affected files, emits a structured fidelity report at `reports/migrations/<id>.md`, then commits the entire change set as a single git commit via `core/git/commit.ts:gitCommit` with a structured `CommitMeta`. Commit message subject format: `migrate(<story-id>): <one-line summary>`.
- **Fidelity report:** Every migration emits a markdown report covering: per-entity-type counts of changes made, items intentionally skipped with reasons, errors encountered, and (where meaningful) pre/post entity counts as a sanity check. The report is committed alongside the migration.
- **`withTransaction()` does NOT run migrations** — migrations are sweep operations across many entities at once; `withTransaction`'s per-entity boundary is the wrong shape. Migrations operate at the canonical-store sweep level and own their own atomic-commit discipline.

### Schema-version policy

- The current schema is version **2** (post-Story-13.2; was version 1 before).
- Entities created or edited under schema_version N continue to validate against the same JSON Schemas; deprecated fields are marked `deprecated: true` in their schema definitions but still accepted.
- Future schema-version bumps document their delta in `packages/schema/spec/changelog.md` (created when the second migration ships).

---

## 13. GEDCOM Interchange

The native schema is a **superset of GEDCOM 7**. Interchange relationships:

- **GEDCOM 5.5.1 import (Ancestry path, v0.1):** Lossy from the schema's perspective. Many native concepts (statement-level provenance, three-layer evidence, surety qualifiers, custody chains, AI provenance) have no GEDCOM 5.5.1 representation. The import produces a structured fidelity report (FR30) listing every record, field, and reference landed / dropped / transformed. Original Ancestry record IDs are preserved as `ancestry_record_id` / `ancestry_source_id` for re-reconciliation (FR31).

- **GEDCOM 7 export (v0.5):** Best-effort. Concepts that map cleanly are exported; concepts that don't (custody chains, AI provenance, three-layer evidence) are exported as GEDCOM 7 custom extensions where the spec allows, otherwise documented in the export's fidelity report.

- **GEDCOM 7 import:** **Not supported in MVP.** Ancestry.com and Family Tree Maker reject GEDCOM > 5.5.1 as of 2025, so GEDCOM 7 round-trip with major cloud platforms is impossible. Native schema is the primary; GEDCOM 7 import may be added post-v1.0 if an interop need emerges.

---

## 14. Open-Source and Reference Implementation

This specification is published under the Apache License 2.0 — the same license as the application code. It is intended as a reference implementation for an interop standard for personal genealogy archives — not as a closed source moat.

The schema package is published to npm as `@ancestry-manager/schema` and pinned to the v1.0.0 release.

External implementations are welcome and encouraged. Compatible implementations should:

- Validate against the published JSON Schema 2020-12 files.
- Treat the prose specification (this document) as authoritative on intent.
- Preserve `ancestry_record_id` and `ancestry_source_id` fields verbatim when round-tripping with Ancestry GEDCOM exports.
- Maintain ULID uniqueness across the archive (NFR13).

---

## 15. JSON Schema File Index

| File | Purpose |
|---|---|
| `frontmatter-base.schema.json` | Universal frontmatter fields on every entity. |
| `surety.schema.json` | The five-level surety enum. |
| `provenance.schema.json` | Human vs AI provenance shape. |
| `date-value.schema.json` | Date with precision and ranges. |
| `region.schema.json` | Image region annotation with attachment (transcription / claim / note). |
| `evidence.schema.json` | Embedded Evidence sub-entity. |
| `conclusion.schema.json` | Embedded Conclusion sub-entity. |
| `person.schema.json` | Person entity. |
| `source.schema.json` | Source entity. |
| `place.schema.json` | Place entity with temporal validity. |
| `artifact.schema.json` | Artifact entity with custody chain. |
| `event.schema.json` | Event entity. |
| `attachment.schema.json` | Attachment entity (Story 13.1) — first-class file attachment with `kind`, `mime`, `sha256`, `size_bytes`, `storage` (v2) / `local_path` (v1 and `storage: git`) + kind-specific optional fields (`page_count`, `duration_seconds`, `width_px`, `height_px`, `extracted_text_sha256`). |
| `collection.schema.json` | Collection entity (Story 31.1): title, `parent_id`, `sources[]`. |
| `attachment-ref.schema.json` | Reference object stored in parent entities' `attachments[]` arrays (Story 13.1) — `{attachment_id, role?, caption?}` with role enum: `primary_scan \| supporting_scan \| transcript \| audio_clip \| video_clip \| gedcom_export \| portrait \| other`. |

MCP tool input/output JSON Schemas are deferred to Stories 1.9 and 7.x (when the tool surface is implemented) and will live in `json-schema/mcp-tools/`.

### `attach_to_entity` — post-Story-13.5 shape

Story 13.5 refines the `attach_to_entity` MCP write tool from its v0.1 inline-binary shape to a stable-ID reference shape. The tool now binds an existing Attachment entity (registered via Story 13.4's `create_attachment`) to a parent entity by ID:

```jsonc
// MCP tool input (additionalProperties: false)
{
  "target_entity": "P-01HX5K3J9P0E2VKQ8M2NWNZA0X",
  "attachment_id": "AT-01HX5K3J9P0E2VKQ8M2NWNZA5T",
  "role": "portrait",           // optional, AttachmentRole enum
  "caption": "Cropped headshot", // optional, ≤500 chars, no NUL/control/Unicode-format chars
  "_provenance": { "model": "...", "version": "...", "prompt_template_id": "..." },
  "_batch_id": "..."             // optional, Story 13.6
}
```

**Role correlation by target type** (enforced by the operation, not the schema):

| Target type | Allowed roles |
|---|---|
| Person   | `portrait`, `primary_scan`, `supporting_scan`, `other` |
| Source   | `primary_scan`, `supporting_scan`, `transcript`, `audio_clip`, `video_clip`, `gedcom_export`, `other` |
| Artifact | `primary_scan`, `supporting_scan`, `other` |
| Event    | `primary_scan`, `supporting_scan`, `other` |
| Place    | `primary_scan`, `supporting_scan`, `other` |

**Apply behavior**: the operation mutates the parent entity's frontmatter `attachments[]` array (appends an `AttachmentRef`); the entity body is untouched. Legacy `[[<type>:<id>]]` body references from v0.1 callers stay in place — a future cleanup story may sweep them.

**v0.1 args removed** (callers see Problem Details 400 with redirects): `target_id` → use `target_entity`; `attachment_kind` (free-string label) → use `role` (enum); inline `attachment` (binary bytes in MCP) → use the two-step pattern (`POST /api/upload_attachment` + `create_attachment` + `attach_to_entity`).

### `_batch_id` chaining (post-Story-13.6)

The full attachment flow is three steps, optionally grouped under a single `_batch_id`:

```
1. POST /api/upload_attachment (HTTP, multipart)
   form fields: file=<binary>, _batch_id=<ULID>?  ← optional
   response: { attachment_id, sha256, kind, mime, size_bytes, local_path, batch_id, ... }

2. MCP create_attachment
   args: { attachment_id, kind, mime, local_path, sha256, size_bytes, ..., _batch_id, _provenance }
   stages: attachment-records/AT-<ULID>.md  (proposed)

3. MCP attach_to_entity
   args: { target_entity, attachment_id, role?, caption?, _batch_id, _provenance }
   stages: target entity's attachments[] gain a new entry  (proposed)
```

When all three carry the same `_batch_id`:
- **`attach_to_entity.validateAsync`** accepts the chained `attachment_id` even though it doesn't yet exist in the canonical store, by detecting a sibling `create_attachment` proposal with `status: proposed` in the same batch.
- **bulk-approve** of the batch applies `create_attachment` before `attach_to_entity` regardless of `staged_request_ids` order (within-batch operation-priority sort).
- **bulk-reject** of the batch deletes the orphaned binary at `attachments/<kind>/<filename>` (best-effort; ENOENT logged as `binary_unlinked: "missing"`, other errors as `false`).
- **Partial reject** (e.g. rejecting the `create_attachment` while leaving `attach_to_entity` `proposed`) is permitted but the server logs `partial_reject_orphan_risk` at `warn` so operators can audit. UI confirmation prompts for partial rejects belong to a future review-queue surface (Story 7.x extension).

---

## 16. Open Questions

The following intentionally remain unspecified at v1 and will be resolved by application practice + later schema-spec versions:

- **`fact` value vocabulary on Conclusion.** Currently a free string with conventional values listed. A controlled vocabulary may be introduced if data-quality issues emerge.
- **`event_type` vocabulary on Event.** Same.
- **Reciprocal-relationship enforcement.** Currently a runtime concern of the data-access library, not a schema invariant. The schema *allows* asymmetric data; the data-access library *prevents* it at write time. If divergence is detected during index rebuild, the index rebuild surfaces it as a warning, not an error.
- **Block-level addressing.** Brainstorm idea #11 (link to a single paragraph of a wiki page) is post-MVP; the schema accommodates it via a future `block_id` field on body sections.

---

**End of specification v1.**

For the application's coding rules and AI-agent operating guidelines, see `_bmad-output/project-context.md`. For architectural decisions, see `_bmad-output/planning-artifacts/architecture.md`. For requirements and FRs/NFRs, see `_bmad-output/planning-artifacts/prd.md`.
