# Story 29.1: Git refs ADR and routing rule

Status: done

<!-- Created 2026-12-31 by bmad-create-story. Epic 29 (Git snapshots, branches and merge), first story. Source: SCP 2026-12-22 §4.5 (Epic 29), §4.7 (FR77–FR79), §4.8 (P6); SCP 2026-12-25 (no change to 29; snapshots and branches run on the Unraid copy). Gate: no other Epic 29 story starts before ADR-P6 is Accepted. Design story: Markdown only, no code. Modelled on 27.1 (ADR-P4) and 28.1 (ADR-P5). Code surveyed on dev at cf99d42. -->

## Story

As the owner of the archive,
I want the way the app uses git refs (snapshots, branches, AI work on a branch, merge back, hypotheses and workspaces) decided and written down, with alternatives and consequences, plus a spec precise enough to build 29.2–29.9 from,
so that Epic 29 builds on one model that fits what already exists (the 31.2 working branch, staging, the single index, GitHub sync, server mode) instead of the December 22 plan, which predates all of them.

## Context

### Approved direction (SCP 2026-12-22, unchanged by SCP 2026-12-25)

| # | Decision | Source |
|---|---|---|
| D1 | Branches for all four uses: snapshots, AI on a branch, hypotheses, workspaces, delivered rung by rung (rung 1: 29.1–29.3; rung 2: 29.4–29.7; rung 3: 29.8–29.9) | SCP-22 l.67, l.81–82 |
| D2 | "Staging is the suggestion inbox, branches are the workspace, and one review surface covers both with the same approve / reject + reasoning semantics." | SCP-22 §4.5 |
| D3 | Routing rule: small, independent proposals go to staging (main only); bulk or coherent work goes on a branch | SCP-22 l.68, §4.5 |
| D4 | Ref naming `snap/`, `ai/`, `hypo/`, `work/<user>/`; one worktree plus one index per branch; limits on open worktrees; standard git only (NFR28) | SCP-22 §4.5 (29.1) |
| D5 | Merge per entity: three-way on parsed fields, conflicts per field, graph validation after the merge (no third parent, no cycles); each entity's decision and reasoning recorded in the `human_decision` / `human_reasoning` shape | SCP-22 §4.5 (29.6), risk l.92 |
| D6 | New FRs: FR77 snapshots, FR78 branches + AI on a branch, FR79 merge per entity with recorded reasoning. v1.5 success criterion: "one AI import reviewed and merged from a branch" | SCP-22 §4.7, l.199 |
| D7 | Agents may approve, including whole batches, with no gate | memory `project_agents_may_approve` (2026-12-19), SCP-22 29.5 |

### What changed since the plan (the ADR must reconcile these)

