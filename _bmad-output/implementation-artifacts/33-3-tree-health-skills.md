# Story 33.3: Tree-health skills: person review, maintenance, branches and review

Status: review

<!-- Created 2027-01-02 by bmad-create-story on lane-i (from dev at ba092a3). Source: epics.md Epic 33 (owner decisions 2026-12-31, cross-cutting ACs, Story 33.3; Story 33.5 for what is left to the wrap-up), Story 33.1 (file, Review Findings, Completion Notes), project-context.md, CLAUDE.md, the owner's personal person-review skill (read only, not copied: no names, ids or paths from it), the MCP tool table (packages/server/src/mcp-tools/tool-table.ts, branch-tools.ts, __snapshots__/tools-list.json), the server's MCP instructions (mcp-text-format.ts), the quality engine (packages/server/src/quality/checks.ts, engine.ts, service.ts, mcp.ts), operations/todos.ts, delete-conclusion.ts, mark-disambiguation-relation.ts, deletes.ts. -->

## Story

As an Otlet user who researches with Claude,
I want the plugin to know how to review one person, keep the whole tree healthy, and work with branches and the review queue,
so that I can say "review Anna Reppot", "what should I clean up?" or "try this on a branch" and Claude does it the careful way, through the MCP tools only, proposing changes I decide on.

## Owner decisions (binding, epics.md Epic 33, 2026-12-31)

- Writes stay staged; the agent approves or rejects only when the user asks it to in the session (33.1 narrows merges and undoing merges the same way).
- A CI test keeps the skills in step with the server's tool list (drift guard, 33.1).
- Cross-cutting: root README "Agentic research with Claude" stays current; no real family data, personal paths or ids; AI as a research peer; each SKILL.md short, details in `references/`; every tool a skill names exists on the server.
- Story 33.3: `person-review` generalised from the owner's personal skill, with no direct data-repo reads and no audit script: `get_tree_quality` (person_id), `get_entity`, `list_todos`, same audit codes and core-record to-dos. `tree-maintenance`: quality worklist, duplicates and placeholders, delete only with the user's OK, route to a clean tree. `branches-and-review`: knowing the branch, staged writes, batches and the review queue, approve/reject only on request, experiments on a branch.
- Left to 33.5: retiring the owner's own `person-review` project skill (with the owner's OK), CLAUDE.md plugin rules, getotlet.com pages, the Settings install lines.

## Story decisions (this story; conservative choices, owner may revise)

