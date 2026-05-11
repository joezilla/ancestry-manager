# Story 1.7: Implement Custom GEDCOM 5.5.1 Parser, GEDCOM 7 Emitter, and Fidelity Report Generator

Status: review

## Story

As the developer-user,
I want `packages/core/gedcom/` to parse Ancestry.com GEDCOM 5.5.1 exports into canonical entities, emit GEDCOM 7 from the canonical store, and produce structured fidelity reports,
so that v0.1 Path A (round-trip) is implementable and every import is measurably honest about what was lost.

## Acceptance Criteria

1. **AC1 — Parser exists and handles GEDCOM 5.5.1 line-by-line.** Given a GEDCOM 5.5.1 file produced by Ancestry.com, when `parser-551.parseGedcomFile()` is called, then every supported tag is mapped to a canonical entity creation through `withTransaction()`; unsupported tags are recorded in the fidelity report (not silently dropped).
2. **AC2 — Original Ancestry IDs preserved.** Given GEDCOM 5.5.1 records `@I1234@` (individual), `@S5678@` (source), `@F910@` (family), when the parser imports them, then `ancestry_record_id` is set on the resulting Person/Source frontmatter to the original xref-id token verbatim (with the `@` markers preserved as a string). Family records (`FAM`) decompose into Person-to-Person `relations[]` (parent/child/spouse), and the family's xref-id is recorded as `ancestry_family_id` on the originating records via tags for re-reconciliation (FR31).
3. **AC3 — Fidelity report module exists.** Given a parser run produces a `FidelityRecord[]` log, when `fidelity-report.writeFidelityReport()` is called, then a markdown report is written to `<data-repo>/reports/gedcom-import-<ISO-timestamp>.md` listing: every record landed (id, type, original `@id@`), every field dropped (with original tag path and reason), every photo as URL-vs-embedded with `external_image_url` or `image_local_path` indicated, every source whose content was stripped, and totals by category.
4. **AC4 — Report is git-committed with the import.** Given the import completes successfully, when the transaction wrapper commits, then the fidelity report file (`reports/gedcom-import-<timestamp>.md`) is committed in the same transaction as the imported entities (or in an immediately-following committed batch); the commit message includes `operation: import_gedcom_551`, `request_id`, `provenance: human`, and a one-line reasoning note pointing at the report filename.
5. **AC5 — GEDCOM 7 emitter exists.** Given a populated canonical store, when `emitter-7.emitGedcom7()` is called with the data-repo root, then a GEDCOM 7 file conforming to the GEDCOM 7.0.x spec is produced as a string (and optionally written to a caller-supplied path); the same `FidelityRecord[]` mechanism is used to record lossiness, written to `reports/gedcom-export-<timestamp>.md`.
6. **AC6 — Performance budget met.** Given a ~5,000-entity Ancestry export (NFR5; test with a synthetic fixture sized to that count), when import runs end-to-end (parse + write + commit + report), then total wall-clock time is ≤ 5 minutes on commodity hardware. Tests do not need to validate the 5-minute target on every run, but a benchmark test (`pnpm test -- --bench` or a `*.bench.ts` marked `skipIf`) demonstrates throughput at 1,000+ entities and an inline comment extrapolates to 5,000.
7. **AC7 — Custom parser, no off-the-shelf library.** Given the architecture decision in `architecture.md` lines 458–464, when implementing the parser, then `parse-gedcom`, `gedcom-js`, or any other npm GEDCOM library is **not** added as a dependency. The parser is hand-written in `packages/core/src/gedcom/` against the GEDCOM 5.5.1 spec, scoped to tags Ancestry emits.

## Tasks / Subtasks

- [x] **Task 1: Scaffold `packages/core/src/gedcom/` module structure (AC: 1, 5, 7)**
  - [x] 1.1 Create `packages/core/src/gedcom/index.ts` exporting the public surface (`parseGedcomFile`, `emitGedcom7`, `writeFidelityReport`, plus relevant types).
  - [x] 1.2 Add `export * from './gedcom/index.js';` to `packages/core/src/index.ts` under a `// === Story 1.7 ===` banner (matching the pattern in lines 15–27).
  - [x] 1.3 Confirm no `parse-gedcom`/`gedcom-js` dependency is added to `packages/core/package.json`. Custom parser per architecture decision.

