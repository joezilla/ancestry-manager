# Story 35.5: Artifact `AR-` prefix

Status: done

<!-- Created 2027-01-01 by bmad-create-story (Epic 35 worked story by story on dev, authorised by the owner; conservative choices recorded instead of stopping to ask). Source: epics.md Story 35.5; architecture-review-2027-01-01.md Top 10 #5, I-10. Surveyed on dev at a98e6b2. -->

## Story

As the owner of an archive whose artifacts were created over several versions of the app,
I want new artifacts to get the documented `AR-` id, and every artifact id the archive already holds (`AR-` and the older `A-`) to work everywhere,
so that no artifact is skipped by branch diffs and merges, refused by a to-do, evidence, note or attachment, or silently dropped by a filter, and no existing record, link or URL changes.

## Scope

**In:** the id generators (core `newArtifactId`, the web's client-side mint in `CreateArtifactDialog`), one source of truth in `packages/core/src/ids/` for the two artifact prefixes, every place that maps a prefix to a type or checks an artifact-capable reference (core diff/merge, blob history, staging filter, server operations, JSON Schemas, web snapshot compare), MCP tool descriptions and validation messages, `SPEC.md` and the architecture note; a **read-only** check that counts artifact files by prefix in a data repo.

**Out:** renaming or rewriting any existing record (no migration; see "Data safety"), removing `A-` from any pattern, new routes/tools/capabilities/settings/dependencies, UI changes beyond the id the create dialog mints.

## Data safety (binding)

- A real archive holds artifacts with **both** prefixes: Story 13.2's migration renamed pre-13.2 files to `AR-`, but since then `create_artifact` (server `newArtifactId()`, prefix `A`) and the web "New artifact" dialog (`A-${ulid()}`) minted `A-`, while the chained upload modal (Story 14.5) minted `AR-`.
- Ids are stable forever (NFR13). `A-` ids are referenced from to-dos, evidence, notes, citations `[[artifact:A-…]]`, album items, photos' `original_artifact_id`, staged writes, git history and bookmarked URLs `/artifacts/A-…`. A rename would break every one of them. **This story renames nothing**: `A-` stays a valid artifact prefix forever, in every pattern; only newly created artifacts get `AR-`.
- The check (AC6) only reads files and prints counts (never ids, names or content). Whether to ever migrate `A-` files is recorded as an owner decision, not built.
- Schema changes only widen patterns (accept more). No new fields, no `default`.

## Evidence (verified against the code at a98e6b2)

- **Review claim confirmed:** `core/src/ids/index.ts` `ID_PREFIXES.artifact = 'A'` (:72); `newArtifactId()` (:140) used by `server/src/operations/create-artifact.ts` `buildPayload` (:219); `entityTypeFromPrefix` (:262) knows `A` only. `todo.schema.json` subject (:16) and refs (:32) accept `AR`, not `A`.
- **Worse than the review said — `AR-` artifacts are invisible to branch diffs and merges.** `core/src/git/diff.ts` builds `TYPE_BY_PREFIX` from `ID_PREFIXES` (:708), so `entityTypeOfId('AR-…')` is `null`. `rawChanges` (diff.ts:529), `merge-graph.ts` (:58, :82) and `merge.ts` `changedEntities` (:107, "ignored++") skip any file whose id type ≠ its folder type. Result today: an `AR-` artifact changed on a branch is missing from the branch diff, from History, and from a merge into main (left behind); merge decisions naming an `AR-` id are refused (:530, :1109). Flipping the prefix without mapping both would do the same to every `A-` artifact.
- **Blob history** (`core/src/attachments/blob-history.ts:168`) uses `entityTypeFromPrefix`, so `AR-` parents are skipped ("last used by").
- **Staging filter** (`core/src/staging/list.ts:35-38`): `entityType: 'artifact'` → `target_entity GLOB 'A-*'`, misses `AR-`.
- **Server patterns that accept only one prefix:**
  - `AR` only (refuse `A-`): `operations/attach-to-entity.ts` `TARGET_ENTITY_PATTERN` (:58) + `PREFIX_TO_TYPE` / `targetTypeFromId` (:136) — files cannot be attached to an `A-` artifact; `operations/todos.ts` `SUBJECT_ID`, `REF` (:35-36); `quality/service.ts` `REF` (:228).
  - `A` only (refuse `AR-`): `operations/create-note.ts` `ENTITY_ID_PATTERN` (:12); `operations/create-evidence.ts` `SUBJECT_ID_PATTERN` (:19) and `evidence.schema.json` `subject_refs` (:21).
  - Both already: `routes/id-pattern.ts`, `operations/create-artifact.ts` / `update-artifact-metadata.ts` / `photos.ts` `ARTIFACT_ID`, `mcp-tools/register.ts` (:92), `names.ts`, `artifact.schema.json`, `album.schema.json`, `photo.schema.json`, `frontmatter-base.schema.json`.
- **Web:** `features/artifact/CreateArtifactDialog.tsx:41` mints `A-`; `ArtifactUploadModal.tsx:337` mints `AR-`. `api/snapshots.ts` `COMPARABLE_ID` (:108) has `AR` only (no Compare on `A-` artifact pages). Routing (`search/entity-route.ts`, `ui/EntityLink.tsx`, `ui/record-labels.ts`, `backlinks/BacklinksPanel.tsx`, `review-queue/is-person-id.ts`), `IdCopy` (prefix-agnostic) and citation regexes (`[A-Z]{1,3}-`) already handle both.
- **Store, index, citations:** prefix-agnostic (`canonical-store/paths.ts` `isEntityRelPath`/`bucketOf`, `index-db/upsert.ts` citation regex `[A-Z]+-`). No change.
- **Docs/descriptions:** `create_artifact` description says "Mints an A-<ULID>"; `update_artifact_metadata` error says "(A-<ULID>)"; `artifact.schema.json` description says `artifacts/A-<ULID>.md`; `frontmatter-base.schema.json` promises the `A-` alternation will be removed; `SPEC.md:104` lists `A-` as the artifact prefix, `:224` example uses `A-`; architecture.md :370/:390 say `A-` ids "must migrate".
- **13.2 migration** is exported but not run automatically, and refuses the bucketed layout; nothing re-runs it.

## Acceptance Criteria

1. **New artifacts get `AR-`.** `ID_PREFIXES.artifact` is `'AR'`; `newArtifactId()` / `newEntityId('artifact')` return `AR-<ULID>`; the web create dialog mints `AR-<ULID>`. `create_artifact` with an explicit `artifact_id` still accepts `A-` or `AR-`.
2. **One source of truth for artifact prefixes.** `ids/index.ts` exports `ARTIFACT_ID_PREFIXES = ['AR', 'A']` (canonical first, then legacy) and `isArtifactId(id)`; `entityTypeFromPrefix` maps both `AR` and `A` to `artifact`.
3. **Diff, merge and blob history see both.** `entityTypeOfId` resolves through `entityTypeFromPrefix` (both prefixes). Regression tests: a branch that changes an `AR-` artifact and one that changes an `A-` artifact both show in `diffBranch` and both land on main when merged (red on the old code for `AR-`); `referencedIds` counts both.
4. **Every artifact-capable reference accepts both**: attach-to-entity target (and its type mapping), to-do subject and refs (operation and `todo.schema.json`), quality to-do refs, create-note target, create-evidence subject refs (operation and `evidence.schema.json`), staging list `entityType: 'artifact'` (matches `A-*` and `AR-*`), web `COMPARABLE_ID`. Tests cover each with an `A-` and an `AR-` id.
5. **Words:** MCP descriptions and validation messages say `AR-<ULID>` (legacy `A-` still accepted); schema descriptions, `SPEC.md` (§ file tree, ID table, citation example) and architecture.md (as-built note) say new artifacts are `AR-`, `A-` ids stay valid forever and are never renamed.
6. **Read-only prefix check.** Core `countArtifactIdPrefixes(dataRepoRoot)` returns `{ ar, legacy_a, other }` for the artifact files the store reads (both layouts); CLI `pnpm artifacts:prefix-check --repo <data repo>` prints those counts as JSON (never ids, names or content), changes nothing, needs no server stop. Tests on a temp repo with invented records.
7. **No existing record changes.** No migration, no rename, no rewrite; tests show an `A-` artifact file is read, indexed, updated and linked exactly as before. No new routes, tools, capabilities or dependencies; `permissions.ts`, `local-mode-routes.txt` and the MCP tool pin unchanged.

## Tasks / Subtasks

- [x] T1 core ids: prefix `AR`, `ARTIFACT_ID_PREFIXES`, `isArtifactId`, `entityTypeFromPrefix` both; update ids tests (AC 1, 2)
- [x] T2 core diff/merge: `entityTypeOfId` via `entityTypeFromPrefix`; diff/merge regression tests for `AR-` and `A-` (AC 3)
- [x] T3 core staging list artifact filter both prefixes + test (AC 4)
- [x] T4 server: attach-to-entity, todos, quality, create-note, create-evidence patterns; descriptions/messages; tests (AC 4, 5)
- [x] T5 schemas: todo, evidence patterns; artifact / frontmatter-base descriptions; schema tests (AC 4, 5)
- [x] T6 web: CreateArtifactDialog mints `AR-`; `COMPARABLE_ID`; tests (AC 1, 4)
- [x] T7 core `countArtifactIdPrefixes` + CLI `artifacts:prefix-check` + tests (AC 6)
- [x] T8 docs: SPEC.md, architecture.md note, operating doc line for the check (AC 5, 6)
- [x] T9 full verification: build, typecheck (exit code), lint, vitest, Playwright (AC 7)

### Review Findings

Code review 2027-01-01 (Blind Hunter, Edge Case Hunter, Acceptance Auditor) of 013bfb9: 12 patches, 3 deferred, 5 dismissed. No decision was left open; the would-be decisions were settled conservatively under the data-safety rule (noted on the items).

- [x] [Review][Patch] `create_artifact` with a client-supplied id overwrote an existing artifact on approval, and `AR-X` next to an existing `A-X` (or the reverse) made a twin with one ULID [packages/server/src/operations/create-artifact.ts] — `existing` answers `exists` for the same id, `validateAsync` refuses a twin (ids are never renamed, so neither may be "normalised"), and `apply` refuses to overwrite or twin at approval time (a second approved proposal for one id fails).
- [x] [Review][Patch] "One source of truth" held in core only; about ten hand-written alternations in server, web and schemas could drift again [packages/core/src/ids/artifact-prefix-drift.test.ts] — drift-guard test: every `(…|A|…)` / `'…|AR|…'` id alternation in core, server, web, schemas and scripts must list every `ARTIFACT_ID_PREFIXES` entry (it caught a stale comment in `ArtifactUploadModal.tsx`); ids test pins that every record type maps back from its prefix.
- [x] [Review][Patch] The Path B acceptance verifier's own prefix table lacked `AR`, so approved writes on new artifacts failed the gate [scripts/path-b-verify.ts:43] — maps through core `entityTypeFromPrefix`.
- [x] [Review][Patch] The exported 13.2 migration would, on a re-run, rename every `A-` artifact created after it and rewrite their citations [packages/core/src/migrations/2026-05-18-attachments-as-entities.ts] — once its report is in the repo, a re-run skips the rename and citation phases (the guard was chosen over removing the export: the migration still works on a never-migrated repo).
- [x] [Review][Patch] The staging filter test used 24-character ULID bodies [packages/core/src/staging/staging.integration.test.ts:263] — 26-character ids, shape asserted.
- [x] [Review][Patch] `artifacts:prefix-check` on a mistyped path or the home folder printed `0/0/0` as if clean [scripts/artifacts/prefix-check.ts] — refuses a directory with no record folders (symlink handling is the store's walk, unchanged).
- [x] [Review][Patch] AC3: no test of `referencedIds` with either prefix [packages/core/src/git/diff.test.ts] — test added.
- [x] [Review][Patch] AC4: quality to-do refs untested [packages/server/src/quality/service.ts:228] — quality uses add_todo's exported `TODO_REF` (one pattern, not two); tested with `A-` and `AR-`.
- [x] [Review][Patch] AC3 title: blob history "last used by" untested for artifact parents [packages/core/src/attachments/blob-history.test.ts] — new test for `AR-` and `A-` parents.
- [x] [Review][Patch] AC7: linking an `A-` artifact not shown [packages/server/src/mcp-tools/artifact-prefix.test.ts] — `[[artifact:A-…]]` and `[[artifact:AR-…]]` citations produce backlinks.
- [x] [Review][Patch] architecture.md kept "must migrate" next to the as-built note (and the tree showed `A-`); cli.md and SPEC disagreed on which artifacts carry `A-`; the upload modal's comments still said `ulid('A-')` [architecture.md:370,600,2430; docs/operating/cli.md; ArtifactUploadModal.tsx:76,333] — superseded markers, `AR-` tree entry, aligned wording, comments fixed.
- [x] [Review][Patch] The minted artifact prefix and `ARTIFACT_ID_PREFIXES[0]` were two separate literals [packages/core/src/ids/index.ts] — `ID_PREFIXES.artifact` is derived from `ARTIFACT_ID_PREFIXES[0]` (pinned by test). GLOB escaping is moot for the current prefixes.
- [x] [Review][Defer] The staging `entityType: artifact` filter never shows pending `create_artifact` proposals (creates store `target_entity` null) [packages/server/src/operations/create-artifact.ts targetEntity] — deferred, pre-existing design shared by every create operation.
- [x] [Review][Defer] The prefix check counts file names, not frontmatter ids, and does not count legacy `A-` references held in other records [packages/core/src/canonical-store/artifact-prefixes.ts] — deferred, the store itself resolves by file name; a repo-wide consistency check is separate work.
- [x] [Review][Defer] References are validated by pattern only, so a stale `A-X` ref to an artifact that 13.2 renamed to `AR-X` is accepted as a dangling ref [todos.ts, create-evidence.ts, create-note.ts patterns] — deferred, pre-existing for every reference type; an existence check belongs to the reference-validation work.

Dismissed (5): `entityTypeFromPrefix` missing folder types (verified complete; now pinned by test); other `ID_PREFIXES.artifact` consumers (only `newArtifactId` uses it); id sort order across the two prefixes (no ordering contract on ids; lists sort by name or time); `create_artifact` still accepting `A-` for a new id (AC1 keeps it deliberately for cached older web bundles and agents; the overwrite/twin risk is closed by the first patch — conservative choice); epic "finds and reports (or migrates)" narrowed to counts (recorded, accepted deviation).

## Dev Notes

- **Do not change `ID_PREFIXES` consumers blindly.** `diff.ts` derives its prefix map from `ID_PREFIXES`; after the flip it must use `entityTypeFromPrefix` or every `A-` artifact disappears from diffs/merges (the same bug `AR-` has today).
- Prefix-order rule: always test `AR` before `A` when using `startsWith` (see `entity-route.ts`, `EntityLink.tsx`). Regex alternations anchored with `-` (`^(A|AR)-`) are order-safe.
- Server `pattern` strings double as MCP input-schema patterns (`SUBJECT_ID.source`), so widening the regex widens the tool schema; the MCP tool *list* pin is unaffected.
- Staging list uses `GLOB` (case-sensitive); use `(target_entity GLOB 'AR-*' OR target_entity GLOB 'A-*')` built from `ARTIFACT_ID_PREFIXES`.
- The CLI follows `scripts/staging/archive.ts` conventions (`parseFlags`, `UsageError`, `say` to stderr, JSON to stdout, counts only, `expandHome`). Read-only, so no server-lock check.
- Privacy: fixtures use invented names ("Reppot" approved); never touch the owner's data repo.

### Project Structure Notes

- Core: `packages/core/src/ids/index.ts`, `git/diff.ts`, `staging/list.ts`, new `artifacts/prefix-check.ts` (or within ids) exported from `src/index.ts`.
- Server: `packages/server/src/operations/{attach-to-entity,todos,create-note,create-evidence,create-artifact,update-artifact-metadata}.ts`, `quality/service.ts`.
- Schema: `packages/schema/spec/json-schema/{todo,evidence,artifact,frontmatter-base}.schema.json`, `spec/SPEC.md`.
- Web: `packages/web/src/features/artifact/CreateArtifactDialog.tsx`, `api/snapshots.ts`.
- Scripts: `scripts/artifacts/prefix-check.ts`, `scripts/package.json`, root `package.json`.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.5]
- [Source: _bmad-output/implementation-artifacts/architecture-review-2027-01-01.md Top 10 #5, I-10]
- [Source: _bmad-output/planning-artifacts/architecture.md stable ID table, "Note on prefix collision"]
- [Source: packages/core/src/migrations/2026-05-18-attachments-as-entities.ts]
- [Source: CLAUDE.md "Record types"]

### Previous story intelligence (35.4)

- Regression tests were run red against the old code first; do the same for the diff/merge `AR-` case.
- Verification baseline after 35.4: vitest 469 files / 4381 tests passed; Playwright 189 passed / 3 skipped; lint 4 pre-existing warnings.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- Regression tests run red on the old code first: `merge.test.ts` (the branch's `AR-` artifact missing from the merge plan; only the `A-` one merged), `diff.test.ts` (`entityTypeOfId('AR-…')` null), `artifact-prefix.test.ts` (`add_todo` on an `A-` artifact refused by `todo.schema.json`), `CreateArtifactDialog.test.tsx` (minted `A-`).

### Completion Notes List

- Ultimate context engine analysis completed - comprehensive developer guide created.
- **What was wrong:** the 13.2 migration renamed artifact files to `AR-`, but the id generators kept minting `A-` (server `newArtifactId`, web create dialog), while the upload modal minted `AR-`, so an archive holds both. Worse than the review stated: core `entityTypeOfId` was derived from `ID_PREFIXES` (`A` only), so **every `AR-` artifact was invisible to branch diffs, History and merges** — a branch change to an `AR-` artifact was silently left out of a merge into main ("ignored"). Blob history skipped `AR-` parents; the staging filter `entityType: artifact` missed `AR-`; attach-to-entity, to-dos and quality refs refused `A-`; notes and evidence refused `AR-`; Compare on `A-` artifact pages was off.
- **What was built:** `ID_PREFIXES.artifact = 'AR'` (new artifacts `AR-`; web dialog too); `ARTIFACT_ID_PREFIXES = ['AR','A']`, `isArtifactId`, `entityTypeFromPrefix` maps both; `entityTypeOfId` goes through `entityTypeFromPrefix`; staging list matches both; every artifact-capable pattern accepts both (attach-to-entity + its type mapping now by whole prefix, todos, quality, create-note + its type map, create-evidence, `todo.schema.json` subject/refs, `evidence.schema.json` subject_refs, web `COMPARABLE_ID`); descriptions/messages say `AR-<ULID>` (older `A-` accepted); SPEC.md, architecture.md as-built note, `docs/operating/cli.md`.
- **Read-only check:** core `countArtifactIdPrefixes(root)` → `{ ar, legacy_a, other }`; `pnpm artifacts:prefix-check --repo <data repo>` prints counts as JSON (no ids, names or content), changes nothing, runs with the server up.
- **Effect on existing records:** none rewritten. Every existing `A-` and `AR-` id, file, citation, link and URL keeps working; schema changes only widen patterns (no new fields, no `default`). `A-` artifacts become visible where they were refused (attach, to-dos, Compare); `AR-` artifacts become visible in diffs/merges/History/blob history, notes and evidence.
- **Owner decision (not built):** whether to ever rename legacy `A-` artifacts to `AR-`. Recommendation: don't — a rename would have to rewrite every reference (to-dos, evidence, notes, citations, album items, photos' `original_artifact_id`, staged writes) and breaks bookmarked URLs and history lookups, for no functional gain now that both prefixes work everywhere. Run `pnpm artifacts:prefix-check --repo <data repo>` to see how many there are.
- **Deviations (conservative):** the CLI prints counts only (no `--ids` list), following the staging:archive privacy rule; `A-` is kept in every pattern permanently (the frontmatter-base description no longer promises its removal); architecture.md got a short as-built note (the rest of the doc refresh stays with 35.18). No new routes, tools, capabilities or dependencies; `permissions.ts`, `local-mode-routes.txt` and the MCP tool pin unchanged.
- **Tests added:** core `ids/index.test.ts`, `git/diff.test.ts` (types + branch diff with both), `git/merge.test.ts` (both merge into main), `staging/staging.integration.test.ts` (artifact filter), `schema-validation/validator.test.ts` (artifact/todo/evidence with both), new `canonical-store/artifact-prefixes.test.ts`; server `operations/attach-to-entity.test.ts` (A- accepted; apply on an A- artifact file), new `mcp-tools/artifact-prefix.test.ts` (create mints AR-; per prefix: get, update, add_todo, create_note; evidence subjects); web `api/snapshots.test.tsx`, new `features/artifact/CreateArtifactDialog.test.tsx`; scripts new `artifacts/prefix-check.test.ts`.
- **Verification:** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); `npx vitest --run --maxWorkers=4` 473 files passed / 2 skipped, 4398 tests passed / 34 skipped; Playwright (own server, :3997) 189 passed / 3 skipped.
- **Code review (2027-01-01):** 12 patches applied, 3 deferred, 5 dismissed (see Review Findings). Behaviour changes: `create_artifact` with an id that already exists answers `exists` (no overwrite); an id whose ULID already exists under the other artifact prefix is refused (400); approving a second proposal for an id that now exists fails instead of overwriting. The 13.2 migration, re-run on a repo that already holds its report, no longer renames `A-` artifacts or rewrites their citations. `artifacts:prefix-check` refuses a directory with no record folders. The Path B verifier accepts `AR-`/`A-` targets. Quality to-dos and add_todo share `TODO_REF`; `ID_PREFIXES.artifact` derives from `ARTIFACT_ID_PREFIXES[0]`. No record renamed or rewritten; no new routes, tools, fields or dependencies.
- **Review verification:** `pnpm -s build` exit 0; `pnpm -s typecheck` exit 0; `pnpm lint` 0 errors (4 pre-existing warnings); `npx vitest --run --maxWorkers=4` 475 files passed / 2 skipped, 4410 tests passed / 34 skipped; Playwright (own server, :3997) 189 passed / 3 skipped.

### File List

- packages/core/src/ids/index.ts
- packages/core/src/ids/index.test.ts
- packages/core/src/git/diff.ts
- packages/core/src/git/diff.test.ts
- packages/core/src/git/merge.test.ts
- packages/core/src/staging/list.ts
- packages/core/src/staging/staging.integration.test.ts
- packages/core/src/schema-validation/validator.test.ts
- packages/core/src/canonical-store/artifact-prefixes.ts (new)
- packages/core/src/canonical-store/artifact-prefixes.test.ts (new)
- packages/core/src/canonical-store/index.ts
- packages/schema/spec/json-schema/todo.schema.json
- packages/schema/spec/json-schema/evidence.schema.json
- packages/schema/spec/json-schema/artifact.schema.json
- packages/schema/spec/json-schema/frontmatter-base.schema.json
- packages/schema/spec/SPEC.md
- packages/server/src/operations/attach-to-entity.ts
- packages/server/src/operations/attach-to-entity.test.ts
- packages/server/src/operations/todos.ts
- packages/server/src/operations/create-note.ts
- packages/server/src/operations/create-evidence.ts
- packages/server/src/operations/create-artifact.ts
- packages/server/src/operations/update-artifact-metadata.ts
- packages/server/src/quality/service.ts
- packages/server/src/mcp-tools/artifact-prefix.test.ts (new)
- packages/web/src/features/artifact/CreateArtifactDialog.tsx
- packages/web/src/features/artifact/CreateArtifactDialog.test.tsx (new)
- packages/web/src/api/snapshots.ts
- packages/web/src/api/snapshots.test.tsx
- scripts/artifacts/prefix-check.ts (new)
- scripts/artifacts/prefix-check.test.ts (new)
- scripts/package.json
- package.json
- docs/operating/cli.md
- _bmad-output/planning-artifacts/architecture.md
- packages/core/src/ids/artifact-prefix-drift.test.ts (new, review)
- packages/core/src/attachments/blob-history.test.ts (new, review)
- packages/core/src/migrations/2026-05-18-attachments-as-entities.ts (review)
- packages/core/src/migrations/2026-05-18-attachments-as-entities.test.ts (review)
- packages/server/src/operations/create-artifact.ts (review: exists / twin / overwrite guards)
- packages/server/src/operations/todos.ts (review: exported TODO_REF)
- packages/server/src/quality/service.ts (review)
- packages/web/src/features/person/modals/ArtifactUploadModal.tsx (review: comments)
- scripts/path-b-verify.ts (review)
- scripts/path-b-verify.test.ts (review)
- _bmad-output/implementation-artifacts/deferred-work.md (review)
- _bmad-output/implementation-artifacts/35-5-artifact-ar-prefix.md (new)
- _bmad-output/implementation-artifacts/sprint-status.yaml (gitignored)

## Change Log

- 2027-01-01: Story 35.5 implemented — new artifacts get `AR-`; `A-` stays valid everywhere; diffs/merges/blob history/staging filter see both prefixes; every artifact-capable reference accepts both; read-only `artifacts:prefix-check`. Status → review.
- 2027-01-01: Code review: 12 patches applied, 3 deferred, 5 dismissed. Status → done.