| # | Decision | Why |
|---|---|---|
| D1 | Skill folders `person-review`, `tree-maintenance`, `branches-and-review` under `plugins/otlet/skills/`; invoked `/otlet:<name>`. | Names from the epic. The plugin namespace keeps `/otlet:person-review` apart from the owner's personal `person-review` until 33.5 retires it. |
| D2 | Audit codes keep the owner's names (`unlinked-media`, `uncited-evidence`, `unsourced`, `duplicate`, `placeholder`, `preferred`, `date-conflict`, `chronology`, `relation`, `place`) and map each to the `get_tree_quality` checks that report it; the codes the quality engine doesn't compute (duplicate or placeholder facts within one person, preferred, evidence-vs-fact dates, spouse links on a marriage, gallery media other than supporting scans) are read from `get_entity`. | "Same audit codes" without an audit script: the server now computes most of them (Epic 23), the rest is a short read of the person record. |
| D3 | Core-record to-dos: the owner's table (birth or baptism, a marriage per spouse, death or burial unless possibly living; `missing` vs `unsourced`; priorities high/normal/normal), matched against `list_todos` by subject and title stem; `add_todo` passes `check` (`no-birth`, `no-death`, `unsourced-fact`) where a quality check raised it. | Same to-dos as before; `check` makes the quality page show them as handled (todos.ts). |
| D4 | The scan itself: MCP has no tool that returns image bytes, so the skill reads an attachment's record and transcription (`get_entity` on the AT- id) and asks the researcher for the image (or a transcription) when the decision depends on it; never changes a date or place from an index, caption or file name alone. | The owner's skill read scans from the data repo, which the plugin must not do. |
| D5 | Deleting: over MCP the only delete is `delete_conclusion` (one fact, staged, with `reason`), proposed only with the researcher's OK. People and sources can't be deleted or merged over MCP or in the app today; photos, albums and collections only in the app. A likely duplicate person is compared, then `mark_disambiguation_relation` (`different` or `candidate_same`, staged) plus a `duplicate` to-do; moving facts onto the record to keep is proposed only when the researcher asks. | Checked in operations/deletes.ts (photo, album, collection only, web), permissions.ts (no person or source delete route), e2e/serve.mjs ("a branch that deleted a person or a source: the app has no route for"). The task brief said "no delete tools over MCP"; `delete_conclusion` is one, for facts. |
| D6 | Standing approval from the owner's skill is dropped. A researcher who says at the start of a session "approve your person-review batches as you go" has asked in the session, for what they named. | 33.1's narrowing always applies. |
| D7 | Dropped as owner-specific: app and data-repo paths, the audit script and its flags, the owner's MCP label, the review log and open-questions files on the owner's disk, the owner's wiki lookup, Ancestry.com rules, the standing approval, the owner's name. Generalised: "other places the researcher keeps records" are checked only when they point you there; findings go to the chat summary, to-dos, and (if the researcher wants) a note on the person; a "reviewed" tag only if the researcher uses one. | Plugin for any Otlet user. |
| D8 | Provenance: each skill's `prompt_template_id` is `otlet/<skill>@<plugin version>`, written once per skill in its SKILL.md; the drift guard gains one additive check that every `"prompt_template_id": "…"` in a skill folder names that folder and the app version. | 33.1 pinned only otlet-research's; the same rule now covers all skills (also 33.2's). |
| D9 | `otlet-research` stays the core method; it gains a short "More skills" list pointing at the three skills (and at 33.2's when they land, by name only if present). Its branch and approval sections stay (they are the rule); detail on review-queue work and branch life cycle lives in `branches-and-review`. | Small, additive change to a shared file (lane 33.2 works in parallel). |
| D10 | Knowing the branch: no MCP tool reports which branch the researcher has open in the app (`/api/health` is HTTP and the skills never call HTTP). The agent works on main unless it passes `branch`; `list_branches` lists branches (ahead/behind, review, pending proposals, `yours`); when the researcher says they are on another branch, or writes answer 403 `workspace_only`, pass it. | Checked in branch-tools.ts, routes/branches.ts and the server instructions. |

## Acceptance Criteria

1. **Skill `person-review`** (`plugins/otlet/skills/person-review/SKILL.md` ≤150 lines, details in `references/`): goal (every fact backed by the records and media that support it, nothing contradicts); audit through `get_tree_quality` with `person_id`, `get_entity` (person, cited sources, attachments), `list_todos` with `subject`; the audit codes of D2 with their usual fix; look before you change (mechanical fixes vs questions for the researcher); fixes staged in batches (document → source + evidence + citation in the right order, linking existing evidence or media with full lists, filling text with `value_patch`, preferred); core-record to-dos as D3 (`add_todo`, `update_todo` to close ones no longer needed); re-check and report. No direct data-repo reads, no script, no owner-specific content (D7).
2. **Skill `tree-maintenance`**: the quality worklist (`get_tree_quality` summary, then `check` with `lineage`/`limit`/`offset`; your line first), working a check across people, duplicates (people: compare, `mark_disambiguation_relation`, `duplicate` to-do; facts: merge citations and media onto one, then `delete_conclusion` only with OK) and placeholder facts, what can and cannot be deleted (D5: what the agent does, what the researcher does in the app), when to use a branch, and the route to a clean tree (order of work, to-dos for what can't be fixed now, `check` on to-dos, re-checking after approval). Hands single-person work to `person-review`.
3. **Skill `branches-and-review`**: knowing the branch (D10), staged writes and their answers, batches (a batch belongs to the branch it was started on), the review queue (`list_staged_writes`, `list_batches`), approving or rejecting only on request (single, bulk, per-item results, `human_reasoning`, request ids), experiments on a branch (`create_snapshot`, `open_branch`, `branch` on every call, `request_branch_review`, `get_branch_changes`, `diff_entity`, `update_branch_from_main` with dry run, `merge_branch` dry run then tip and decisions only when asked, `undo_merge` only when asked, `discard_branch` only with OK, `list_merges`, `list_snapshots`, snapshot reads), hypothesis and workspace branches. Tool names and arguments match the server's tool table.
4. **Descriptions** trigger the right skill without overlapping `otlet-research` (which stays the core method) or each other; each SKILL.md says to follow `otlet-research` and cross-links the others.
5. **`otlet-research`** gets a small, additive pointer to the new skills (D9); nothing else in it changes beyond what that needs.
6. **Provenance** per D8 in each new skill; the drift guard checks it (additive test). The full guard passes for the new files (tool names, frontmatter, length, secrets, addresses).
7. **Docs:** plugin README lists the skills (additive); `docs/operating/claude-plugin.md` "What it contains" lists them, the maintainer note covers every skill's `prompt_template_id`; CHANGELOG `## Unreleased` entry. Root README: check the "Agentic research with Claude" section stays current (change only if needed).
8. **Checked against the real server** (throwaway server on port 3995, scratch data repo): `get_tree_quality` with `person_id` answers as the skill describes (issue fields `check`, `detail`, `refs`, `open_todo_checks`), `add_todo` with `check` shows up in `open_todo_checks`, and the branch tools answer as described (`open_branch` applied, writes on it `applied`, `request_branch_review`, `get_branch_changes`, `merge_branch` dry run, `discard_branch`). Server stopped and temp files removed.
9. `claude plugin validate --strict` passes on the repo root and `plugins/otlet`; build, typecheck (exit code), lint and the full vitest suite pass. No new dependencies, routes or MCP tools; the owner's personal skill, CLAUDE.md and `_bmad/` untouched.

## Tasks / Subtasks

- [x] T1 Drift guard: additive test for per-skill `prompt_template_id` (AC 6); see it pass on otlet-research alone.
- [x] T2 `person-review` SKILL.md + `references/audit-codes.md`, `references/fixes.md`, `references/core-records.md` (AC 1, 4, 6).
- [x] T3 `tree-maintenance` SKILL.md + `references/worklist.md`, `references/duplicates-and-deletes.md` (AC 2, 4, 6).
- [x] T4 `branches-and-review` SKILL.md + `references/review-queue.md`, `references/branches.md` (AC 3, 4, 6).
- [x] T5 `otlet-research` pointer (AC 5).
- [x] T6 Plugin README, guide, CHANGELOG; root README check (AC 7).
- [x] T7 Live check on port 3995 (AC 8); clean up.
- [x] T8 `claude plugin validate --strict`, build, typecheck, lint, full vitest (AC 9).

### Review Findings (2027-01-02)

Code review (Blind Hunter, Edge Case Hunter, Acceptance Auditor; 48 raw findings, 38 after merging duplicates): **35 patches** (all applied, owner pre-approved), **4 deferred** (server-side or owner parts split off patched findings, in `deferred-work.md`), **3 dismissed**. After the fixes the lane merged `dev` (Story 33.2, records skills).

**Server checks** (throwaway server on port 3995 from `packages/web/e2e/serve.mjs`, scratch repo, invented names; stopped by its task id and its temp folder removed):

- Workspace user on main (edge 1): not run live (needs auth mode with a workspace account); verified from `auth/branch-write-policy.ts` (`MCP_WRITE_POLICY`: registry writes `stage`, `add_todo`/`update_todo` `direct`, batches and uploads `support`, approvals `approve`) and its cell table in `branch-write-policy.test.ts` (workspace user, main: write with `main: 'stage'` allowed, `direct` → W, `support` → A, approve → W). So record writes, `delete_conclusion` and `mark_disambiguation_relation` are **staged** on main; only to-dos and approvals (and merges) answer 403 `workspace_only`. The 33.1 text "a write on main answers 403" was wrong and is fixed in `otlet-research` too.
- `value_patch` (auditor 1): refused with 400 "value_patch needs an object value" for a plain-text value (an occupation `OCCU`) and for a bare DateValue (a `baptism` whose value is `{precision, value, surety}`); accepted (staged) when adding `date` to an object value without one (a death `{place_text}`). `create_conclusion` on `born`/`died`/`baptized`/`buried`/`married` takes only a bare DateValue. Right way: `value_patch` on object values; otherwise `create_conclusion` with `preferred: true` citing the record, and the old one's removal with the researcher's OK once the new one is approved.
- `list_todos` (edge 5): default status is `["open"]` (answer `{rows, total}`); with all three statuses a `wontfix` to-do shows. A `wontfix` to-do with `check: "no-death"` does **not** cover the check (`open_todo_checks` lists only open ones; the check row says `has_open_todo: false`).
- Branches (edges 12, 15): a to-do added on `ai/owner/…` is listed only with that `branch`, not on main, and appears in the merge dry run as a `todo` record (merged like any record). `end_batch` without `branch` for a branch batch answers 404 "batch not found"; with `branch` it ends it. With an open batch, `discard_branch` and a real `merge_branch` answer 409 `branch_busy`; a dry run still answers the plan. `list_batches { status: "open" }` on main doesn't show branch batches; with `branch` it does.
- Re-runs (edge 2): an identical `update_conclusion` and an identical `create_source` (with or without the same minted `source_id`) are staged again (no `already_proposed`); `create_source` answers no id, and its pending row has no `target_entity`, so `list_staged_writes { target_entity: <source> }` can't find it. Unbatched writes land in `batch-default-<date>-…`.
- Places claim (blind 18): the only HTTP delete routes for records are photos, albums and collections (`routes/albums-photos.ts`, `routes/collections.ts`); no route or tool deletes people, sources or places. Kept.

**Patches (35, applied):**

- [x] [Review][Patch] **Standing "approve as you go" too broad** (blind) Never covers `delete_conclusion`, `mark_disambiguation_relation`, changed dates or places, relation changes, conflict or merge-conflict choices [person-review SKILL.md, fixes.md, tree-maintenance SKILL.md, duplicates-and-deletes.md, review-queue.md]
- [x] [Review][Patch] **Bulk approve by `batch_id`** (blind) Only rows the researcher named (normally this session's); list `list_staged_writes { batch_id }` first; never a default day batch; `staged_request_ids` preferred [review-queue.md, branches-and-review SKILL.md]
- [x] [Review][Patch] **Duplicate vs conflict contradiction** (blind+edge+auditor) One rule: same date/place/value = duplicate; different years = conflict, keep both; `duplicate` row's check column now "none (read from the record)" [audit-codes.md, fixes.md, duplicates-and-deletes.md, tree-maintenance SKILL.md]
- [x] [Review][Patch] **Delete before the move is approved; dangling photo events and to-do refs** (blind+edge×2) Move citations, media, photo events (`find_photos { event }` + `update_photo`) and to-do refs first; propose `delete_conclusion` only after that move is approved [fixes.md, audit-codes.md, duplicates-and-deletes.md]
- [x] [Review][Patch] **Merge with `all: "approve"`** (blind) A decision for every conflict; `all` never decides one; `keep_branch: true` unless the researcher says otherwise; report unmerged records [branches.md]
- [x] [Review][Patch] **Name-search evidence treated as mechanical** (blind) Mechanical only when `subject_refs` include the person; otherwise ask [person-review SKILL.md, audit-codes.md, fixes.md]
- [x] [Review][Patch] **Gallery document → source "mechanical" from a caption** (blind) Only with a transcription (or the image from the researcher); else ask or a to-do [person-review SKILL.md, audit-codes.md, fixes.md]
- [x] [Review][Patch] **Closing to-dos in SKILL.md step 4 lacked the pending-citation caveat** (blind) [person-review SKILL.md]
- [x] [Review][Patch] **Same-named personal skill may trigger alongside `/otlet:person-review`** (blind) Generic warning in the plugin README and a guide troubleshooting row (no owner paths); retiring the owner's own copy deferred [plugins/otlet/README.md, docs/operating/claude-plugin.md]
- [x] [Review][Patch] **`open_branch` answering `exists` reused blindly** (blind) Reuse only if clearly the same task; else a new title or ask [branches-and-review SKILL.md, branches.md]
- [x] [Review][Patch] **Branches and snapshots created unasked** (blind) Suggest; create when the researcher agrees or asked for bulk work [branches-and-review SKILL.md, branches.md, person-review, tree-maintenance, fixes.md, duplicates-and-deletes.md]
- [x] [Review][Patch] **To-dos are per branch** (blind+edge; verified) Not listed on main, merged as records, dropped by a discard; research gaps on main [branches-and-review SKILL.md, branches.md, core-records.md, fixes.md, worklist.md]
- [x] [Review][Patch] **`human_reasoning` could be invented** (blind) Relays only what the researcher said, marked as relayed [review-queue.md]
- [x] [Review][Patch] **Living threshold 100 vs server 110; unknown birth** (blind+edge) Possibly living = marked living, or born within 110 years with no death, or no birth year and no death; no death to-do; no details in notes or to-dos [person-review SKILL.md, core-records.md, fixes.md, tree-maintenance]
- [x] [Review][Patch] **Source id after approval** (blind+edge; verified) Mint `source_id`, `search` for the source first [person-review SKILL.md, fixes.md]
- [x] [Review][Patch] **"Source first" stated as fact** (blind+auditor) Worded as "may"; a record of another event supports a birth only with low surety and the reason [person-review SKILL.md, fixes.md]
- [x] [Review][Patch] **Provenance guard vacuous / quoted key only / lstat skips linked skills** (blind+edge+auditor) One test for all skills (reconciled with 33.2's): `templateIds` reads quoted and unquoted keys (fixture), at least one per skill folder, any `otlet/<skill>@<version>` names a real skill and the version; skill folders via `statSync` (broken links skipped; `walk` still skips links inside). Also: every skill the plugin docs and guide name as a skill ("the `x` skill", "`/otlet:x`") is a folder [claude-plugin.test.ts]
- [x] [Review][Patch] **tools.md delete line self-contradictory** (blind) Reworded; places claim verified [otlet-research/references/tools.md]
- [x] [Review][Patch] **Branch naming inconsistent; ambiguous branch** (blind) `ai/<name>/<slug>` everywhere (token's or account's name, the title as a slug); unclear branch → ask [branches-and-review SKILL.md, branches.md, otlet-research writing.md]
- [x] [Review][Patch] **Separate `update_conclusion` calls; preferred with sibling proposals waiting** (blind) One call per fact per round with every change; check `list_staged_writes { target_entity }` before `preferred` [person-review SKILL.md, fixes.md]
- [x] [Review][Patch] **Workspace rule wrong** (edge, High; verified from policy) Stated as the server does it; check before the first write; after `workspace_only` don't redo staged writes, report them [branches-and-review SKILL.md, branches.md, fixes.md, otlet-research SKILL.md and writing.md]
- [x] [Review][Patch] **Re-runs stage duplicates** (edge, High; verified) Audit step 6: `list_staged_writes { target_entity, status: "proposed" }` and `list_batches { status: "open" }`; these tools don't answer `already_proposed` [person-review SKILL.md, fixes.md, tree-maintenance SKILL.md, duplicates-and-deletes.md, branches-and-review SKILL.md, review-queue.md]
- [x] [Review][Patch] **A scan counted as a vital fact's record** (edge) A record = cited evidence; a scan alone → make it a source with evidence [person-review SKILL.md, core-records.md, audit-codes.md]
- [x] [Review][Patch] **`list_todos` open only; wontfix re-opened** (edge; verified) Match across statuses; never re-open or re-add a `wontfix` stem; only open to-dos cover a check [core-records.md, person-review SKILL.md, worklist.md, tree-maintenance SKILL.md]
- [x] [Review][Patch] **No check of a round's results before the next** (edge) `list_staged_writes { batch_id }`; go on only with approved prerequisites; report rejections [person-review SKILL.md, fixes.md, tree-maintenance SKILL.md]
- [x] [Review][Patch] **Birth without a date** (edge) New row and recipe in core-records.md (object value: `value_patch { date }`; bare date: `create_conclusion`)
- [x] [Review][Patch] **Spouse rule contradiction** (edge) To-dos on the reviewed person only; the spouse named and mentioned in the report [core-records.md]
- [x] [Review][Patch] **Open batch after a crash** (edge; verified) `list_batches { status: "open", branch }`, `end_batch { batch_id, branch }`; 409 `branch_busy` named [branches-and-review SKILL.md, branches.md]
- [x] [Review][Patch] **`not_your_branch` after a token rotation** (edge) Open a new title; report the old branch [branches-and-review SKILL.md]
- [x] [Review][Patch] **Merge refusal list incomplete** (edge) Adds `list_staged_writes { branch, status: "proposed" }`, `branch_busy`, 403 (no approve, `workspace_only` even on a branch, someone's workspace) [branches.md]
- [x] [Review][Patch] **`lineage` is a list; `list_todos` paged** (edge) [tree-maintenance SKILL.md, worklist.md, core-records.md, fixes.md]
- [x] [Review][Patch] **Same `_batch_id` for attach and evidence** (edge) [fixes.md, person-review SKILL.md]
- [x] [Review][Patch] **`value_patch` on string or DateValue values** (auditor; verified) [fixes.md, person-review SKILL.md, audit-codes.md, core-records.md, duplicates-and-deletes.md]
- [x] [Review][Patch] **branches-and-review didn't link the other two** (auditor) Description and intro [branches-and-review SKILL.md]
- [x] [Review][Patch] **`plugin.json` / marketplace descriptions named only otlet-research** (auditor) Reworded for all six skills (with 33.2's) [plugins/otlet/.claude-plugin/plugin.json, .claude-plugin/marketplace.json]

**Deferred (4):**

- [x] [Review][Defer] **A person merge tool** (from the duplicates findings) — no merge over MCP or in the app; skills keep both records marked `candidate_same`.
- [x] [Review][Defer] **Server answering `already_proposed` / `unchanged` for more tools** (edge 2, server side) — `update_conclusion`, `create_conclusion`, `create_source`, `create_evidence`, `attach_to_entity`, `delete_conclusion`, `mark_disambiguation_relation`, `update_person_relations`; and a `target_entity` on pending `create_source` rows.
- [x] [Review][Defer] **Workspace guard on the server** (edge 1, server side) — a way for an agent to learn it acts for a workspace user before writing, or staging of their main writes onto the workspace.
- [x] [Review][Defer] **Retire the owner's personal person-review skill** (blind 9) — Story 33.5, with the owner's OK; the README and guide warn meanwhile.

**Dismissed (3):** auditor 4 (`document-to-evidence` named before 33.2 landed: resolved by the merge, and the new skill-name check guards it); auditor 5 (otlet-research `tools.md` rewrite beyond AC 5: accepted deviation, the old line was wrong); auditor 8 (CLAUDE.md "no delete tools over MCP": already corrected on dev in 4713409).

## Dev Notes

### What exists (read before changing)

- **Plugin (33.1):** `plugins/otlet/` (plugin.json 3.0.0, `.mcp.json`, README), skill `otlet-research` (SKILL.md + `references/method.md`, `writing.md`, `tools.md`). Conventions: bare tool names in backticks, prefix `mcp__plugin_otlet_otlet__` stated once; `_request_id` written as `<ULID>`; provenance `{ model, version, prompt_template_id: "otlet/<skill>@3.0.0" }`; approve/reject/merge/undo only when asked in the session, for what was named; 401 or "not allowed" → stop and ask for a new token; 403 `workspace_only` → the researcher's `work/<user>/…` branch; a tool missing from the list → tell the researcher; invented names (Reppot).
- **Drift guard:** `packages/server/src/mcp-tools/claude-plugin.test.ts`: every verb-first snake_case name in plugin Markdown/JSON must be a tool or an argument name; no foreign `mcp__…__` prefix; SKILL.md ≤150 lines with `name` = folder and a `description`; versions agree; no secrets, personal paths or private addresses; otlet-research's writing.md holds exactly one `prompt_template_id`.
- **Quality (`get_tree_quality`):** args `check` (enum of check ids), `person_id`, `home`, `lineage` (`ancestor`, `close`, `other`, with `check`), `limit` (≤200, default 50), `offset`, `include_stats`. With `person_id`: `{ id, name, score, rag, lineage, generation?, areas, issues: [{ check, title, area, tab, hint, detail, refs, other_id? }], rank, of, open_todos, open_todo_checks }`. Checks (checks.ts): missing `no-birth`, `no-death` (born >110 years ago), `no-parents` (direct ancestors), `vague-date`, `place-unlinked`, `no-sex`; inconsistent `death-before-birth`, `lifespan`, `parent-age`, `born-after-parent-died`, `conflicting-facts` (different years, none preferred), `one-sided-relation`, `parents-same-sex`; evidence `unsourced-fact` (vital facts with no evidence_refs), `low-surety`, `media-not-on-fact` (role `supporting_scan` only), `uncited-evidence` (cited by no fact anywhere); duplicates `possible-duplicate` (same name key, birth within 2 years; skipped for pairs marked `different`).
- **To-dos:** `add_todo { subject, title, kind, priority?, details?, refs?, check? }` (kinds missing, inconsistent, duplicate, unsourced, question, other; priorities low, normal, high), `update_todo { id, status done|wontfix|open, resolution, … }`, `list_todos { subject?, status?, kind?, limit?, offset? }`; written at once; read details with `get_entity` on TD-.
- **Facts:** `update_conclusion { entity_id, conclusion_id, evidence_refs (replaces), attachment_ids (replaces), value_patch (shallow merge, null removes), preferred (demotes siblings), reasoning }`; `delete_conclusion { entity_id, conclusion_id, reason }` staged, media kept, no sibling promoted; `create_conclusion { target_entity, fact, value, evidence_refs, attachment_ids, preferred, surety, reasoning }`.
- **Duplicates:** `mark_disambiguation_relation { entity_id_a, entity_id_b, relation: different|candidate_same, reasoning }` staged; `different` adds the pair to `dnd_pair_ids` (the quality check then skips it).
- **Reading:** `get_entity` returns frontmatter + body only (no backlinks, no image bytes). Evidence that names a person but sits on another person's facts: `search` by name, `get_collection` with `person_id`, `find_photos` with `person_id`.
- **Staged writes:** answers `{ request_id, status: staged|applied|unchanged|exists|already_proposed, branch? }`; `request_id` of a staged write is the `staged_request_id` for approval. Reads show the archive as it is: a staged change is not visible until approved (on a branch writes apply at once).
- **Branch tools (branch-tools.ts):** `list_branches { review_requested? }`; `diff_entity { id, from, to }`; `get_branch_changes { name, types?, kinds?, cursor?, limit? }`; `open_branch { title, purpose?, from? }` (no `branch`); `request_branch_review { summary, name? }`; `discard_branch { name, reasoning }`; `merge_branch { name, dry_run?, decisions?, all?, reasoning, tip, main?, keep_branch? }`; `update_branch_from_main { name?, dry_run?, resolutions?, tip?, main? }`; `undo_merge { commit, id?, reasoning }`; `list_merges { limit? }`; `list_snapshots {}`; `create_snapshot { title, reasoning, at? }`. A batch belongs to the branch it was started on (flush-batch.ts).
- **Review tools:** `list_staged_writes { status, batch_id, target_entity, entity_type, proposed_by_agent, surety, limit, offset }`, `list_batches { status open|closed|all, limit, offset }`, `approve_staged_write { staged_request_id, human_reasoning, approval_request_id }`, `reject_staged_write { staged_request_id, human_reasoning, rejection_request_id }`, bulk tools with `batch_id` or `staged_request_ids` (+ `bulk_request_id`).

### The owner's personal skill (source; read only)

Kept in spirit: the goal and the Facts-page standard; the audit codes and their usual fixes; "look before you change" with mechanical fixes vs questions; the two-step document → source + evidence + citation order (the app applies attachments before a source's creation inside one batch); full lists for `evidence_refs` and `attachment_ids`; `value_patch`; preferred on single-valued facts only; core-record to-dos with their titles, kinds, priorities, refs, matching by title stem and closing stale ones; "what you already searched" in details; re-run the audit; don't invent data; originals over indexes; keep existing tags, citations and media. Dropped: see D6, D7.

### Testing

- Vitest, node environment; root `npx vitest --run --maxWorkers=4` runs the guard in CI.
- No real family data; invented names only (Reppot is approved). No personal paths.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Epic 33, Story 33.3, Story 33.5]
- [Source: _bmad-output/implementation-artifacts/33-1-plugin-skeleton-mcp-core-skill.md]
- [Source: packages/server/src/quality/checks.ts, engine.ts, service.ts, mcp.ts]
- [Source: packages/server/src/mcp-tools/branch-tools.ts, tool-table.ts, __snapshots__/tools-list.json]
- [Source: packages/server/src/mcp-text-format.ts]
- [Source: packages/server/src/operations/todos.ts, delete-conclusion.ts, update-conclusion.ts, mark-disambiguation-relation.ts, deletes.ts]
- [Source: _bmad-output/project-context.md (AI-as-peer framing, rules 2, 6, 7, 8)]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), 2027-01-02, worktree lane-i (from dev at ba092a3).

### Debug Log References

- Drift guard first (T1): the new per-skill `prompt_template_id` test passed on otlet-research alone. Mutation check after T2-T4: a wrong id in tree-maintenance (`otlet/otlet-research@3.0.0`) and a misspelt tool (`list_todo`) each failed the guard with file and value; reverted.
- Live check (AC 8), throwaway server `E2E_PORT=3995 node packages/web/e2e/serve.mjs` (scratch data repo, isolated env), MCP over HTTP switched on with a generated token, a throwaway MCP SDK client in a temp folder outside the repo, invented Reppot people:
  - `get_tree_quality` with `person_id` answered `{ id, name, score, rag, lineage, areas, issues: [{ check, title, area, tab, hint, detail, refs, other_id? }], rank, of, … }`; seen: `no-birth`, `no-death`, `no-sex`, `no-parents`, `unsourced-fact` (refs `P-…#CO-…`), `possible-duplicate` (with `other_id`). `add_todo` with `check: "no-birth"` then showed in the answer's open-to-do checks and in `list_todos` (`check_id`); the `check` worklist row showed the to-do as covering it.
  - Main: writes answered `staged` with their id; `delete_conclusion` and `mark_disambiguation_relation` staged; `create_conclusion` needs `surety`; `list_staged_writes` filters by `batch_id` and `target_entity`; a write without `_batch_id` went to a default batch of the day; `bulk_approve_staged_writes` with `batch_id` answered succeeded/failed/skipped counts and a status per item.
  - Branch: `open_branch` answered `opened` with `ai/<you>/<slug>`; the same title again answered `exists` with the old branch, which was behind main, and a write to a record added to main since failed (file not on the branch): the skills now say to check `behind` and run `update_branch_from_main` first. Writes with `branch` answered `applied`; `get_tree_quality` with `branch` showed the change at once (no-death gone on the branch, still on main). `end_batch` without `branch` answered 404 for a branch batch, and the open batch then blocked `discard_branch` (409 `branch_busy`): the skills say `branch` on `start_batch` and `end_batch` too. `open_branch` with `branch` refused (400). `request_branch_review`, `list_branches` (`ahead`, `behind`, `review`, `yours`, `pending_proposals`; `review_requested: true`), `get_branch_changes`, `diff_entity`, `merge_branch` dry run (`tip`, `main`, entries with conflicts) and then with `tip`, `main`, `all: "approve"`, `reasoning` (merged, `merged/…` tag), `list_merges`, `update_branch_from_main` dry run, `create_snapshot`, `list_snapshots`, a read with `branch: "snap/<slug>"` and a write refused there (409 `read_only_ref`), `discard_branch` (a `discarded/…` tag): all as described.
  - Server stopped (TaskStop), the temp data folder and `.repo-path-3995` removed by serve.mjs, the client script and token file deleted.
- `claude plugin validate --strict .` and `claude plugin validate --strict plugins/otlet`: passed (only the plugin-directory advice about a privacy policy URL, as in 33.1).
- `pnpm -s build` 0, `pnpm -s typecheck` 0, `pnpm lint` 0 errors (4 existing warnings elsewhere), full `npx vitest --run --maxWorkers=4`: 523 files passed, 3 skipped; 5032 tests passed, 1 expected fail, 43 skipped (both full runs green).

### Completion Notes List

- Three skills under `plugins/otlet/skills/`, each with a short SKILL.md (person-review 116 lines, tree-maintenance 80, branches-and-review 84) and details in `references/`; each says to follow `otlet-research`, states the tool prefix once, carries its own provenance (`otlet/<skill>@3.0.0`), and cross-links the others.
- **person-review** (from the owner's personal skill): the audit is `get_tree_quality` with `person_id` + `get_entity` (person, cited sources, attachments) + `list_todos`; the owner's audit codes kept, each mapped to the quality checks that report it, and the ones the server doesn't compute read from the person record (references/audit-codes.md). Kept: goal, look-before-you-change (mechanical vs ask), the source-first order for gallery documents, full lists for `evidence_refs`/`attachment_ids`, `value_patch`, preferred on single-valued facts, core-record to-dos (same titles, kinds, priorities, refs, title-stem matching, closing stale ones, "what you searched" in details), re-check, ground rules. New: `check` on to-dos; one `update_conclusion` per fact per round; staged changes aren't visible until approved; the image can't be read over MCP, so ask for it or a transcription. Dropped (D6, D7): paths, the script and its flags, the owner's MCP label, the owner's review and open-questions files, the wiki lookup, Ancestry.com rules, the standing approval, the owner's name. No name, id or path from the owner's skill was copied; examples use invented Reppot names and places.
- **tree-maintenance**: quality summary and worklist (`check`, `lineage`, `limit`, `offset`, `home`, `include_stats`, `branch`), the check catalogue with fixes and to-do kinds, a suggested order, duplicates (people: compare, `mark_disambiguation_relation`, `duplicate` to-dos, consolidate only when asked; facts: move citations, then `delete_conclusion` with OK), placeholders, a table of what can be deleted over MCP vs in the app, re-check after approval.
- **branches-and-review**: knowing the branch (no tool reports the app's open branch; `list_branches`; `workspace_only`; snapshots read-only), proposals and their answers, batches per branch, the review queue, approving/rejecting only on request (incl. a session-start request for named batches), the branch life cycle with the real arguments (checked live), merging and undoing only when asked with a dry run, discarding with OK, hypothesis and workspace branches.
- **otlet-research**: a three-line "Other skills" list in SKILL.md, and the last line of references/tools.md corrected (the only delete over MCP is `delete_conclusion`; photos, albums and collections are deleted in the app; people, sources and places can't be deleted in Otlet today). Its branch and approval rules stay where they are (they are the rule every skill follows).
- **Drift guard**: one additive test (every `"prompt_template_id": "…"` in a skill folder is `otlet/<folder>@<app version>`); also covers 33.2's skills when they land.
- **Docs**: plugin README (skill table, three prompts, `/otlet:<skill>` list), guide "What it contains" rows and the maintainer note on every skill's `prompt_template_id`, CHANGELOG `## Unreleased` entry under "Claude plugin". Root README section checked: still current, not changed.
- No new dependencies, routes or MCP tools; `permissions.ts`, `local-mode-routes.txt`, the MCP pin and tools snapshot untouched. The owner's personal skill, CLAUDE.md, `_bmad/` and the owner's Claude config untouched. No sprint-status.yaml in this worktree (gitignored), so only the story file carries the status.

**Open questions / decisions for the owner**

1. **Deleting and merging people (D5).** Otlet has no delete or merge for people, sources or places, over MCP or in the app. The skills say so and fall back to `mark_disambiguation_relation` + a `duplicate` to-do, and consolidating facts onto the record to keep only when asked. The brief said "no delete tools over MCP"; `delete_conclusion` exists and is staged, so the skills use it (for one fact, only with the researcher's OK). A person merge would be its own story.
2. **Standing approval dropped (D6).** Your personal skill relied on a standing permission to approve. The plugin skill only counts a request made in the session; saying at the start "approve your person-review batches as you go" is enough. If you want a standing rule instead, that needs a decision against the 33.1 narrowing.
3. **Source-first order.** The two-round document recipe (source approved before attaching) comes from your skill's note that the app applies attachments before a source's creation inside one batch. I did not re-test that ordering on the server; on a branch it doesn't matter (writes apply at once).
4. **Scans over MCP (D4).** There is no tool that returns an attachment's image, so the agent asks for the image or a transcription when a decision depends on it. A read-image tool would make person-review work without that step.
5. **otlet-research description** still mentions "what to fix first" and branches, so it loads alongside tree-maintenance and branches-and-review; that is intended (it is the core method), but the descriptions could be narrowed in 33.5 if Claude picks the wrong one.
6. **plugin.json and marketplace description** still say "adds the otlet-research skill"; left for 33.5 (lane 33.2 also adds skills) to reword once for all skills.
7. **Retiring your personal person-review skill** is 33.5, with your OK. Until then `/otlet:person-review` (plugin) and your `person-review` can both trigger; the plugin's uses `mcp__plugin_otlet_otlet__*` tools.

### File List

- `plugins/otlet/skills/person-review/SKILL.md` (new)
- `plugins/otlet/skills/person-review/references/audit-codes.md` (new)
- `plugins/otlet/skills/person-review/references/fixes.md` (new)
- `plugins/otlet/skills/person-review/references/core-records.md` (new)
- `plugins/otlet/skills/tree-maintenance/SKILL.md` (new)
- `plugins/otlet/skills/tree-maintenance/references/worklist.md` (new)
- `plugins/otlet/skills/tree-maintenance/references/duplicates-and-deletes.md` (new)
- `plugins/otlet/skills/branches-and-review/SKILL.md` (new)
- `plugins/otlet/skills/branches-and-review/references/review-queue.md` (new)
- `plugins/otlet/skills/branches-and-review/references/branches.md` (new)
- `plugins/otlet/skills/otlet-research/SKILL.md` (modified: other skills list)
- `plugins/otlet/skills/otlet-research/references/tools.md` (modified: deleting line)
- `plugins/otlet/README.md` (modified: skill table, prompts, skill commands)
- `packages/server/src/mcp-tools/claude-plugin.test.ts` (modified: per-skill provenance test)
- `docs/operating/claude-plugin.md` (modified: skills in "What it contains", maintainer note)
- `CHANGELOG.md` (modified: Unreleased entry)
- `plugins/otlet/skills/otlet-research/references/writing.md` (review: workspace rule, branch naming)
- `plugins/otlet/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` (review: descriptions name all skills)
- `_bmad-output/implementation-artifacts/deferred-work.md` (review: deferred items)
- `_bmad-output/implementation-artifacts/33-3-tree-health-skills.md` (this story)

## Change Log

- 2027-01-02: Story created (bmad-create-story) on lane-i; status ready-for-dev.
- 2027-01-02: Implemented (bmad-dev-story): three skills, guard test, docs; checked against a live server on port 3995; status review.
- 2027-01-02: Code review (bmad-code-review): 35 patches applied, 4 deferred, 3 dismissed; server behaviour checked on port 3995; merged dev (Story 33.2) and reconciled the provenance test, README, guide, otlet-research pointer and CHANGELOG.