1. **The 31.2 working branch already exists, and it is a single-checkout model.** `packages/core/src/git/branches.ts`: `switchBranch` (:108) does a plain `git checkout` of the one working tree under `withRepoWriteLock(repo,'branch')`, then `realign` (:97–105) refreshes the one index from `changedPaths(before→after)` and rewrites `index-head`. No worktrees exist anywhere (`git worktree` is not used in packages/ or scripts/). The branch lives only in git HEAD; there is no settings key. Discard (`resetBranchToMain`, :135) keeps the old tip as `refs/discarded/<name>/<time>` and resets to main. It is local mode only: `routes/branches.ts:18–25` answers 409 in server mode. D4's "one worktree + one index per branch" contradicts this.
2. **Staging works on any branch today.** Nothing in `packages/core/src/staging/` checks the branch. Committed pending proposals travel with their branch, and after a switch `rebuildStaging` refills the rows from the new HEAD. The switch is refused while uncommitted `staging/` files exist (an open batch, `branches.ts:89–95`). Decided proposals are read from history with `git log --diff-filter=D -- staging/` on HEAD only (`staging/history.ts:322–334`). The `batches` table exists only in SQLite and is not branch-scoped. D3's "staging on main only" would take away something 31.2 gives today.
3. **Server mode is multi-user (ADR-P4, ADR-P5).** One HEAD switch would change the branch for every user and agent at once, which is why 31.2 is local-only. Any Epic 29 branch model has to work on the Unraid server, the primary writer.
4. **GitHub sync pushes main only.** `syncWithRemote` (`git/sync.ts:239`) fetches `+refs/heads/main:refs/remotes/origin/main --no-tags`, refuses unless HEAD is main (:274), pushes `HEAD:refs/heads/main` (:332), and merges with a `--no-ff` commit (never a rebase; ADR-P5 decision 7). Local mode: `routes/data-sync.ts`; server mode: `server/src/git-sync/scheduler.ts`. Branches and tags never reach GitHub today.
5. **One index per repo.** `stateDir(repo)/index.db` (`index-db/database.ts:89`) and one `index-head` file (`git/sync.ts:186–206`).
6. **The data repo is still large.** The 26.7 history rewrite was split into Story 26.10 (backlog): `.git` is about 2.8 GB. Worktrees share the object store, so a worktree costs one checkout of the files (about 14k entity files, no binaries since stage B), not a copy of `.git`. The SCP's "depends on Epic 26 (small repo)" no longer blocks; say so.
7. **Custom refs already exist:** `refs/discarded/*` (31.2) and `refs/ancestry-setup/probe-*` (28.5 setup write test, deleted at once). `docs/operating/backup-restore-procedure.md` l.33/l.47 says export bundles hold local branches and tags only and that "the app uses none of" the other refs. That is already false for `refs/discarded/*`. NFR28 (`prd.md` l.858) forbids "non-standard ref structures".
8. **Reverts:** ADR-P2 refuses to revert merge commits and pre-reshard commits (`architecture.md` l.1060). FR55 promises any merge can be reverted with standard git.
9. **No entity diff exists on the server.** The only field-level diff is the web `ProposedDiff.tsx` (Story 7.4, 479 lines: current entity vs proposed payload). Git diffs today are path lists (`changedPaths`) and one previous file version (`attachments/blob-history.ts:179`).
10. **Overlap with Story 10.4** (entity merge, backlog): merging two entities on one branch (winner, `merged_into`, backlinks rewritten, reversible). 29.6 merges one entity's versions across two branches. They share reasoning recording, graph validation and backlink integrity.
11. **Word clash:** PRD FR74 and identity-access-spec §8 use "branch" for a family branch (share links "a branch of up to 10 generations").

### Code facts the ADR builds on (all on dev at cf99d42)

| Area | Today | Where |
|---|---|---|
| Write lock | One FIFO, re-entrant mutex per repo path, in-process, 30 s timeout → `RepoBusyError`; labels tx, branch, git-sync, archive, revert | `core/src/transaction/repo-write-lock.ts` |
| Transaction | Write files → validate → index → `gitAdd` + path-scoped `gitCommit`; snapshot rollback; `skipGitCommit` for batches; `processed_requests`; `notifyCommitted` | `core/src/transaction/with-transaction.ts:220–575` |
| Commit message | `<op>(<scope>): summary`, then `request_id:`, `batch_id:`, `provenance:`, extra `key:` lines (26.9), `reasoning: \|`. Real git trailers only for `Via-Token:` and `Ancestry-Sync: merge` | `core/src/git/commit.ts:54`, `identity.ts`, `sync.ts:299` |
| Staging files | `staging/<batch_id>/<request_id>.md`, `human_decision`, `human_reasoning`; the decision commit deletes the file and carries `staged_decision`, `staged_request_id(s)`, `decided_at`, `reasoning_json`, `edited_payload`, `decided_by` | `core/src/staging/types.ts:44–78`, `history.ts:9–21`, `approve.ts:191–209` |
| Batches | SQLite only; open-batch files stay uncommitted in a buffer until flush | `core/src/index-db/batches.ts`, `staging/batch-commit-buffer.ts` |
| Branch API | `GET /api/branches`, `POST /api/branches/switch {branch, create?}`, `POST /api/branches/reset {branch}`, capability `settings`; no MCP tools | `server/src/routes/branches.ts`, `auth/permissions.ts:165–167` |
| Health | `branch: currentBranch()` | `server/src/routes/health.ts:35` |
| Blob GC | Only on main (`notOnMainReason`) | `routes/blob-maintenance.ts:205,228`, `scripts/blobs/store-cli.ts:89` |
| Live events | `notifyCommitted` → SSE; the web drops all queries on `branch-switch` | `server/src/live-events.ts:11`, `web/.../BranchPanel.tsx:40`, `shell/BranchSwitcher.tsx:57` |
| Permissions | `Capability` union (public … token), `HTTP_PERMISSIONS`, `MCP_PERMISSIONS`; an unlisted route stops startup | `server/src/auth/permissions.ts:19,36,198` |
| Web branch UI | `BranchPanel`, `BranchBanner`, `BranchSwitcher` (after the logo, local mode only: ui-rules §1.6) | `packages/web/src/features/settings/`, `shell/` |
| Export | Bundle of `refs/heads/*` and `refs/tags/*` | `core/src/backup/import.ts:250,255`, `repo-facts.ts:139` |