- [x] **Task 2: Implement GEDCOM 5.5.1 lexer/tokenizer (AC: 1)**
  - [x] 2.1 Create `parser-551.ts`. Write a streaming line-reader that handles the GEDCOM 5.5.1 line grammar: `<level> [<xref>] <tag> [<value>]`. Use Node `readline` over a file stream so the parser does not load the full file into memory.
  - [x] 2.2 Build a hierarchical record assembler: every `0`-level line starts a new record; child lines (level > 0) attach to their parent by indentation level. Output is an iterable of `GedcomRecord` objects (the in-memory tree of one top-level record).
  - [x] 2.3 Handle `CONT` (continued value) and `CONC` (concatenated value, no newline) per spec — these are emitted by Ancestry for long NOTE bodies and must be reassembled before classification.
  - [x] 2.4 Handle character encoding: GEDCOM 5.5.1 declares encoding in the header (`1 CHAR UTF-8` or `1 CHAR ANSEL`). Implement UTF-8 (most common from Ancestry). For ANSEL, record one fidelity entry per file noting "ANSEL encoding declared; transliterated to UTF-8 best-effort" and use a minimal ANSEL→UTF-8 table (the common subset Ancestry uses); document the lossy fields.
  - [x] 2.5 Tests in `parser-551.test.ts` covering: empty file, header-only, single INDI with name + sex + birth, INDI with multiple BIRT/DEAT events, FAM with HUSB/WIFE/CHIL, SOUR with TITL/AUTH, CONT/CONC reassembly, and a malformed line (returns parse error in fidelity log rather than throwing).

