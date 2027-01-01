# Story 29.3: Diff per entity — `diffRefs`, `diff_entity`, `get_branch_changes`, `EntityDiff`

Status: done

<!-- Created 2026-12-31 by bmad-create-story. Epic 29, second build story (after 29.4, merged into dev at 80c1def). Contract: docs/design/git-refs-spec.md §6 (rows get_branch_changes, diff_entity), §8, §13 (29.3 row). Surveyed on dev at 80c1def. Next in the build order after this: 29.2 snapshots (uses diff_entity to compare with a snapshot), then 29.5. -->

## Story

As a reviewer (the owner, a family member, or an agent working with them),
I want to see what changed in each person, source or other record between any two points of the archive,
so that I can judge a branch or a snapshot field by field instead of reading git diffs.

## Scope

**In:**
- core `diffRefs` and `diffEntity` (`packages/core/src/git/diff.ts`, new): a summary, pages, both layouts, arrays by id or as sets, body hunks, attachments by `sha256`, and names;
- `GET /api/diff` and the MCP tool `diff_entity`;
- `GET /api/branches/changes` and the MCP tool `get_branch_changes` (compared against the merge base with main);
- the web `EntityDiff` component, generalised from `ProposedDiff`; the staged-write detail renders through it.

**Out (later stories):**
- a branch review screen and per-entity approve/reject (29.7);
- the three-way merge (29.6; it reuses `diffRefs` and the field-path rules defined here);
- snapshot compare screens (29.2);
- side-by-side hypothesis compare (29.8);
- pushing (29.10).

This story ships the engine, the API and the component. No new screen is required: nothing in the app links to a branch diff yet, and 29.7 owns that screen. See Task 6.

## Acceptance Criteria

1. **Ref resolution (security and consistency).** `resolveDiffRef(mainRoot, ref)` → `{ ref, sha }`, or `BranchError('unknown_ref', 404)` / `('invalid_ref', 400)`.
   - Accepted:
     - `main`;
     - a branch name passing `validBranchName`;
     - `snap/…`, `discarded/…` and `merged/…` tags;
     - a hex SHA of 7–40 characters.
   - Refused before git runs: an empty ref, a leading `-`, `..`, `@{`, `:`, whitespace, control characters, or more than 250 characters.
   - Resolution:
     - branch names resolve as `refs/heads/<name>`, tags as `refs/tags/<name>`;
     - SHAs resolve with `git rev-parse --verify --quiet --end-of-options <x>^{commit}`;
     - git always runs in **main's root**: refs are shared by every worktree, and the acting branch does not matter.
   - Every diff response carries `from_sha` and `to_sha`. A cursor encodes both, so later pages compare the same commits even if a branch moves in between.

2. **Summary** (`diffRefs(mainRoot, from, to, { types?, ids?, cursor?, limit? })`, spec §8.1).
   - Runs one `git diff --name-status -z --no-renames <fromSha> <toSha> -- <entity folders>`, where the entity folders are every entry of `ENTITY_DIRECTORIES`.
   - Each path maps to `{type, id}` with `isEntityRelPath`, in both layouts. Non-entity paths (README, `.gitkeep`) are ignored.
   - A delete and an add of the same id (a flat-to-bucket move, or a misplaced bucket fixed) collapse into one change:
     - `moved` if the blob SHAs are equal;
     - `modified` if they differ.
     - The blob SHAs come from `git diff --raw`, so this needs no file read. Use `--raw -z` output, which carries both blob SHAs, in place of `--name-status`.
   - Returns:
     - `counts: { [type]: { added, deleted, modified, moved } }`;
     - `total`;
     - `ids`: sorted by type, then id;
     - `next_cursor` and `changes` (AC3) for the first page.
   - Filters: `types` limits the summary to those types; `ids` limits everything to those ids.
   - Nothing is parsed for the summary.