## Acceptance Criteria

1. **ADR-P6 "Git refs, branches and merge" in `architecture.md`**, in "v1.5 Platform decisions (ADR-P1…)", after ADR-P5 (insert at about l.1543, before `### Decision Impact Analysis`, with a `---` before it as at l.1319).
   - Same parts as ADR-P4/P5: Status (Proposed → Accepted on owner approval), Context (with "surveyed on dev at <sha>"), Decision (numbered items), Alternatives considered (each with its reason for rejection), Consequences, Affects (FRs/NFRs, stories).
   - It decides at least:
     - **(a) The branch model.** How a branch other than main is opened for reading and writing, given 31.2's single checkout and multi-user server mode. Compare at least:
       - A: keep one checkout and switch HEAD (31.2), with branches local-only and Epic 29 limited to local mode;
       - B: main stays the primary checkout; every other open branch gets a git worktree under `stateDir` (e.g. `stateDir/worktrees/<encoded ref>`) with its own `index.db` and `index-head`, opened on demand and closed when idle;
       - C: no checkout for branches; read and write branch content straight from git objects (`git show`, `hash-object`, `commit-tree`, `update-ref`) with an index per branch.
     - Say what happens to 31.2's switcher under the chosen model (kept as the local "default branch for this browser", rebuilt on the new model, or retired), and what the Docker server shows instead of 409. Say whether the write lock stays per repo or becomes per worktree, and why (git's own `index.lock` and ref locks; `withRepoWriteLock` keying in `repo-write-lock.ts`).
     - **(b) Ref namespaces.** A table of every ref the app creates or reads: main; snapshots (recommend annotated tags `refs/tags/snap/<slug>`); AI branches (`refs/heads/ai/<agent or token name>/<slug>`); hypotheses (`refs/heads/hypo/<slug>`); workspaces (`refs/heads/work/<user>/<slug>` or one per user); user-named branches from 31.2 (no prefix); discarded tips (today `refs/discarded/<name>/<time>`); the setup probe. For each: who may create, move and delete it, its name rules (`validBranchName`, `branches.ts:74`, max 100 chars), whether it is pushed, whether it is in the export bundle. Decide whether `refs/discarded/*` moves to a standard place (e.g. `refs/tags/discarded/<name>/<time>`) so NFR28 and the export hold, and what migrates existing discarded refs.
     - **(c) NFR28 interpretation.** State plainly what "standard ref structures" means (recommend: only `refs/heads/*` and `refs/tags/*` persist; anything else is transient and deleted in the same operation) and amend NFR28's wording in the PRD accordingly.
     - **(d) The routing rule.** Where a write goes, as a decision table: by caller (web user, MCP agent), by target (main, a branch), by shape (a single proposal, a batch, an import). Reconcile D3 ("staging on main only") with today (staging works on any branch). Recommend one of: staging stays on any branch (the inbox of that branch); or staging on main only and writes on a branch apply directly (the branch is the review unit). Say what an MCP agent does by default (stage on main, or open an `ai/` branch for a batch), who decides, and whether `start_batch` can open a branch. Say what happens to pending proposals that sit on a branch when it is merged or discarded.
     - **(e) Index and live events per branch.** One `index.db` per open branch or worktree (or one shared db with a branch column), where it lives, how it catches up (`catchUpIndex`, `refreshIndexForPaths`), size and count limits (the "limits on open worktrees"), idle close, what `processed_requests` and the `batches` table are keyed by, how SSE events say which branch changed so open pages refetch only for their own branch.
     - **(f) API and MCP surface.** How a request names its branch: an optional `branch` argument on every tool and route (SCP), a header, a per-token or per-session default, or a route prefix. What happens when it's omitted (main). How reads such as `get_entity`, `query`, `search` and `get_tree_quality` work on a branch and on a snapshot (read-only). The new tools and routes needed by 29.2–29.9, by name, with the capability each needs in `permissions.ts` (e.g. creating an `ai/` branch: `write`; merging into main: `approve`; deleting someone else's branch: owner). How the server-integration test's pinned MCP tool list and `local-mode-routes.txt` change.
     - **(g) Snapshots (29.2).** Annotated tags (tagger, message with reasoning), who creates them (UI, MCP), whether tags are immutable (yes; recommend refusing a move or delete except by the owner), how "the tree as of a snapshot" is read (worktree, object reads or a temporary index), and how an entity is compared with a snapshot.
     - **(h) Diff per entity (29.3).** A core function that diffs parsed entities (frontmatter fields and body) between any two refs or commits, built on `git diff --name-only` plus `git show <ref>:<path>`. It must handle ADR-P2's two layouts (flat and hash-bucket paths) by resolving ids, not paths. Output shape shared by the server and the web (reuse or generalise `ProposedDiff.tsx`). Renames, deletes, new entities, and binary attachment records (compare sha256, not bytes).
     - **(i) Merge (29.6).** How a branch comes back to main. Compare: a real `git merge` commit with two parents (and its effect on reverts, ADR-P2's "merge commits refused", and the staging trailers), versus an app-level apply on main (one commit per merge decision, or one per entity) carrying `merged_from: <ref>@<sha>` and the per-entity decisions. Say where each entity's `human_decision` / `human_reasoning` is recorded (commit lines in the 26.9 trailer style, a merge record file, or both) so `git log` stays the audit trail (project-context §10). Graph validation after the merge (no third parent, no cycles, relations both ways, references exist). How a merge is reverted (FR55). What happens to the branch afterwards (kept, tagged or deleted).
     - **(j) Sync, push and backup.** Whether `ai/`, `hypo/` and `work/` branches and `snap/` tags are pushed to GitHub (recommend: tags yes; branches decided per namespace), how `syncWithRemote` changes (today main only, `--no-tags`), what server mode's scheduler does, and that export bundles (26.8) hold every persistent ref. Whether a branch must be rebased or merged when main moves under it (no rebase: ADR-P5 decision 7) and how the three-way base is found (`git merge-base`).
     - **(k) Blob store.** Blob GC is main-only today. Decide whether GC must also keep blobs referenced from any persistent branch or tag (recommend: GC keeps every blob referenced by any ref in the ref table), and what that costs.
     - **(l) One review surface (29.7) and agents.** How a branch waiting for review appears next to staged proposals, the approve or reject per entity vs whole branch, and that agents may approve (D7), with the same reasoning dialog. Keep it to the decisions; the screens are 29.7.
     - **(m) Hypotheses and workspaces (29.8, 29.9).** Only what the ref model needs: how a branch is marked as a hypothesis (ref prefix, or a small metadata file), "promote" = merge with reasoning, "abandon" = discard keeping the tip; whether editors work in `work/<user>` by default in server mode and what the owner reviews.
     - **(n) Words.** The UI and docs word for a git branch vs a family branch (FR74), for snapshot, for merge. Follow `docs/ui/voice-and-iconography.md`.
   - **Required alternatives** (each with its reason for rejection): the three branch models in (a) that are not chosen; rebasing a branch onto main; git notes or custom ref namespaces for metadata (NFR28); a separate merge-audit table in SQLite (project-context §10); merging with plain line-based `git merge` without the field-level step; one index for all branches with a branch column (if not chosen).
   - **Required consequences:** what 31.2 users see change; disk and memory per open branch on the Mac and on Unraid; the effect on Epic 30 and share links (27.6 scoping, FR74 wording); what 10.4 reuses; what becomes harder (e.g. every core read path takes a ref or a worktree root).
2. **Spec `docs/design/git-refs-spec.md`**, the contract 29.2–29.9 are built from, in the style of `blob-storage-spec.md`, `identity-access-spec.md` and `server-deployment-spec.md`. Numbered sections, at least:
   - §1 Scope and terms; §2 Ref table (name, purpose, creator, rights, push, export, lifetime); §3 Branch model (open, close, worktree or object access, the lock, limits); §4 Routing rule (decision table); §5 Index, live events and caches per branch; §6 API and MCP (every new or changed route and tool with arguments, capability and errors as Problem Details); §7 Snapshots; §8 Entity diff (algorithm and output shape, both layouts); §9 Merge (base, per-field three-way, conflicts, graph checks, the commit and what it records, revert); §10 Sync, push, backup and blob GC; §11 Review surface, hypotheses and workspaces (contract only); §12 Migration from 31.2 (existing branches, `refs/discarded/*`, the switcher); §13 Test plan per story 29.2–29.9 (core tests on real ephemeral git repos, never mocks).
3. **Epic 29 in `epics.md`.** Replace the one-line summary (about l.2554) with a full section in the style of Epics 27 and 28: purpose, contract (ADR-P6 and the spec, with § numbers per story), gate and order, and stories 29.2–29.9 rewritten from the decisions (each with a short statement and acceptance criteria as in Epic 28). Re-scope where ADR-P6 changes the plan (e.g. if 31.2 is rebuilt, say which story does it). Note the overlap with 10.4. Fix the Epic 29 line in the deferred list if it moves.
4. **Architecture text updates.** The v1.5 intro (l.899): ADR-P6 added with Story 29.1 (contract `docs/design/git-refs-spec.md`). ADR-P2's line about Epic 29 reading old layouts (l.1050) and its merge-commit revert refusal (l.1060), made consistent with (i). ADR-P5 decision 7 (sync, l.1444–1454) if (j) changes it. Mentions of NFR28 (l.89, l.2282).
5. **UX spec updates** (`ux-design-specification.md`): branch and snapshot surfaces in the words chosen in (n); `BranchSwitcher`, `BranchBanner`, the review queue listing branches; the components from SCP-22 l.237 (`SnapshotList`, `EntityDiff`, `MergeConflictField`, `BranchReviewItem`) named per `docs/ui/component-naming.md`. Short; the screens are designed in their stories (mockups first, per Epic 32 practice). Consistent with `docs/ui/ui-rules.md` (no dead controls; URL state for the branch being viewed, decided in (f)).
6. **PRD updates** (`prd.md`): FR77 (snapshots), FR78 (branches and AI work on a branch), FR79 (merge per entity with recorded reasoning) added from SCP-22 §4.7 in the decided wording; NFR28 amended per (c); FR74's "branch" wording disambiguated per (n); a frontmatter changelog entry naming them. Other SCP items stay for bmad-edit-prd.
7. **Operating docs:** `docs/operating/backup-restore-procedure.md` l.33/l.47 corrected per (b)/(j); `docs/operating/running-natively.md` "Working on a branch" (l.117–131) gets a note that Epic 29 changes it, only if (a) changes the user-visible behaviour. No other docs.
8. **Decisions for the owner** at the end of ADR-P6 as a table (`| # | Decision | Recommendation |`, as in ADR-P5), at least one row per item (a), (b), (c), (d), (f), (i), (j), (k), (m), each with the AC cross-reference and a recommendation. The story stays **in review** until the owner answers; the answers are recorded in the ADR (as "Owner's answers (date)") and Status moves to Accepted.
9. **After acceptance:** `project-context.md` gains the routing rule as decided (SCP-22 §4.8 wording adapted) and one line on refs (only the namespaces in the ref table); its stale lines l.168 ("`git push` is user-initiated only") and l.261 (auto-push anti-pattern) are corrected to match server mode and 32.8; sprint-status set to done.
10. **No runtime code or data changes.** Nothing under `packages/` or `scripts/`. The real data repo is read only for counts (number of branches, tags, `refs/discarded/*` refs, checkout size without `.git`), never names, ids or contents. Don't restart the server on :3000.

## Tasks / Subtasks

- [x] **T1 Read the inputs** (AC1): SCP-22 §4.5/§4.7/§4.8; SCP-25 l.77; ADR-P1, P2, P4, P5 in full; `docs/design/*-spec.md` for the house style; Story 31.2 and `core/src/git/branches.ts`; this story's Context tables.
- [x] **T2 Confirm the code facts** (AC1): re-check every row of "Code facts" on the current dev HEAD (paths and line numbers drift), and the read path for a different root (does `openCanonicalStore`/`readEntity` take a root that a worktree could supply?). Note in the ADR's Context which core functions assume the main checkout (`stateDir`, `index-head`, `rebuildStaging`, blob GC).
- [x] **T3 Measure, counts only** (AC1e, AC10): in the real data repo, read-only: `git for-each-ref --format='%(refname)' | sed 's#/[^/]*$##' | sort | uniq -c` (namespaces and counts, no names); `du -sh --exclude=.git` equivalent for checkout size; time a `git worktree add --detach` + `rm` in a **scratch clone** (never the real repo) to cost a worktree; size of `index.db`.
- [x] **T4 Spike, scratch only** (AC1a, AC1i): in a temporary `git init` repo, try `git worktree add` on a branch while main is checked out, `git merge-base`, and a field-level three-way merge of two YAML frontmatter versions with gray-matter, to back the ADR with facts. Delete the scratch repo. No code is committed.
- [x] **T5 Write ADR-P6 (Status: Proposed)** (AC1), items (a)–(n), alternatives, consequences, Affects.
- [x] **T6 Write `docs/design/git-refs-spec.md`** (AC2), §1–§13.
- [x] **T7 Epic 29 section in `epics.md`** (AC3).
- [x] **T8 Architecture, UX, PRD and operating-doc edits** (AC4–AC7).
- [x] **T9 Self-check:** every AC item has an answer; grep the ADR and spec for (a)…(n); the Markdown renders (tables, Mermaid); no names, ids or secrets from the data repo; ref names pass `git check-ref-format`.
- [x] **T10 Commit on `dev`**, status → review, present the owner decisions numbered with recommendations.
- [x] **T11 After the answers** (AC8, AC9): record them, Status → Accepted, project-context edits, story → done, sprint-status → done. Then, as in 28.1, offer the dev → main PR (main is PR-only; merge commit, never squash or rebase).

## Dev Notes

### Guardrails

- **Design story only.** Markdown in `_bmad-output/` and `docs/`. No code under `packages/` or `scripts/`; spikes live in a scratch folder (`$CLAUDE_JOB_DIR/tmp` or the session scratchpad) and are deleted.
- **Privacy.** The data repo holds real family data: counts and sizes only. Ref names in the real repo can contain people's names (31.2 branch names are free text), so print namespace counts, never ref names.
- **Never touch the real data repo's refs or HEAD.** No `git worktree add`, `checkout`, `tag` or `update-ref` there. The owner's app may be running on it.
- **Work in `~/src/ancestry_manager-dev` on `dev`.** Never push; the owner merges PRs on GitHub.
- **Fit what exists.** 31.2 is shipped and tested by the owner; staging, `withTransaction`, the write lock, 26.9's decision trailers and GitHub sync are the base. Prefer extending them to replacing them, and say explicitly where the ADR overrides SCP-22.
- **Standard git only (NFR28)**, shelling out to `git` as `core/src/git/exec.ts` does; no git library.
- **Git is the audit trail** (project-context §10): no SQLite audit table for merges or decisions; SQLite may only index what git holds.
- **No rebase anywhere** (ADR-P5 decision 7): the index, `processed_requests` and the staging trailers reference SHAs.
- **AI as peer.** Agents and humans follow the same rules on branches; agents may approve (D7). Write the ADR in that framing, not "untrusted AI".
- **Local mode stays as simple as today.** A user who never opens a branch sees no new clicks.

### Questions the ADR must not dodge

1. If branches get worktrees, does the 31.2 HEAD switch survive at all, and what happens to someone mid-session on a 31.2 branch after the upgrade?
2. Can two branches be written at the same time (two agents on two `ai/` branches), or does one repo-wide lock serialize them? What is the measured cost?
3. When main moves while an `ai/` branch is open, how is the branch brought up to date without a rebase, and does the merge base stay correct for the per-entity three-way merge?
4. Does staging on a branch still make sense once branches exist (a branch already is a proposal)? What does an agent do by default?
5. How does the reviewer see "what this branch changes" fast on a branch with 2,000 entity changes (a bulk import)? (The diff must work from path lists, not by parsing every entity.)
6. A merge into main is one commit or many? How is a single entity's merge decision reverted later, and how does that square with ADR-P2's refusal to revert merge commits?
7. What does GitHub hold, and what is lost if the Mac or the Unraid disk dies with unpushed `ai/` branches?
8. Do blobs referenced only from an abandoned branch survive GC, and for how long?

### Previous story intelligence

- **31.2 (working branch):** single checkout, `realign` by path diff, guards on uncommitted changes and open batches, `refs/discarded/*`, local-only (409 in server mode), blob GC on main only. The story file has no dev notes; the code (`core/src/git/branches.ts`, 185 lines) and `docs/operating/running-natively.md` l.117–131 are the record.
- **28.1 / 27.1 (ADR stories):** the ADR holds the decisions and the owner's answers; the spec is the build contract with a test plan per story; the epic section is rewritten from the ADR; the story stays in review until the owner answers; project-context is edited only after acceptance. 28.1 was accepted on the owner's standing instruction to take all recommendations; ask this time unless the owner says the same.
- **26.9 (staging archive):** decisions live in commit lines (`staged_decision`, `reasoning_json`, `decided_by`), and decided proposals are read from `git log --diff-filter=D -- staging/` on HEAD. Branch merges change what "HEAD's history" contains; the ADR must say how decided proposals made on a branch show up after the merge.
- **32.8 (GitHub sync, local mode):** reuses `syncWithRemote` under the write lock; refuses off main.

### Git intelligence (recent commits on dev)

- `cf99d42` planning close-out (28.7, 28.8, 26.7 → 26.10, 3.3, 3.4, 32.11).
- `020be58` version 2.1.0; `f06414d` collections redesign; `767c304` albums redesign; `79b3822` one date display style. None touch git or staging; the last git-related work is 31.2 (PR #1 into dev, 83c5038) and 32.8.

### Latest technical facts to check in T4 (no web research needed for a design story; verify with the local git)

- `git worktree add <path> <branch>` refuses a branch already checked out in another worktree (unless `--force`); `git worktree prune` cleans stale entries; worktrees share refs and objects, so `update-ref` in one is seen by all.
- `git merge-tree --write-tree` (git ≥ 2.38) does a merge without a working tree and reports conflicts per path; useful for (i) option C. Check the local git version (`git --version`) and the one in the Docker image (`docker/Dockerfile`).
- Annotated tags: `git tag -a <name> -m <msg> <commit>`; `git for-each-ref refs/tags/snap/`.

### Project Structure Notes

- New: `docs/design/git-refs-spec.md`.
- Changed: `_bmad-output/planning-artifacts/architecture.md`, `epics.md`, `prd.md`, `ux-design-specification.md`; `docs/operating/backup-restore-procedure.md` (and maybe `running-natively.md`); after acceptance `_bmad-output/project-context.md`; this story; `sprint-status.yaml`.
- No variance from the project structure.

### References

- [Source: _bmad-output/planning-artifacts/sprint-change-proposal-2026-12-22.md#4.5, #4.7, #4.8, l.67–68, l.92, l.199, l.228, l.235–237]
- [Source: _bmad-output/planning-artifacts/sprint-change-proposal-2026-12-25.md l.77, l.257]
- [Source: _bmad-output/planning-artifacts/architecture.md ADR-P2 l.1022–1085, ADR-P4 l.1087–1317, ADR-P5 l.1321–1543 (decision 7 l.1444–1454)]
- [Source: _bmad-output/planning-artifacts/prd.md FR4, FR54, FR55, FR56, FR59, FR74, FR76, NFR11, NFR28 (l.858), changelog l.8]
- [Source: _bmad-output/planning-artifacts/epics.md Epic 29 summary l.2554, Story 31.2, Story 10.4 l.1466–1481]
- [Source: _bmad-output/implementation-artifacts/28-1-deployment-adr.md, 27-1-auth-adr.md (story shape)]
- [Source: packages/core/src/git/branches.ts, sync.ts, commit.ts, log.ts; core/src/staging/; core/src/transaction/; server/src/routes/branches.ts, data-sync.ts; server/src/auth/permissions.ts; web/src/features/review-queue/ProposedDiff.tsx]
- [Source: docs/design/blob-storage-spec.md, identity-access-spec.md, server-deployment-spec.md (house style)]
- [Source: docs/operating/backup-restore-procedure.md l.33, l.47; running-natively.md l.117–131]
- [Source: _bmad-output/project-context.md §1, §5, §10, l.166–168, l.261; docs/ui/ui-rules.md]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- T3 (data repo, counts only): 2 local branches, 1 tag, 0 `refs/discarded/*`, 2 remote-tracking refs; 14,214 tracked files (28.6 MB); `index.db` 52 MB; `.git` 2.8 GB.
- T4 (scratch clone and scratch repo, deleted): `git worktree add -b` 1.1 s, 72 MB; remove 0.7 s; parallel commits in two worktrees fine; a branch checked out in one worktree is refused in another; `git merge-tree --write-tree` conflicts on neighbouring frontmatter fields (`birth_date` vs `birth_place`). git 2.98 on the Mac; the image is `node:24-trixie-slim` (git 2.47, has `merge-tree --write-tree`).
- T2: `ServerContext` holds one `dataRepoRoot` and `index` (`server/src/context.ts:103–104`); about 600 `ctx.dataRepoRoot`/`ctx.index` uses in `server/src`; `withRepoWriteLock` keyed by resolved root (`repo-write-lock.ts:138`), so a lock per worktree needs no change.

### Completion Notes List

- 2026-12-31: Ultimate context engine analysis completed - comprehensive developer guide created.
- 2026-12-31 (dev): ADR-P6 written as **Proposed** with 14 decisions (a)–(n) and 13 owner decisions with recommendations; spec `docs/design/git-refs-spec.md` §1–§13; Epic 29 section rewritten (stories 29.2–29.9 re-scoped, new 29.10 push and GC, order 29.4 → 29.3 → 29.2 → 29.5 → 29.6 → 29.7 → 29.10 → 29.8 → 29.9); PRD FR77–FR79, NFR28 reading, FR74 "family line"; UX §11.10 and the switcher note; backup guide and running-natively notes.
- Main choices (recommendations, awaiting the owner): main stays the checkout and other branches open as pooled worktrees with their own index (seeded from main's); the 31.2 switcher becomes "which branch this browser views" and works in server mode; staging stays main's inbox and a branch is reviewed as a whole (existing branch proposals stay decidable); only `refs/heads/*` and `refs/tags/*` persist (discarded and merged tips as tags); merge = field-level three-way, applied on main as one single-parent commit with per-entity decision lines (never a git merge commit on main); sync pushes branches (lease) and tags; blob GC keeps blobs of any ref.
- Differs from SCP 2026-12-22 (listed in the ADR's Consequences): no worktree for main; unprefixed user branches kept; tips as tags; branches pushed; HTTP selects a branch by header; branch model before snapshots and diff.
- T11 (2026-12-31): the owner accepted all thirteen recommendations. Recorded in the ADR ("Owner's answers"), Status Accepted in the ADR, spec and PRD changelog; project-context gains the refs and routing rules and its push lines now match server mode and 32.8.

### File List

- `_bmad-output/planning-artifacts/architecture.md` (ADR-P6; v1.5 intro; ADR-P2 and ADR-P5 notes; NFR28 line)
- `docs/design/git-refs-spec.md` (new)
- `_bmad-output/planning-artifacts/epics.md` (Epic 29 section)
- `_bmad-output/planning-artifacts/prd.md` (FR74, FR77–FR79, NFR28, changelog)
- `_bmad-output/planning-artifacts/ux-design-specification.md` (§11.10, switcher, share scope wording)
- `docs/operating/backup-restore-procedure.md`, `docs/operating/running-natively.md` (notes)
- `_bmad-output/project-context.md` (push, refs, routing rule; outbound-call and anti-pattern lines)
- `_bmad-output/implementation-artifacts/29-1-git-refs-adr-and-routing-rule.md`, `sprint-status.yaml`

## Change Log

- 2026-12-31: Story created (bmad-create-story).
- 2026-12-31: ADR-P6 (Proposed), spec, Epic 29 section, PRD/UX/doc edits; status review, waiting for the owner's decisions.
- 2026-12-31: Owner accepted all recommendations; ADR-P6 Accepted; story done.