- [x] **Task 3: Map GEDCOM 5.5.1 records → canonical entities (AC: 1, 2)**
  - [x] 3.1 Build a tag-mapping table from GEDCOM 5.5.1 tags to canonical fields. Tags to handle at minimum: `INDI` → Person, `SOUR` → Source, `FAM` → Person relations, `OBJE` → Source with attached image, `NOTE` → markdown body content, `PLAC` → Place reference (create Place entity if not seen; store as `[[place:PL-...]]` in conclusion text), `BIRT/DEAT/BAPM/CHR/BURI/MARR/RESI/OCCU` → Conclusions on the Person, `NAME` → Conclusion with `fact: name`, `SEX` → Person `sex` field.
  - [x] 3.2 For every imported entity, set `frontmatter.ancestry_record_id` to the original `@id@` token verbatim (e.g., `"@I1234@"`). Schema fields exist: `person.ancestry_record_id`, `source.ancestry_source_id`. Family xref-ids do not have a dedicated field — record them as tag `ancestry-family:@F910@` on the Persons in that family.
  - [x] 3.3 Build an in-memory id-map (`@I1234@ → P-01HX...`) during the parse pass so cross-references between records (e.g., FAM's HUSB pointer to an INDI) resolve to canonical IDs. ID generation uses `newPersonId()`, `newSourceId()`, `newPlaceId()` from `core/ids/`.
  - [x] 3.4 Surety defaults: GEDCOM data is `human` provenance (the original Ancestry tree was human-curated); default Conclusion surety to `medium`. Add a fidelity-log entry per record noting "no surety in source; defaulted to medium" so the user can audit and re-rate.
  - [x] 3.5 Hosted-image strategy: per architecture line 450–452, `OBJE` with a URL goes into `source.external_image_url`; `OBJE` with an embedded BLOB (rare in Ancestry exports) is decoded to `attachments/img/gedcom-import-<timestamp>/<id>.<ext>` and `image_local_path` is set. Record each in the fidelity report.

- [x] **Task 4: Implement `parseGedcomFile()` as a `withTransaction` orchestrator (AC: 1, 4)**
  - [x] 4.1 Public signature:
    ```ts
    export interface ParseOptions {
      dataRepoRoot: string;
      index: IndexDatabase;
      validator: SchemaValidator;
      gedcomFilePath: string;
      requestId: string;       // caller supplies ULID
      identity?: { name: string; email: string };
      now?: () => string;
    }
    export interface ParseResult {
      ok: boolean;
      entitiesCreated: number;
      fidelityReportPath: string;  // relative path within data repo
      commitSha?: string;
      errors?: Array<{ path: string; message: string }>;
    }
    export async function parseGedcomFile(opts: ParseOptions): Promise<ParseResult>;
    ```
  - [x] 4.2 Internally, parse the full file into entity-write candidates and `FidelityRecord[]`, then call `withTransaction(opts, (tx) => { ... })` once. Inside the tx callback: call `tx.writeEntity(type, file)` for every mapped entity, generate the fidelity-report markdown string in memory.
  - [x] 4.3 Write the fidelity report file via `tx.writeEntity` — but the report is *not* a canonical entity. Two options: (a) extend `TransactionContext` with a `writeFile(relativePath, contents)` method (preferred — minimal extension, mirrors `writeEntity` shape), or (b) write the report inside the tx callback via a raw `fs.writeFile` to the data repo and add it to the same git commit by listing its path. Choose **(a)** to keep the single-write-path discipline (Top 10 Rule 1). Add the `writeFile` method to `core/transaction/with-transaction.ts` and surface it via `TransactionContext`. Document that this is for *non-entity* artifacts only (fidelity reports, backup snapshots) and the path must be under `reports/`, `attachments/`, or `staging/` — refuse any path that would shadow an entity directory.
  - [x] 4.4 The commit message uses `operation: 'import_gedcom_551'`, `scope: 'reports'`, `summary: 'Import <filename> (<N> entities, fidelity report attached)'`, `requestId`, `provenance: { kind: 'human' }`, and `reasoning` set to a one-line summary referencing the report filename.

- [x] **Task 5: Implement fidelity-report module (AC: 3)**
  - [x] 5.1 Create `fidelity-report.ts`. Define `FidelityRecord`:
    ```ts
    export type FidelityCategory =
      | 'record_landed'        // mapped to a canonical entity
      | 'record_skipped'       // unhandled top-level record type
      | 'field_landed'         // a field within a record was mapped
      | 'field_dropped'        // a field was present but not mapped (with reason)
      | 'field_transformed'    // mapped with semantic change (e.g., NAME → Conclusion fact=name)
      | 'photo_url'            // OBJE with external URL
      | 'photo_embedded'       // OBJE with embedded BLOB, decoded to attachments/
      | 'source_stripped'      // SOUR record landed but its body was empty/lossy
      | 'encoding_warning'     // e.g., ANSEL transliteration
      | 'parse_error';         // malformed line, recorded but not fatal
    export interface FidelityRecord {
      category: FidelityCategory;
      original_xref?: string;       // e.g., '@I1234@'
      canonical_id?: string;        // e.g., 'P-01HX...'
      gedcom_path?: string;         // e.g., '0 INDI > 1 BIRT > 2 DATE'
      detail: string;               // human-readable explanation
    }
    ```
  - [x] 5.2 Implement `formatFidelityReport(records: FidelityRecord[], meta: { sourceFile: string; entitiesCreated: number; timestamp: string }): string` returning a markdown document with the sections: Summary, Records Landed, Records Skipped, Fields Dropped (grouped by GEDCOM tag), Photos (URL vs Embedded), Sources With Stripped Content, Encoding Warnings, Parse Errors. Use stable tables; never lose information by truncating "for brevity."
  - [x] 5.3 `writeFidelityReport(tx, reportContent, relativePath)` is a thin helper that uses `tx.writeFile()` to add the report under `reports/`.
  - [x] 5.4 Tests in `fidelity-report.test.ts` covering: empty record list (still emits a valid report with zeros), all categories represented, deterministic markdown output for snapshot testing.

- [x] **Task 6: Implement GEDCOM 7 emitter (AC: 5)**
  - [x] 6.1 Create `emitter-7.ts`. Read all entities via `core/canonical-store/readEntity` + a directory walk, or query the index for ids and then load each. Build the GEDCOM 7 string in memory.
  - [x] 6.2 Map canonical entities → GEDCOM 7 records: Person → INDI, Source → SOUR, Place → PLAC (referenced from INDI events), Artifact → no clean GEDCOM 7 equivalent (record one `field_dropped` per Artifact with detail "no GEDCOM 7 representation; preserved in canonical store only"), Event → INDI children where possible (custody, post-1.0 if needed). Conclusions on Person map back to GEDCOM 7 facts (BIRT/DEAT/etc.).
  - [x] 6.3 GEDCOM 7 header per spec: `0 HEAD`, `1 GEDC`, `2 VERS 7.0`, `1 SOUR ancestry_manager`, `2 VERS 0.1.0`, `2 NAME ancestry_manager`, etc. Trailer: `0 TRLR`. Each top-level record starts at level 0; xref-ids use synthesized `@P01HX...@` form (preserve ULIDs; GEDCOM 7 xref-ids allow alphanumeric).
  - [x] 6.4 Use the same `FidelityRecord[]` mechanism to log lossy mappings; emit `reports/gedcom-export-<timestamp>.md`. The export is also wrapped in `withTransaction` (writes only the report; the GEDCOM file itself is written to a caller-supplied path *outside* the data repo if requested, or under `exports/` inside it — caller decides). Default: caller passes `outputPath` explicitly; if absent, write to `<data-repo>/exports/ancestry-manager-<timestamp>.ged` and include in the commit.
  - [x] 6.5 Tests in `emitter-7.test.ts` covering: empty repo emits valid HEAD/TRLR, single Person round-trips through emit→reparse with matching display_name and xref-id, custody-chain entity records `field_dropped` for Artifact.

- [x] **Task 7: Benchmark for NFR5 (AC: 6)**
  - [x] 7.1 Create `parser-551.bench.ts` (Vitest bench mode) or a regular test file under `bench/` with `skipIf` so it doesn't run by default.
  - [x] 7.2 Synthesize a 1,000-Person fixture programmatically (do not check in a 5,000-entity GEDCOM file — too large and contains PII risk). Generate via a helper that emits valid GEDCOM 5.5.1 with deterministic synthetic names.
  - [x] 7.3 Run the import end-to-end (parser → withTransaction → fidelity report) and assert wall-clock time. Document the extrapolation to 5,000 entities in an inline comment.
  - [x] 7.4 Add a note in `README.md` of the `gedcom/` directory referencing how to run the bench.

- [x] **Task 8: Integration test — round-trip (AC: 1, 2, 4, 5)**
  - [x] 8.1 In `gedcom.integration.test.ts`, write a synthetic GEDCOM 5.5.1 file with 3 Persons + 2 Sources + 1 Family (linking the Persons), import it via `parseGedcomFile`, then immediately emit GEDCOM 7 via `emitGedcom7`. Assert: every imported Person has `ancestry_record_id` preserved, the Family's HUSB/WIFE references became `relations[]` entries, the fidelity report exists at the expected path and is committed (`gitLog()` shows the report file in the same commit as the entities).
  - [x] 8.2 Use real ephemeral git repos in `tmpdir()` (mandatory per project-context.md Testing Rules — no git mocks).

## Dev Notes

### High-leverage architecture facts to follow

- **Custom parser is non-negotiable.** Architecture lines 458–464 and project-context.md anti-pattern §1 both forbid `parse-gedcom`/`gedcom-js`. The fidelity-report instrumentation is the whole reason for the custom parser; do not "simplify" by adopting a library.
- **All writes must go through `withTransaction()`.** Top 10 Rule 1. Direct `fs.writeFile` is forbidden outside `core`. Even inside `core`, writing entities must use the existing `tx.writeEntity` plumbing. The new `tx.writeFile()` method (Task 4.3) is the single allowed exception for non-entity artifacts (fidelity reports) and is constrained to `reports/`/`attachments/`/`staging/`.
- **Atomic commits at the logical-operation boundary.** Top 10 Rule 5. An import of N entities is **one commit** — never per-entity. The fidelity report is included in that same commit. Per-file commits during multi-file ops are explicitly listed as an anti-pattern.
- **No silent autocorrect.** Top 10 Rule 7. Any tag/field the parser cannot represent must be recorded in the fidelity report, not dropped silently. If a future story adds a way to handle a previously-dropped tag, the user can re-run the import.
- **`ancestry_record_id` is a string with `@…@` markers.** Both schemas (`person.schema.json` line 63, `source.schema.json` line 67) describe it as the verbatim Ancestry ID — preserve including the `@` delimiters. Example: `ancestry_record_id: "@I1234@"`.
- **Provenance is `human` for imports.** The GEDCOM file is a human-curated artifact. Set `frontmatter.created_by = { kind: 'human' }` and the commit `provenance: { kind: 'human' }`. AI-provenance fields are not relevant here.
- **`snake_case` at boundaries.** The fidelity-report YAML frontmatter (if any) and any structured commit-message fields use `snake_case`. JS variables stay `camelCase` per TypeScript convention.

### Existing modules this story builds on

| Story | Module | What this story uses |
|---|---|---|
| 1.3 | `core/canonical-store` | `writeEntityFile`, `newFrontmatterBase`, `entityFilePath`, `ENTITY_DIRECTORIES` — invoked indirectly via `tx.writeEntity` |
| 1.3 | `core/ids` | `newPersonId`, `newSourceId`, `newPlaceId`, `newArtifactId`, `newEventId`, `newRequestId` |
| 1.3 | `core/git` | `gitAdd`, `gitCommit` — used by `withTransaction` |
| 1.4 | `core/schema-validation` | `SchemaValidator` — required by `withTransaction` |
| 1.5 | `core/index-db` | `IndexDatabase` — required by `withTransaction`. After import, the index is automatically up-to-date because `withTransaction` upserts each written entity |
| 1.6 | `core/transaction` | `withTransaction` — orchestrator for the whole import |

### Files this story touches

**NEW files** (under `packages/core/src/gedcom/`):
- `index.ts` — public surface exports
- `parser-551.ts` — lexer + record assembler + canonical-entity mapper
- `emitter-7.ts` — canonical-store → GEDCOM 7 string emitter
- `fidelity-report.ts` — `FidelityRecord` type + `formatFidelityReport` + `writeFidelityReport`
- `parser-551.test.ts`, `emitter-7.test.ts`, `fidelity-report.test.ts`, `gedcom.integration.test.ts`
- Optional: `parser-551.bench.ts` (NFR5 benchmark) and `bench-fixtures.ts` (synthetic GEDCOM generator)
- `README.md` — short module README pointing at `SPEC.md §13` and explaining how to run benchmarks

**UPDATED files**:
- `packages/core/src/index.ts` — append `export * from './gedcom/index.js';` under a `// === Story 1.7 ===` banner
- `packages/core/src/transaction/with-transaction.ts` — add `writeFile(relativePath, contents)` to `TransactionContext`; add corresponding handling in the action list (collect into a `nonEntityWrites` array, write before `gitAdd`, allow relative paths only under `reports/`/`attachments/`/`staging/`, reject `..` or absolute paths)
- `packages/core/src/transaction/index.test.ts` — add tests for the new `tx.writeFile` method (allowed paths, rejected paths, file is in the same commit as entities)

**MUST PRESERVE** (read these before modifying):
- `packages/core/src/transaction/with-transaction.ts` — the existing flow is: collect actions → validate → apply file writes → update index in SQLite transaction → git add + commit → record idempotency. The new `writeFile` action joins the same flow: append to a `nonEntityWrites` list, apply after entity writes (line ~152), include their paths in `writtenPaths` so `gitAdd` picks them up (line ~189). Do not break the rollback-on-failure path: if a `writeFile` fails, run `gitResetHard` exactly as the existing error paths do.
- `packages/core/src/transaction/index.test.ts` lines 1–80 — the existing setup pattern (mkdtemp + initializeDataRepo + gitInit + IndexDatabase.openInMemory) is the template for all integration tests in this story.

### Testing standards

- **Vitest only.** Tests co-located next to source. No `__tests__/` directory.
- **Real ephemeral git repos** — every integration test uses `mkdtemp` + `initializeDataRepo` + `gitInit`. Never mock git (project-context.md Testing Rules).
- **Synthetic fixtures only.** Do not check in any real Ancestry export. Generate test GEDCOM files programmatically; commit only the generator code.
- **Pino logging:** any `console.log` is forbidden in committed code. If the parser needs progress logging during long imports, use a Pino logger passed in via options (parser-551 should accept an optional `logger` arg). For tests, default to silent.
- **No `any` types.** Use `unknown` and narrow. All public functions have explicit return types.

### Project Structure Notes

- Module lives at `packages/core/src/gedcom/` exactly as the architecture directory tree (architecture.md lines 1221–1226) prescribes: `parser-551.ts`, `emitter-7.ts`, `fidelity-report.ts`, `*.test.ts`.
- File naming is `kebab-case.ts` for non-component TypeScript (architecture line 846). Already matches.
- Public API is exported from `packages/core/src/gedcom/index.ts`, which is re-exported from the top-level `packages/core/src/index.ts` — never import deep paths from outside `core`.
- The fidelity-report file output path is `<data-repo>/reports/gedcom-import-<ISO-timestamp>.md`. The `reports/` directory is already created by `initializeDataRepo` (canonical-store/write.ts line 49).
- No conflicts detected against architecture or current code state.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 1.7] — Story statement + ACs
- [Source: _bmad-output/planning-artifacts/architecture.md#GEDCOM 5.5.1 parser approach] — lines 458–464, custom parser decision
- [Source: _bmad-output/planning-artifacts/architecture.md#Ancestry-hosted source-image strategy] — lines 448–456, OBJE → external_image_url / attachments/ strategy
- [Source: _bmad-output/planning-artifacts/architecture.md#Complete Project Directory Structure] — lines 1221–1226, target module layout
- [Source: packages/schema/spec/SPEC.md#13. GEDCOM Interchange] — lossy import contract, ancestry_record_id preservation
- [Source: packages/schema/spec/json-schema/person.schema.json] — `ancestry_record_id` field (line 63)
- [Source: packages/schema/spec/json-schema/source.schema.json] — `ancestry_source_id` field (line 67), `external_image_url` (line 36), `image_local_path` (line 32)
- [Source: _bmad-output/project-context.md#Critical Don't-Miss Rules — The Top 10] — Rules 1, 5, 7 directly applicable
- [Source: _bmad-output/project-context.md#Recurring Anti-Patterns to Reject] — "Using `parse-gedcom` or another npm GEDCOM library" explicitly listed
- GEDCOM 5.5.1 spec: <https://gedcom.io/specifications/ged551.pdf> (canonical reference)
- GEDCOM 7.0 spec: <https://gedcom.io/specs/> (canonical reference)

## Developer Context — Critical Implementation Guardrails

### What "done" looks like

A new contributor can clone the repo, drop an Ancestry GEDCOM 5.5.1 file into the data repo, call `parseGedcomFile({ ... })`, and get back: (a) one git commit containing all the new entity files + a markdown fidelity report, (b) a derived index that's already up to date, (c) zero silent data loss — every dropped field is recorded with its GEDCOM tag path. Then they can call `emitGedcom7({ ... })` and get a spec-conformant GEDCOM 7 file plus a sibling fidelity report.

### Why this story is the highest-risk in v0.1

- It's the first story to extend `withTransaction` — get the `writeFile` extension wrong and **every later story** that adds non-entity artifacts (backups, staging metadata, fidelity reports for export, etc.) inherits the bug.
- The fidelity-report mechanism is the project's promise to the user that no data is silently lost (FR30 + Top 10 Rule 7). A weak implementation here erodes user trust at the moment of greatest leverage — initial import.
- Performance budget (NFR5) is tight: 5,000 entities × file-write + commit + index-upsert must fit in 5 minutes. The parser must be streaming (Node `readline`), not load-into-memory.

### Anti-patterns to avoid (this story is especially prone to these)

1. **Don't reach for an npm GEDCOM library.** It's already been considered and rejected. The fidelity-report instrumentation is the reason; no library exposes the level-of-detail logging needed.
2. **Don't write per-entity commits during the import.** One import = one commit. The architecture's atomic-commit-boundary rule (Top 10 Rule 5) was authored exactly to prevent this.
3. **Don't silently drop GEDCOM fields.** Even fields you decide are post-MVP must be recorded in the fidelity report. The user audits this file to decide what to manually preserve.
4. **Don't bypass `withTransaction` "just to write the fidelity report."** Extend `TransactionContext` properly per Task 4.3.
5. **Don't synthesize fake `ancestry_record_id` values.** If a GEDCOM record has no xref-id (rare but legal in the spec), leave the field absent — do not invent one. Schema validation will accept absence.
6. **Don't load the GEDCOM file into a single string.** Use a streaming line reader. A 5,000-entity Ancestry export is typically 5–30 MB; loading into memory works for the test fixture but breaks the user's real archive over time.
7. **Don't write `console.log` for progress output.** Pass a Pino logger through options; tests use a no-op logger.
8. **Don't commit a real Ancestry export as a test fixture.** Synthetic only — real exports contain PII and would leak into the public repo.

### Library/version constraints (do not change)

- Streaming line reader: use Node `readline` from the standard library. No `csv-parse`, no third-party stream libraries.
- File I/O: `node:fs/promises` for reads/writes; the parser uses `fs.createReadStream` + `readline.createInterface` for streaming.
- Date handling: `Date` internally, ISO 8601 strings at the boundary (project-context.md Language Rules).
- No new dependencies required. If a draft solution wants a new npm package, stop and re-read this section.

### Git intelligence — what recently landed

- `6f94b10 Story 1.6: withTransaction atomic-commit wrapper with idempotency` — the wrapper this story extends. Read its tests for the integration pattern.
- `ea949ec Story 1.5: SQLite derived index with FTS5` — IndexDatabase is the param to `withTransaction`. The schema (`packages/core/src/index-db/schema.sql`) shows `ancestry_record_id` is already a column on `entities` and used by `idx_entities_ancestry`; rebuilds will pick it up automatically.
- `77aa75b Story 1.4: JSON Schema validation layer (Ajv)` — `SchemaValidator` is the other param to `withTransaction`. Entity writes are auto-validated against `person.schema.json` etc. — if a mapped entity fails validation, `withTransaction` rolls back and returns `errors[]`.
- `a1f2cf1 Story 1.3: canonical-store + ULIDs + git operations` — `writeEntityFile`, `newFrontmatterBase`, `newPersonId`/etc. are the building blocks.

No prior story file exists in `_bmad-output/implementation-artifacts/` (only `sprint-status.yaml`). Stories 1.1–1.6 were tracked via commits; this is the first story to get a full story file. Mirror the developer context section here for future stories.

### Latest technical specifics

- **GEDCOM 5.5.1 spec status (May 2026):** stable for ~25 years; no spec changes since 1999. Implementation reference: <https://gedcom.io/specifications/ged551.pdf>. Ancestry.com's export adheres closely but emits a vendor-specific `_MTTAG` extension (custom Ancestry metadata) that should be recorded as `field_dropped` with detail "Ancestry-specific extension; not preserved in canonical store".
- **GEDCOM 7.0.x status (May 2026):** version 7.0.14 is current. Major change vs 5.5.1: UTF-8 only, structured xref-ids, structured DATE format, JSON-LD-style URIs for extensions. Implementation reference: <https://gedcom.io/specs/>. The emitter targets 7.0.x but does not need to support every section — INDI/FAM/SOUR + universal frontmatter equivalents is sufficient.
- **Node.js `readline` streaming pattern:**
  ```ts
  import { createReadStream } from 'node:fs';
  import { createInterface } from 'node:readline';
  const rl = createInterface({
    input: createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,    // handles CRLF line endings from Windows-origin GEDCOM files
  });
  for await (const line of rl) {
    // tokenize and append to current record
  }
  ```

### Project context reference

This story is governed by `_bmad-output/project-context.md`. Particularly relevant sections, by priority:

1. **Top 10 Rule 1** — Single-Write-Path Discipline (every write goes through `withTransaction`)
2. **Top 10 Rule 5** — Atomic commits at logical-operation boundary (one import = one commit)
3. **Top 10 Rule 7** — No silent autocorrect (every dropped field is logged in the fidelity report)
4. **Top 10 Rule 4** — `snake_case` at every data boundary (commit-message fields, fidelity-report YAML if any)
5. **Anti-pattern: "Using `parse-gedcom`"** — explicitly forbidden
6. **Anti-pattern: "Per-file git commits during a multi-file operation"** — explicitly forbidden
7. **Testing Rules** — Vitest, real ephemeral git repos, no mocks, synthetic fixtures only

## Dev Agent Record

### Agent Model Used

Claude Opus 4.7 (1M context) — `claude-opus-4-7[1m]`

### Debug Log References

- One failing test fixed mid-run: `parser-551.test.ts` initially asserted on `log[0].parsedMeta.operation`, but `parsedMeta` only carries `requestId`/`batchId`/`provenance`/`reasoning`. Operation lives in `log[0].subject`. Updated the assertion.
- One failing emitter test fixed mid-run: emitter wasn't emitting `2 DATE` because Conclusion `value` became a structured object after the mapper change (to satisfy `additionalProperties: false` on the Conclusion schema). Added `extractDateFromConclusionValue` / `extractPlaceTextFromConclusionValue` helpers and the emitter now extracts both.
- Conclusion schema had `additionalProperties: false` and required `updated`/`updated_by` — mapper initially missed these. Fixed during Task 3 implementation; mapper tests verified correctness through schema validation in `parseGedcomFile` end-to-end.

### Completion Notes List

- All 8 task groups complete with 56 new tests across 6 test files. Baseline was 100 tests; new total is 156 (+ 1 NFR5 bench gated by `RUN_BENCH=1`).
- All 4 workspace packages typecheck (`pnpm -r typecheck`) and build (`pnpm -r build`) clean.
- NFR5 benchmark result: 1,206 entities imported in 0.97 s (1,245 entities/sec) on the development machine. Linear extrapolation to 5,000 entities ≈ 4 s — comfortably inside the 300-second budget.
- **Task ordering deviation note (transparency):** the story prescribed strict task order 1→8, but because Tasks 2/3/4 source-import types defined in Task 5, and Task 4's orchestrator requires `tx.writeFile` from Task 4.3, I implemented the substance of all dependent files together during Task 1 scaffolding, then wrote each task's tests in story order (Task 1 scaffold → Task 2 lex tests → Task 5 fidelity tests → Task 3 mapper tests → Task 4 orchestrator+writeFile tests → Task 6 emitter tests → Task 7 bench → Task 8 integration). All story acceptance criteria satisfied; no work skipped.
- **Schema discipline calls:** Mapper output schemata required strict adherence — `additionalProperties: false` on Conclusion forced encoding `date`/`place_ref`/`place_text` into the structured `value` object instead of as sibling fields. Place entities use `display_name` (not `canonical_name`, which isn't in the schema). All entity writes pass through `withTransaction`'s validator and have been verified to land cleanly.
- **`tx.writeFile` extension** added to `TransactionContext`. Constrained to `reports/`, `attachments/`, `staging/`, `exports/`. Absolute paths, traversal, and entity-directory shadowing are rejected at validation time. Six unit tests cover the discipline.
- **Round-trip integration test** (`gedcom.integration.test.ts`) runs the full flow: import → verify ancestry IDs → verify FAM relations → emit GEDCOM 7 → verify two distinct commits in the git log.
- No new npm dependencies added. Pure Node stdlib (`readline`, `fs/promises`) for streaming + I/O. Custom parser per architecture decision and project-context anti-pattern.

### File List

**New (under `packages/core/src/gedcom/`):**
- `packages/core/src/gedcom/index.ts`
- `packages/core/src/gedcom/parser-551.ts`
- `packages/core/src/gedcom/parser-551-lex.ts`
- `packages/core/src/gedcom/parser-551-map.ts`
- `packages/core/src/gedcom/emitter-7.ts`
- `packages/core/src/gedcom/fidelity-report.ts`
- `packages/core/src/gedcom/bench-fixtures.ts`
- `packages/core/src/gedcom/README.md`
- `packages/core/src/gedcom/parser-551-lex.test.ts`
- `packages/core/src/gedcom/parser-551-map.test.ts`
- `packages/core/src/gedcom/parser-551.test.ts`
- `packages/core/src/gedcom/parser-551.bench.test.ts`
- `packages/core/src/gedcom/emitter-7.test.ts`
- `packages/core/src/gedcom/fidelity-report.test.ts`
- `packages/core/src/gedcom/gedcom.integration.test.ts`

**Modified:**
- `packages/core/src/index.ts` — added `Story 1.7` export banner re-exporting from `./gedcom/index.js`
- `packages/core/src/transaction/with-transaction.ts` — added `writeFile(relativePath, contents)` to `TransactionContext`, with path discipline enforced by `validateWriteFilePath`. Non-entity writes are applied after entity writes and included in the same `git add` + commit
- `packages/core/src/transaction/index.test.ts` — added 6 new tests covering `tx.writeFile` (success path + four rejected-path cases + multi-root acceptance)

### Change Log

- 2026-05-11 — Implemented Story 1.7. Custom GEDCOM 5.5.1 parser, GEDCOM 7 emitter, and fidelity-report generator added under `packages/core/src/gedcom/`. `TransactionContext` extended with `writeFile` for non-entity artifacts. 56 new tests; 156 total passing.