3. **Page** (spec §8.2). For the page's ids (default `limit` 50, maximum 200):
   - Reads `<fromSha>:<path>` and `<toSha>:<path>` through **one** `git cat-file --batch` process per page. Pattern: `taggedReferences` in `core/src/attachments/audit.ts`. Parse the `<sha> blob <size>` headers, not by splitting on newlines, because bodies contain newlines.
   - Parses with `parseFrontmatter`. If a side fails to parse, the change gets `parse_error: 'from' | 'to'` and the raw text is kept out of the response (privacy and size); the rest of the page still works.
   - Frontmatter diff as JSON-pointer paths (RFC 6901 escaping of `~` and `/`):
     - **objects**: by key, recursing;
     - **arrays of objects with `id`** (`conclusions`, source `evidence`, `regions`, and any future array whose items have an `id`): matched by `id`. The pointer uses the id as the segment, for example `/conclusions/CO-…/value`. Added items are `{before: null, after: item}`; removed items are `{before: item, after: null}`.
     - **`relations`** (items have no id): matched by `kind + ':' + other_id`, as in `/relations/parent:P-…/surety`.
     - **set arrays** (arrays of scalars with `uniqueItems: true` in the record's schema, such as collection `sources`, `attachment_ids`, `tags`, todo `refs`): by membership. Each added or removed member is one entry, `/sources/S-…` with `before: null, after: 'S-…'` (or the reverse). Read the set paths from the JSON Schemas at build time or start-up (`@ancestry-manager/schema`). Don't hand-write a list that drifts; an explicit override table is allowed only for the ordered case below.
     - **ordered unique arrays** (album `items`: "photos in display order"): membership entries as for sets, plus one `/items` entry with `change: 'reordered'` when the common members' order differs.
     - **other arrays**: by position; a length change shows as added or removed trailing positions.
     - **Ignored paths**: `updated` and `updated_by` are left out of `fields`. They change on every write and would hide the real change; a change that only touches them reports `fields: []` with `change: 'modified'`. `created*` and `schema_version` are kept.
     - Deep equality is order-insensitive for object keys and order-sensitive for non-set arrays. Don't compare with `JSON.stringify`.
   - **Body diff**: unified hunks over lines (3 lines of context) as `body.hunks: string[]`, each a `@@ -a,b +c,d @@` block. Left out when the bodies are equal. No new dependency: write a small Myers/LCS line diff in `core/src/git/line-diff.ts`, and cap it at 5,000 lines per side (past that: `body: { too_large: true }`).
   - **Attachment records** (`attachment-records/`) are diffed like any record, so `/sha256` appears as a field change when the file was replaced. Blob bytes are never read; the pathspec excludes anything outside the entity folders.
   - Output per change, spec §8 type, extended:
     ```ts
     type EntityChange = {
       id: string; type: EntityType; name: string | null;
       change: 'added' | 'deleted' | 'modified' | 'moved';
       from_path?: string; to_path?: string;           // repo-relative; both only when moved
       fields: { path: string; before: unknown; after: unknown; change?: 'reordered' }[];
       body?: { hunks: string[] } | { too_large: true };
       parse_error?: 'from' | 'to';
     };
     ```

4. **Names** (spec §8.4, ui-rules §3.5).
   - `name` is the display name from the `to` file, or from `from` when the record was deleted. Export the index's `pickDisplayName(fm, type)` from `core/src/index-db/upsert.ts` (today it is private) and use it, so a diff and the index never disagree on a name.
   - The response carries `names: Record<id, string>` for every record id mentioned in the page's `fields` values, plus the page's own ids. Look-up order:
     1. names from the parsed files of the page itself;
     2. main's index (`namesFor` in `server/src/names.ts`);
     3. the open branch context's index, when `to` is a branch that is open now (`ctx.branches.get(name)`). Never open a worktree just for names.
   - Ids with no name are left out, and the UI shows them through `IdCopy` with the "unknown" label.

5. **`diffEntity(mainRoot, id, from, to)`**: one entity, same `EntityChange` shape.
   - The type comes from the id prefix (`core/src/ids/`).
   - The path is found at each ref in both layouts: `git ls-tree` on the two candidate paths, or `cat-file --batch-check`.
   - Returns `change: 'unchanged'` with `fields: []` when equal at both refs (an extra value for this call only), and `BranchError('not_found', 404)` when the id exists at neither ref.

6. **HTTP** (Fastify routes in `server/src/routes/diff.ts`, new):
   - `GET /api/diff?id=&from=&to=` → `{ from_sha, to_sha, change: EntityChange | {change:'unchanged', …}, names }`, capability `read`.
   - `GET /api/branches/changes?name=&types=&cursor=&limit=` → the summary and first page of `diffRefs(mergeBase(main, name), name)`, capability `read`.
     - `types` is comma-separated.
     - `limit` runs 1–200 (anything else answers 400).
     - With a cursor it returns only the next page (`changes`, `next_cursor`, `names`) and no counts.
     - The name goes in the query string (not the path) because branch names contain slashes. This is the same reason 29.4's `POST /api/branches/discard` takes the name in its body; note it as a deviation from spec §6's `:name`.
     - `name=main` answers 400 `invalid_ref` ("main has no changes against itself").
   - Merge base: `git merge-base refs/heads/main refs/heads/<name>` in main's root. Don't add it to `branches.ts`'s `branchStatus` loop: compute it per request.
   - Both routes are main-only. Add `diff` to `MAIN_ONLY` in `server/src/app.ts` (`/api/branches/changes` already matches `branches`), so an `X-Rootline-Branch` header never opens a worktree for them.
   - Errors are Problem Details via `branchProblem` (400/404 mapping as in 29.4).
   - List both in `auth/permissions.ts` and update `auth/local-mode-routes.txt` (`/api/diff` (GET, HEAD); `/api/branches/changes` (GET, HEAD)).

7. **MCP** (`server/src/mcp-tools/register.ts`):
   - `diff_entity { id, from, to }` and `get_branch_changes { name, types?, cursor?, limit? }`, both `read` in `permissions.ts`, with the same results as HTTP.
   - Descriptions say plainly:
     - what `from`/`to` accept (main, a branch name, a `snap/` tag, a commit SHA);
     - that changes are compared against where the branch left main;
     - that `cursor` pages.
   - The automatic `branch` argument (29.4) is accepted and ignored by both. Say so in the description ("the branch argument is not used; pass refs").
   - Both tools run in `runInMain`: add them to the set the call wrapper treats as main-only, or acquire no lease when the tool is one of these. A `branch` argument must not open a worktree.
   - The pinned tool list (`server.integration.test.ts`) gains both names.
   - `mcp-text-format.ts`'s branch paragraph (line ~51) gains one sentence: get_branch_changes shows what a branch changed, and diff_entity compares one record between two points.

8. **Budget** (spec §8).
   - The summary for 2,000 changed entities runs in under 1 s, and a page of 50 in under 500 ms on the owner's Mac.
   - A test builds a temp repo with 2,000 changed person files between two commits and asserts the summary under 1 s. On slow CI, use a generous factor gated by `process.env.CI`: 3 s in CI, 1 s locally, and log the measured time.
   - The page test asserts one `cat-file` spawn per page. Spy on `git` in `exec.ts`, or count the processes started.

9. **Web `EntityDiff`** (`packages/web/src/features/review-queue/EntityDiff.tsx`, new; rename the folder only if nothing else imports from it):
   - Props:
     ```ts
     { change: EntityChange; names?: Record<string,string>; labels?: { before: string; after: string }; body?: ReactNode }
     ```
     `labels` defaults to `Current` / `Proposed` for the staged-write use, and to `Before` / `After` for ref diffs.
   - Renders the same two-column field rows as today's `ProposedDiff` `FieldDiffRow` (stacked on phones, `xs: 'column', md: 'row'`):
     - the field path as a readable label: the last path segment, with the parent shown as a name when it is an id (for example `Conclusion "born" › value`, via `names` and the conclusion's `fact` when the item is present);
     - a status chip (`added` / `removed` / `changed` / `reordered`);
     - values through the existing `ValueCell`, so ids are `EntityLink`s with names.
   - Header: the record's name as an `EntityLink`, then the change kind. A `moved` change with no fields says "Moved to the new folder layout; no content change."
   - Body hunks in a monospace block: added lines use `success` tokens and removed lines `error` tokens, never raw colours. Wrap long lines, and the block scrolls inside itself (`overflowX: auto`), never the page (ui-rules §5, works from 360 px).
   - `ProposedDiff` keeps its props and behaviour. Its update branch builds an `EntityChange` client-side (current frontmatter vs projected payload, top-level keys only, as today) and renders `EntityDiff`, so there is one field-row renderer. Create, delete-conclusion and other-op branches stay as they are.
   - `component-naming.md` lists `<EntityDiff>` (Epic 29) beside `<ProposedDiff>`.
   - Web API client: `getEntityDiff(id, from, to)` and `getBranchChanges(name, opts)` in `packages/web/src/api/`. Types mirror core's `EntityChange`; the web can't import core at runtime, so copy the type with a comment pointing at core.

10. **Tests.**
    - **Core** (`core/src/git/diff.test.ts`, with temp repos from `core/src/git/test-repo.ts` and invented names only):
      - added, deleted and modified;
      - flat → bucketed move equal (`moved`) and with an edit (`modified`, both paths);
      - conclusions by id (value change, added, removed);
      - relations by kind + other_id;
      - collection sources as a set (reorder is no change, add and remove are entries);
      - album items reorder gives `reordered`;
      - positional array;
      - `updated`-only change gives `fields: []`;
      - body hunks (context, several hunks);
      - the too-large body cap;
      - parse error on one side;
      - attachment `sha256` change;
      - names from files (deleted uses `from`);
      - the cursor pages through 120 changes in 3 pages with stable SHAs after the branch moves;
      - `types` and `ids` filters;
      - ref validation, rejecting `-x`, `a..b`, `HEAD@{1}`, `x:y`, empty and 251 characters;
      - unknown ref gives 404;
      - the budget test (AC8).
    - **`line-diff.test.ts`**: empty ↔ text, equal, insert and delete in the middle, CRLF kept as is.
    - **Server** (`server/src/routes/diff.test.ts`):
      - `/api/diff` for an entity changed on a branch against main;
      - `/api/branches/changes` counts and paging;
      - `name=main` gives 400;
      - an unknown branch gives 404;
      - `limit=500` gives 400;
      - an `X-Rootline-Branch` header does not open the branch (`ctx.branches.isOpen` stays false);
      - MCP `diff_entity` and `get_branch_changes` match HTTP;
      - the MCP `branch` argument is ignored and doesn't open a worktree;
      - the names map includes a person referenced in a relation;
      - the permission and route pins are updated.
    - **Web**:
      - `EntityDiff.test.tsx`: field rows with names, added/removed/reordered chips, moved with no fields, body hunks with lines marked, the labels prop;
      - the existing `ProposedDiff.test.tsx` and `StagedWriteDetailView.test.tsx` still pass unchanged (the same visible text: "Current", "Proposed", status chips).
    - Full `npx vitest --run --maxWorkers=4`, `pnpm -s typecheck` (check the exit code), `pnpm -s lint`, and the Playwright suite (no new e2e is required; the staged-write detail is already covered by the screens suite at every width).

11. **Docs.**
    - `docs/design/git-refs-spec.md`: mark §8 "as built (29.3)" with the deviations:
      - the query-string `name`;
      - `updated*` ignored;
      - the id and kind:other_id pointer segments;
      - `reordered`;
      - `unchanged` from `diff_entity`;
      - `parse_error`;
      - `too_large`;
      - the `--raw` move detection.
    - Update the §13 row.
    - `docs/operating/running-natively.md`, "Working on a branch": one line saying that agents and scripts can see what a branch changed with `get_branch_changes` (MCP) or `GET /api/branches/changes?name=…`, and that the review screen comes with 29.7.

## Tasks / Subtasks

- [x] **Task 1: core diff engine** (AC1–5, 8)
  - [x] `core/src/git/line-diff.ts` (Myers/LCS, unified hunks, cap) + tests
  - [x] Export `pickDisplayName` from `index-db/upsert.ts` (and through `core/src/index.ts`)
  - [x] Set/ordered-array paths derived from the schemas (helper in `diff.ts`, built once); override table for album `items`
  - [x] `core/src/git/diff.ts`: `resolveDiffRef`, `mergeBase`, `diffRefs` (raw -z parse, move collapse, counts, cursor), page reader over one `cat-file --batch`, `diffFrontmatter`, `diffEntity`
  - [x] Export from `core/src/git/index.ts` (and types `EntityChange`, `DiffSummary`)
  - [x] `core/src/git/diff.test.ts` incl. budget test; rebuild core (`npx tsc -b`)
- [x] **Task 2: HTTP routes** (AC6)
  - [x] `server/src/routes/diff.ts` (`GET /api/diff`, `GET /api/branches/changes`), registered in `routes/register.ts`
  - [x] `MAIN_ONLY` gains `diff`; names map per AC4 (files → main index → open branch index)
  - [x] `permissions.ts`, `local-mode-routes.txt`
- [x] **Task 3: MCP tools** (AC7)
  - [x] `diff_entity`, `get_branch_changes` defs + dispatch; main-only (no lease, no worktree)
  - [x] `permissions.ts`, pinned tool list, `mcp-text-format.ts` sentence
  - [x] `server/src/routes/diff.test.ts` (HTTP + MCP)
- [x] **Task 4: web** (AC9)
  - [x] API client functions + mirrored types
  - [x] `EntityDiff.tsx` (+ test); `ProposedDiff` update branch renders through it; existing tests green
  - [x] `component-naming.md`
- [x] **Task 5: docs** (AC11)
- [x] **Task 6: verification** (AC10): build, typecheck (exit code), lint, full Vitest, Playwright
  - Don't add a branch-changes screen or menu entry: 29.7 owns it (mockup first, ui-rules §1).

### Review Findings

Code review 2026-12-31 (Blind Hunter, Edge Case Hunter, Acceptance Auditor): 0 decision-needed, 30 patch, 3 defer, 5 dismissed.

**Core engine**
- [x] [Review][Patch] Line diff memory: the Myers trace grows with D·(N+M) (≈800 MB for two unrelated 5,000-line bodies, up to 200× a page); cap the work and answer `too_large` past it [packages/core/src/git/line-diff.ts:27]
- [x] [Review][Patch] A change between YAML dates (gray-matter Date objects) is dropped: `isPlainObject` accepts Date, so the walk finds no keys; `deepEqual(Date, {})` is true [packages/core/src/git/diff.ts:235,284]
- [x] [Review][Patch] `null` ↔ missing field reports a no-op row (`before: null, after: null`, shown as "added") [packages/core/src/git/diff.ts:282,325]
- [x] [Review][Patch] Set arrays: `scalarKey(1) === scalarKey('1')` and duplicates collapse, so real differences report nothing [packages/core/src/git/diff.ts:293]
- [x] [Review][Patch] Parse error on both sides is reported as `from` only; add `both` [packages/core/src/git/diff.ts:392]
- [x] [Review][Patch] Mode-only change (same blob, same path) counts as an empty `modified`; skip it [packages/core/src/git/diff.ts:441]
- [x] [Review][Patch] Misplaced bucket files and ID-shaped files in the wrong type folder are listed, but `diffEntity` can't open them; skip them as every other reader does [packages/core/src/git/diff.ts:425]
- [x] [Review][Patch] `diffEntity`'s strict id shape refuses ids the summary lists (`people/P-test.md`); use the store's ID-shape rule [packages/core/src/git/diff.ts:587]
- [x] [Review][Patch] `loadRules` recursion guard doesn't stop `$ref`/`allOf` cycles (depth never grows); fragment and local `$ref`s and `items.$ref` aren't resolved [packages/core/src/git/diff.ts:loadRules]
- [x] [Review][Patch] Ref validation lets `~ ^ * ? [ \` through for tag names (`snap/x~3` resolves to an ancestor) [packages/core/src/git/diff.ts:resolveDiffRef]
- [x] [Review][Patch] `diffRefs` treats any 40-hex string as a SHA without resolving it (a 40-hex branch name, or a nonexistent SHA → 500) [packages/core/src/git/diff.ts:diffRefs]
- [x] [Review][Patch] A forged or stale cursor (SHAs not in the repo, e.g. after gc) gives a 500 with git's stderr; answer 400 `invalid_cursor` [packages/core/src/git/diff.ts:diffRefs]
- [x] [Review][Patch] `mergeBase` reports any git failure as 409 `no_merge_base`; only exit 1 means no shared history [packages/core/src/git/diff.ts:mergeBase]
- [x] [Review][Patch] Line diff loses the final-newline change when other lines also changed; the synthetic `@@ -2,0 +2,0 @@` header isn't valid unified diff [packages/core/src/git/line-diff.ts:91]
- [x] [Review][Patch] AC9 conclusion label: changes carry labels for keyed items (a conclusion's `fact`), so the UI can say `Conclusion "born" › value` [packages/core/src/git/diff.ts:buildChange]

**Server**
- [x] [Review][Patch] `get_branch_changes` accepts tags and SHAs as `name`; accept branches only [packages/server/src/routes/diff.ts:executeGetBranchChanges]
- [x] [Review][Patch] The cursor isn't tied to the branch name (A's cursor with `name=B` answers A's changes labelled B; an unknown name passes with a cursor) [packages/server/src/routes/diff.ts:94]
- [x] [Review][Patch] The merge base and the `to` side are resolved separately (a moving branch can mix tips); resolve the tip once [packages/server/src/routes/diff.ts:executeGetBranchChanges]
- [x] [Review][Patch] Names only look in the `to` branch's index; look at both sides, and prepare the statement once [packages/server/src/routes/diff.ts:namesOf]
- [x] [Review][Patch] Record types are hard-coded in the server (`ENTITY_TYPES`, `maxItems: 12`); derive them from core [packages/server/src/routes/diff.ts:22]

**Web (ui-rules)**
- [x] [Review][Patch] AC9 / §3.1 / §3.7: the web `isEntityId` misses PH, AL, CL, AT, TD, TV, SG, AR (and item ids like FACE, ACQ), so those ids render as bare text or chips [packages/web/src/features/review-queue/is-person-id.ts:18]
- [x] [Review][Patch] §3.1 / §3.7: whole added or removed items (a conclusion, a relation) render as one-line JSON with bare ids; render them field by field with links [packages/web/src/features/review-queue/EntityDiff.tsx:64]
- [x] [Review][Patch] AC4 / §3.3: an unknown id in a field label becomes "record" or "person" with no IdCopy; show a type label plus IdCopy [packages/web/src/features/review-queue/EntityDiff.tsx:108]
- [x] [Review][Patch] §3.2: the default heading has no IdCopy for the record [packages/web/src/features/review-queue/EntityDiff.tsx:217]
- [x] [Review][Patch] Built-in keys (`constructor`, `toString`) leak into labels through `names[s]`; use an own-property check [packages/web/src/features/review-queue/EntityDiff.tsx:106]
- [x] [Review][Patch] §4: `flex: '0 0 160px'` sets a fixed 160 px height in the phone column layout; §5: raw `fontSize: 13` [packages/web/src/features/review-queue/EntityDiff.tsx:127,170]

**Tests and docs**
- [x] [Review][Patch] Tests that pass for the wrong reason or assert too little: `/api/diff?id=x&from=-x` stops at the id check; the one-process test only spies on `gitBytes`; MCP vs HTTP `get_branch_changes` compares different filters and only `summary` [packages/server/src/routes/diff.test.ts, packages/core/src/git/diff.test.ts]
- [x] [Review][Patch] AC10 gaps: an `updated`-only change and `too_large` through `diffRefs`; the `branch` argument ignored on `get_branch_changes`; an album reorder with real photo ids in `EntityDiff` [tests]
- [x] [Review][Patch] Spec §6 row still says `GET /api/branches/:name/changes`; the as-built block misses the `summary` nesting, the `branch` field, the `409 no_merge_base`, the error codes `invalid_id`/`invalid_cursor`/`invalid_limit`, MCP `types` as an array, and the heading wording [docs/design/git-refs-spec.md]
- [x] [Review][Patch] The Completion Notes claim the heading wording is written in spec §8; correct them once the spec has it [_bmad-output/implementation-artifacts/29-3-entity-level-diff.md]

**Deferred**
- [x] [Review][Defer] One record held both flat and bucketed (a half-done migration): the diff picks whichever path git lists first, and `diffEntity` prefers flat [packages/core/src/git/diff.ts:435] — deferred, rare half-migrated data; not caused by this change
- [x] [Review][Defer] An ambiguous short SHA answers 404 `unknown_ref` instead of saying it is ambiguous [packages/core/src/git/diff.ts:revParseCommit] — deferred, rare; a longer SHA works
- [x] [Review][Defer] A page whose blobs total over 100 MB hits `gitBytes`' output buffer (500) [packages/core/src/git/exec.ts:gitBytes] — deferred, same limit as every other git call

**Dismissed (5):**
- the diff routes skip visibility redaction: only share links are redacted, and they have `share_read`, not `read`;
- `isMainOnlyRoute` and query strings: the hook matches the route pattern, and the header test proves it;
- `branchFail` copies `branchProblem`: it uses the same `branchErrorType` mapping;
- every page re-runs the summary, and `ids` is uncapped: a stateless design the spec chose, within budget;
- `gitBytes` has no timeout: local `cat-file`, same as `git()` without a network timeout.


## Dev Notes

### Guardrails

- **Privacy:** the data repo holds real family data. Tests use temp repos with invented names (fixtures like "Brandt, Karl"). Never log file contents, names or ids from a diff. Server logs carry counts and SHAs only.
- **Git safety:** never pass a user string to git unvalidated. Use `--end-of-options` and fully qualified refs (`refs/heads/…`, `refs/tags/…`). `GIT_LITERAL_PATHSPECS=1` is already set by `gitEnv()`. Use `git()` from `core/src/git/exec.ts` (100 MB buffer, perf spans); for `cat-file --batch` pass the request list as `input`.
- **Locks:** diffs only read refs and objects. Take **no** repo write lock, so a diff never waits on a write and never blocks one.
- **No new dependencies** (no `diff`, `jsondiff`, `fast-json-patch`). If one looks necessary, stop and ask.
- **Schema:** no schema change in this story. Reading `uniqueItems` from the schemas is read-only.
- **UI rules** (`docs/ui/ui-rules.md`):
  - names first, with the ID behind `IdCopy`;
  - tokens only;
  - works from 360 px;
  - no second way to reach a destination;
  - no new screen here.
  - The ESLint branch-link rule from 29.4 applies to any link you add: use `ui/Link` and `useAppNavigate`, never a raw router `Link`.
- **Branch scoping (29.4):** these two routes and tools are main-only by design. They take refs explicitly. Don't make them depend on `actingBranch()`.

### What exists today (dev at 80c1def)

- `core/src/canonical-store/paths.ts`:
  - `ENTITY_DIRECTORIES` (type → folder);
  - `isEntityRelPath(rel)` → `{type,id,layout,misplaced}` (ID-shaped names only; flat or bucketed; lowercase buckets flagged as misplaced);
  - `entityRelPath(type,id,layout)`;
  - `bucketOf`.
  - Use these. Don't re-derive folders.
- `core/src/canonical-store/parse-frontmatter.ts`: `parseFrontmatter(raw)` → `{frontmatter, body}`. It throws on missing or empty frontmatter; catch that and map it to `parse_error`.
- `core/src/index-db/upsert.ts:308`: `pickDisplayName(fm, type)` is private today. It handles `display_name`, `title`, photo date, attachment file name, and smart group / saved view `name`.
- `core/src/attachments/audit.ts` `taggedReferences` (29.4 review): the pattern for `for-each-ref` → `ls-tree` → `cat-file --batch` with `input`. Its output parsing uses a regex, because it only needs `sha256:` lines. **You need real framing**: read each header `<oid> <type> <size>\n`, then exactly `size` bytes, then `\n`. A missing object answers `<name> missing\n`. `git()` returns a string with the trailing newline stripped, which is fine for the last record; sizes are in **bytes**, so slice a `Buffer`, not the JS string (UTF-8 names such as "Müller" are multibyte). If `git()` can't return a Buffer, add an `encoding: 'buffer'` option to `exec.ts`, or a small `gitBuffer()` beside it, without changing `git()`'s existing behaviour.
- `core/src/git/branches.ts`:
  - `MAIN_BRANCH`;
  - `BranchError(code, status)`;
  - `validBranchName(repo,name)` (`git check-ref-format --branch`);
  - `branchStatus(repo)` (ahead/behind per branch).
- `core/src/git/test-repo.ts` (29.4): temp repo helpers for tests. Its `testPlaceId` / `commitTestPlace` actually write people (a known nit); read it before use.
- `server/src/names.ts`:
  - `nameOf(ctx,id)` and `namesFor(ctx, ids)` read `ctx.index`, the **acting** context's index; inside `runInMain` that is main's;
  - `idsIn(value)` collects record ids from any JSON value;
  - `RECORD_ID_PATTERN`.
- `server/src/routes/branches.ts`:
  - `listBranches`;
  - `branchErrorType` / `branchProblem`;
  - `mainRoot = ctx.main?.root ?? ctx.dataRepoRoot`. Use the same expression.
- `server/src/app.ts:33`: `MAIN_ONLY` regex; routes matching it run in `runInMain` and acquire no branch lease.
- `server/src/mcp-tools/register.ts`:
  - tool defs (line ~372 `list_branches`);
  - every tool gets `branch` (line ~378 loop);
  - dispatch `case 'list_branches'` (~557);
  - the CallTool wrapper acquires a lease for the wanted branch. Read that code and make the two new tools skip it. The simplest way is a `MAIN_ONLY_TOOLS` set checked before `acquireBranch`.
- `web/src/features/review-queue/ProposedDiff.tsx` (479 lines):
  - `ValueCell` (ids → `EntityLink` with names from the `DiffNames` context);
  - `deepEqual`;
  - `FieldDiffRow` (Current/Proposed columns, status chip `added`/`changed`/`unchanged`);
  - `CreateOpField`, `MarkdownBody`, `DeleteConclusionView`;
  - envelope unwrapping for `update_*_metadata`.
  - Used once, in `StagedWriteDetailView.tsx:208`.
  - Keep `unchanged` rows (dimmed) for the staged-write case, because reviewers see the untouched fields they proposed. Ref diffs only list changed paths.

### Design notes for the dev

- **Why `--raw`:** `git diff --raw -z --no-renames A B -- <dirs>` gives `:<mode> <mode> <oldsha> <newsha> <status>\0<path>\0`. The blob SHAs let you detect `moved` (same content), and let the page skip reading a side whose SHA is all zeros (added or deleted). Parse the NUL-separated format strictly.
- **Cursor:** base64url of JSON `{f: fromSha, t: toSha, o: offset, ty?: types, ids?: hash}`. Validate it on the way in (shape, hex SHAs), and answer 400 `invalid_cursor` on garbage. Recompute the summary list from the SHAs on each page call: it is cheap (one git diff) and stateless.
- **Pointer segments:** the id as the segment is not a strict RFC 6901 array index. That is deliberate: it is stable across reorders, and 29.6 resolves conflicts by these paths. Document it in the spec. Escape `~` → `~0` and `/` → `~1` inside segments (relation keys contain `:`, which is fine).
- **Set detection:** walk each record schema (`packages/schema/spec/json-schema/*.schema.json`, which `$ref`s the shared ones), and collect the JSON paths whose schema is `type: array` with `uniqueItems: true` and scalar `items`. `conclusion.attachment_ids` is nested in `conclusions[]`, so match paths with an item wildcard. Keep the ordered exceptions (album `items`) in one small table with a comment.
- **Body:** use the Markdown body after frontmatter exactly as stored. Don't normalise whitespace or line endings.
- **Performance:** the summary is one process. A page is one diff process plus one `cat-file` process. Parse lazily. For 50 records of ~5 KB each this is far under budget.
- **29.6 will reuse** `diffFrontmatter(a, b, type)`. Export it, and keep it pure (no git, no I/O).

### Previous story intelligence (29.4)

- Git runs in **main's root** for refs. Worktrees share refs and objects, so a branch needs no open worktree to be diffed. That is the main reason these endpoints are main-only and cheap.
- The 29.4 review taught:
  - validate names once, at the edge (`parseBranchName` in `server/src/branch/acting-branch.ts` decodes only the header);
  - map 503 to `busy` and 404 to `not_found` through `branchErrorType`;
  - every new route goes in `permissions.ts`; the GET-route table test in `routes/branches.test.ts` walks `HTTP_PERMISSIONS`, so it will cover the new GETs. Check that it treats them as main-only (it skips by pattern; `/api/diff` must be in `MAIN_ONLY` or that test fails).
- `pnpm -s typecheck` is silent on failure: judge it by the exit code. Rebuild core (`cd packages/core && npx tsc -b`) before server tests run against `dist`.
- The owner's `run.sh` may be running a vite watcher in a worktree; `pnpm build` fails with "another Vite build process". Build core and server with `tsc` and check the web with `tsc -b` in that case, and say so in the notes. Don't kill the owner's processes.

### Git intelligence

- Recent commits on dev:
  - `80c1def` merge of 29.4;
  - `b2c580c` feat(branches);
  - Epic 33/34 planning docs.
- Conventions:
  - conventional commit titles (`feat(diff): …`);
  - story work on a feature branch or a worktree when the owner asks, otherwise on `dev`;
  - the owner merges to `main` by PR only.

### Latest technical facts

- Git 2.4x:
  - `cat-file --batch` accepts `<rev>:<path>` names and answers `<name> missing` for absent ones;
  - `--end-of-options` is supported on `rev-parse` (git ≥ 2.24);
  - `diff --raw -z` emits NUL-terminated fields.
  - Check the installed version in the test setup only if a flag fails.
- Node 24 `child_process.execFile` with `encoding: 'buffer'` returns Buffers, which you need for byte-exact `cat-file` framing.
- React 19 / MUI 9: use `Stack` with `direction={{ xs: 'column', md: 'row' }}` as `ProposedDiff` does; theme palette `success.main` / `error.main` for the hunk marks.

### Project Structure Notes

- New files:
  - `core/src/git/diff.ts`, `core/src/git/diff.test.ts`, `core/src/git/line-diff.ts`, `core/src/git/line-diff.test.ts`;
  - `server/src/routes/diff.ts`, `server/src/routes/diff.test.ts`;
  - `web/src/features/review-queue/EntityDiff.tsx`, `EntityDiff.test.tsx`.
- Changed files:
  - `core/src/git/index.ts`, `core/src/index-db/upsert.ts` (export), possibly `core/src/git/exec.ts` (buffer option);
  - `server/src/app.ts` (`MAIN_ONLY`), `server/src/routes/register.ts`, `server/src/mcp-tools/register.ts`, `server/src/mcp-text-format.ts`, `server/src/auth/permissions.ts`, `server/src/auth/local-mode-routes.txt`, `server/src/server.integration.test.ts`;
  - `web/src/features/review-queue/ProposedDiff.tsx`, `web/src/api/*`;
  - `docs/ui/component-naming.md`, `docs/design/git-refs-spec.md`, `docs/operating/running-natively.md`.

### References

- `docs/design/git-refs-spec.md`:
  - §6 (API rows), §8 (entity diff), §9 (merge reuses the diff), §13 (29.3 row);
  - §12 "as built" notes from 29.4 (query/body names, main-only routes).
- `_bmad-output/planning-artifacts/epics.md`, Story 29.3 (line ~2572).
- `_bmad-output/implementation-artifacts/29-4-branches.md`: Review Findings and Completion Notes.
- `docs/ui/ui-rules.md` §3.5 (names map), §5 (phone widths).
- `_bmad-output/project-context.md`: top rules (provenance, privacy, no defaults on new optional fields).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed: a comprehensive developer guide has been created.
- 2026-12-31 implementation (on dev, uncommitted for review):
  - **Core** `git/diff.ts`:
    - `resolveDiffRef` (refuses unsafe refs before git runs; qualified refs; `--end-of-options`) and `mergeBase`.
    - `diffRefs`: one `git diff --raw -z --no-renames`. A delete plus an add of the same id collapses into `moved` (same blob) or `modified`. Pages read through one `cat-file --batch` with byte-exact framing (new `gitBytes` in `exec.ts`; names like "Müller" tested). The cursor carries both SHAs and a filter key.
    - `diffFrontmatter` is pure and exported for 29.6. Array items match by `id`, or by `kind:other_id` for relations. Sets are read from schema `uniqueItems` at first use. Album `items` also reports `reordered`. `updated*` is ignored.
    - `diffEntity` checks both layouts and answers `unchanged` when equal.
    - `git/line-diff.ts`: Myers diff, unified hunks, 3 lines of context, cap of 5,000 lines.
    - Exported `pickDisplayName` (index), `defaultSchemaDir` and `ENTITY_SCHEMA_NAMES` (validator).
  - **Server** `routes/diff.ts`:
    - `GET /api/diff` and `GET /api/branches/changes` (name in the query string).
    - MCP `diff_entity` and `get_branch_changes`: main-only (`MAIN_ONLY` gains `diff`; the MCP `MAIN_ONLY_TOOLS` skip the branch lease, so no worktree ever opens for them).
    - Names come from the page's files, then main's index, then the branch's index if it is already open.
    - Permissions, route pin, tool pins (60 → 62, in two tests) and an MCP instructions sentence updated.
  - **Web:**
    - `api/diff.ts` (client and mirrored types).
    - `EntityDiff.tsx`: field rows with readable labels (names for ids, "item" for facts, "parent Anna" for relations), chips for added/removed/changed/reordered/unchanged, note hunks marked with theme tokens in a self-scrolling block, and notices for moved / too long / unreadable.
    - `ValueCell` and `DiffNames` moved into `EntityDiff`. `ProposedDiff`'s update branch now renders through `EntityDiff` (Current/Proposed labels, unchanged rows kept dimmed). Its existing tests pass unchanged.
  - **Deviations (written into spec §8 "as built"):**
    - `tags` compares by position: the schema doesn't mark it `uniqueItems`. The story's example was wrong.
    - The record heading says "modified" (the chip says "changed").
    - No new screen, as planned (29.7).
  - **Speed:** the summary for 2,000 changed records takes about 12 ms, and a page of 50 about 14 ms. The test asserts 1 s and 500 ms (×3 on CI).
  - **Tests added:** core `diff.test.ts` (14) and `line-diff.test.ts` (9); server `routes/diff.test.ts` (5); web `EntityDiff.test.tsx` (6).
  - **Full run:** build ok, typecheck exit 0, lint 0 errors (the 4 warnings that were already there), Vitest 445 files with 3,923 passed and 34 skipped, Playwright 129 passed and 3 skipped.
  - **Not part of this story:** the dev worktree also has owner or other-session changes (`epics.md`; new `33-0-rename-to-otlet.md`; research folders). I left them untouched.

### File List

- `packages/core/src/git/diff.ts` (new)
- `packages/core/src/git/diff.test.ts` (new)
- `packages/core/src/git/line-diff.ts` (new)
- `packages/core/src/git/line-diff.test.ts` (new)
- `packages/core/src/git/exec.ts` (`gitBytes`)
- `packages/core/src/git/index.ts`
- `packages/core/src/index-db/upsert.ts`, `packages/core/src/index-db/index.ts` (export `pickDisplayName`)
- `packages/core/src/schema-validation/validator.ts` (export `defaultSchemaDir`, `ENTITY_SCHEMA_NAMES`)
- `packages/server/src/routes/diff.ts` (new)
- `packages/server/src/routes/diff.test.ts` (new)
- `packages/server/src/routes/register.ts`
- `packages/server/src/app.ts`
- `packages/server/src/auth/permissions.ts`
- `packages/server/src/auth/local-mode-routes.txt`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/mcp-text-format.ts`
- `packages/server/src/server.integration.test.ts`
- `packages/server/src/routes/blob-maintenance.test.ts`
- `packages/web/src/api/diff.ts` (new)
- `packages/web/src/api/index.ts`
- `packages/web/src/features/review-queue/EntityDiff.tsx` (new)
- `packages/web/src/features/review-queue/EntityDiff.test.tsx` (new)
- `packages/web/src/features/review-queue/is-person-id.ts` (review: record and item id patterns)
- `_bmad-output/implementation-artifacts/deferred-work.md` (review: 3 deferred)
- `packages/web/src/features/review-queue/ProposedDiff.tsx`
- `docs/design/git-refs-spec.md`
- `docs/operating/running-natively.md`
- `docs/ui/component-naming.md`

## Change Log

- 2026-12-31: Story created (bmad-create-story), ready-for-dev.
- 2026-12-31: Implemented (bmad-dev-story) on dev: core diff engine, HTTP + MCP, `EntityDiff`, docs, tests. Status → review.
- 2026-12-31: Code review: 30 patches applied (line-diff work cap, YAML dates, typed set members, branch-only `get_branch_changes` with cursors tied to the branch, misplaced files skipped, record/item id patterns and IdCopy in the web diff, items field by field, spec as-built). 3 deferred, 5 dismissed. Status done.
