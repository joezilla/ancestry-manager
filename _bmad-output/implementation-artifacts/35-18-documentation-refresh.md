# Story 35.18: Documentation refresh

Status: done

<!-- Epic 35 (Harden and simplify). Source: architecture-review-2027-01-01.md § "Architecture drift" (sub-review notes: winston/arch.md rows 1–20), deferred-work.md items handed to 35.18, the 35.11 comment-marker deferral. Size M. Worktree: ~/src/am-lane-b (lane B); lane A works on 35.16 (tests) in parallel. -->

## Story

As the owner (and the AI agents that read the planning docs before they write code),
I want the project docs, specs and code comments to describe what is built now — the write pipeline, the
branch context, the direct-write and branch-write policies, the stack — without story and review markers in
the source,
so that an agent following `project-context.md`, `architecture.md` or a spec does the right thing instead of
re-creating a v0.1 pattern, and a reader of the code gets the why without the archaeology.

## Scope

**In:**
- `_bmad-output/project-context.md`: stack table, stale paths/tooling, CI, route shape, branch-context rule,
  forms/Zod rule, ADR location, share links as planned, Epic 35 rules (direct-write policy per token,
  branch-write policy module, redaction).
- `_bmad-output/planning-artifacts/architecture.md`: source tree regenerated for what exists; a "Write
  pipeline (as built)" section; an ADR-P3 section; as-built notes on the branch context (ADR-P6), stack pins
  (A:262/422/726/762), backup encryption (planned, Epic 10), CI/CD (GitHub Actions), bundle (lazy routes, no
  source maps), the `gitRevert` mention (A:1052).
- Specs: `docs/design/git-refs-spec.md` (branch-context names, no line numbers), `identity-access-spec.md`
  (`auth/plugin.ts`), `server-deployment-spec.md` (status file, healthcheck, start period, ffmpeg/ffprobe,
  `ANCESTRY_APP_VERSION`), `blob-storage-spec.md` (`cached` driver, `gitRevert` removed).
- `docs/design/rootline-app/PLAN.md` marked historical; `docs/ui/component-naming.md` rows for deleted
  components.
- `docs/operating/ci-cd.md`: Playwright projects incl. `phone-360`, isolated e2e server, e2e time limit.
- `epics.md` / readiness-report traces naming the removed `gitRevert` (Story 1.3, Story 26.6 AC, FR55 trace):
  annotated, not rewritten (history stays readable).
- Fastify `FSTDEP023` deprecation warning (`disableRequestLogging` → `logController`), the one code change.
- Comment pass: story/review/AC markers removed from comments in non-test source of `packages/server`,
  `packages/web`, `scripts`, keeping the explanation; stale comments naming deleted components reworded;
  guard test extended to those trees.
- CLAUDE.md: **proposal only** (unified diff at `/Users/mreppot/.claude/jobs/4c65cd23/tmp/claude-md-proposal.diff`);
  CLAUDE.md itself is not edited in this story (owner approves).

**Out:** `_bmad/` (installer-owned); test files, `e2e/`, test configs and test infrastructure (lane A, 35.16)
— except the comment-marker guard test; runtime strings (messages, migration reasoning, stored text) even
when they name a story; `prd.md` (FR text is product scope, not drift); the review's code items already done
by 35.4/35.5/35.8/35.10/35.11 (AR prefix, `BRANCH_OPERATION`, attachment text rebuild, 200-char branch name).

## Acceptance Criteria

1. **project-context.md is true to the code.**
   - Stack table matches the manifests: Node 24 (`engines >=24`, `.nvmrc`), pnpm 9.15.9, TypeScript ^5.9,
     `@modelcontextprotocol/sdk` ^1.32, Fastify ^5.12, `better-sqlite3` ^13, `@node-rs/argon2` ^2, pino ^9,
     Ajv ^8, React 19, MUI ^9, Vite ^8, Vitest ^5, react-query ^5, zustand ^5, react-router ^7, zod ^4 (server,
     MCP argument schemas), `@annotorious/react` ^3; react-hook-form and json-schema-to-zod removed.
   - Paths/tooling: `vitest.config.ts` (`test.projects`), `eslint.config.js` (flat config), ADRs live in
     `architecture.md` (no `docs/adrs/`), MCP argument schemas are inline zod `argsSchema` in
     `server/src/operations/*.ts` (no `json-schema/mcp-tools/`), share links/`redactForShare` marked planned
     (27.5/27.6, no code yet).
   - "No CI in MVP" → GitHub Actions (`ci.yml`); "every endpoint is POST" → POST-first, with GET/DELETE routes
     listed in `auth/permissions.ts`.
   - Branch-context rule rewritten: `ctx.dataRepoRoot` / `ctx.index` are the acting branch (AsyncLocalStorage,
     `branch/acting-branch.ts`); main-only work uses `ctx.main` or `runInMain`; worktrees come from core's
     `BranchPool`.
   - Epic 35 rules present: the direct-write policy (`auth/direct-write-policy.ts`, token `approve` is the
     switch), the one branch-write policy (`auth/branch-write-policy.ts`), redacted logs (already present,
     reworded without a story marker where touched).
2. **architecture.md** has: a regenerated application source tree (top-level folders of each package as they
   exist, key files named); a "Write pipeline (as built)" section (registry → `parseArgs` → `validateAsync` →
   `existing` → `buildPayload` → `apply`; staged vs direct vs branch-apply; `registerWriteRoute({ allowDirect })`;
   MCP tool table; provenance; idempotency ledger); an `#### ADR-P3: Write serialization` section describing
   `transaction/repo-write-lock.ts` (per-worktree-root lock, 30 s default wait, lock order main then branch,
   `RepoBusyError`); as-built notes where pins, forms, backup encryption, CI/CD, bundle and branch-context text
   is stale. Existing text is annotated ("*As built …*" / "*Superseded …*"), not deleted, where it records a
   decision.
3. **Specs** fixed: GR branch-context names (`BranchPool`, `runInBranch`/`runInMain`, `actingBranchOf`, accessor
   model) and no source line numbers; IA `auth/plugin.ts`; SD status file location, healthcheck (Node script,
   `start-period=180s`), `ffmpeg` in the final stage, `ANCESTRY_APP_VERSION`; BS `driver: 'local' | 's3' |
   'cached'` and `gitRevert` noted as removed (FR55 now served by standard git / `undo_merge` as applicable).
4. **PLAN.md** carries a "Historical" banner (what was built, which rules govern now); **component-naming.md**
   rows for deleted components are marked removed.
5. **ci-cd.md** step 7 matches `ci.yml` and `playwright.config.ts` (projects, `phone-360` tagged subset,
   isolated e2e environment, the e2e step's time limit).
6. **Planning traces** naming `gitRevert` (epics.md Story 1.3, Story 26.6 AC; the readiness-report FR55 row)
   carry a short "removed in 35.11" note.
7. **FSTDEP023 gone:** `app.ts` passes `logController: new LogController({ disableRequestLogging: true })`
   instead of the deprecated top-level option; request logging behaviour unchanged (the logging plugin still
   writes its own lines); the warning no longer prints in server tests.
8. **Comment markers:** non-test source (`*.ts`, `*.tsx`, `*.mjs`, `*.js`; excluding `*.test.*`, `e2e/`,
   `test-utils/`, `test-stubs/`, `__fixtures__/`, `test-setup.ts`, `test-harness.ts`, `test-pdf-fixture.ts`,
   configs) under `packages/server/src`, `packages/web/src` and `scripts` has no `Story N.N`, `Review N.N`,
   `N.N review`, `Review fix`, `AC n` or bare `(N.N)` story markers in comments; the sentence explaining
   behaviour stays; spec sections, ADR names, FR/NFR ids and finding ids stay. Comments naming components
   deleted in 35.10 are reworded.
9. **Proof of no code change:** every file changed by the comment pass transpiles (TypeScript
   `removeComments`) to byte-identical JS before and after; the only non-comment code change in the story is
   AC 7.
10. **Guard:** `packages/core/src/comment-markers.test.ts` (or a sibling under `scripts/repo/`) covers the three
    trees with the same allow-list approach for runtime strings.
11. **CLAUDE.md proposal** written as a unified diff (MCP staging wording: main staged, branch applies at once
    (ADR-P6), to-dos/uploads/export direct; `delete_conclusion` is the only delete-shaped MCP tool and removes a
    fact; token direct-write rule; branch-write policy; Epic 35 pointers) — not applied.
12. Privacy: no real names, ids or data-repo content in any doc or comment; invented examples only.
13. Verification: `pnpm -s build` 0, `pnpm -s typecheck` 0, `pnpm lint` 0 errors, vitest green (incl.
    `scripts/repo/dependency-hygiene.test.ts`), Playwright full suite green on `E2E_PORT=3995`.

## Tasks / Subtasks

- [x] T1 project-context.md (AC 1, 12)
- [x] T2 architecture.md: source tree, write pipeline, ADR-P3, as-built notes (AC 2)
- [x] T3 specs GR/IA/SD/BS (AC 3)
- [x] T4 PLAN.md historical, component-naming.md (AC 4)
- [x] T5 ci-cd.md (AC 5)
- [x] T6 epics.md / readiness traces for `gitRevert` (AC 6)
- [x] T7 FSTDEP023 (AC 7) — after the comment proof, so the proof stays clean
- [x] T8 comment pass server/web/scripts + stale component names (AC 8)
- [x] T9 transpile proof (AC 9)
- [x] T10 guard test (AC 10)
- [x] T11 CLAUDE.md proposal diff (AC 11)
- [x] T12 verification (AC 13)

### Review Findings

Code review 2027-01-01 (Blind Hunter 19, Edge Case Hunter 9, Acceptance Auditor 11 → 32 after merging duplicates): 24 patch, 6 defer, 2 dismissed. No decision-needed left: each would-be decision was settled by the review priorities (noted inline).

- [x] [Review][Patch] Guard too strict: it scanned whole lines, so code and CSS values (`scale(1.05)`, `f(1.5)`) and strings (`'AC3'`) matched. It now reads only comments (TypeScript parser; CSS `/* */` blocks) [scripts/repo/comment-markers.test.ts]
- [x] [Review][Patch] Guard too loose: missed `Stories N.N`, `Story-N.N`, `Story 21-8`, parenthesised ids from epic 40 up, and markers split over two comment lines (adjacent comments are now read as one text); a self-test pins what matches and what doesn't [scripts/repo/comment-markers.test.ts]
- [x] [Review][Patch] Allow-list entries were substring matches (`body: '` exempted any PersonView line) and the stale-entry check only looked for the text anywhere. Decision: with comment-only scanning runtime strings can't match, so the allow-list and its stale check are removed (meets AC 10's intent: runtime strings are not flagged) [scripts/repo/comment-markers.test.ts]
- [x] [Review][Patch] Markers left in comments: `Stories 23.2–23.6`, `Stories 29.4 and 29.5`, `Stories 3.3 + 3.4`, `Story 21-8`, five `pre-/post-Story-N.N`, and two split over lines (`P1 review / patch`, `(27.3 / review)`) [quality/service.ts, routes/branches.ts, source-query-keys.ts, attachments/thumbnails.ts, EntityLink.tsx, ArtifactView.tsx, api/entities.ts, VideoPlayer.tsx, create-artifact.ts, operations/execute.ts, routes/update-staged-payload.ts]
- [x] [Review][Patch] The comment pass left broken sentences (comments starting with `'s`, `)`, `.` or `+`, empty `per )`, a dangling `(`, "builds on it" with no subject, "And …" fragments): about 35 comments reworded, comments only [auth/plugin.ts:147,246,271, branch/workspace.ts:7, auth/direct-write-policy.ts:8, attach-portrait-to-person.ts:41, create-artifact.ts:38, create-attachment.ts:80, create-person.ts:43, enrich-attachment-hits.ts:3, search.ts:46, branch-merge.ts:15, staged-writes-stream.ts:101, app.ts:114, extraction-queue.ts:74, attach-to-entity.ts:268, update-artifact-metadata.ts, problem-details.ts:278, smart-groups.ts:203, exif.ts:38, HistoryDialogs.tsx:92,241, OverviewTab.tsx:32, conclusion-helpers.ts:31, EditCoreProfilePage.tsx:354,420, SourceUploadModal.tsx:354,423, RegionAnnotator.tsx:76, SourceView.tsx:290, use-branch-navigation.ts:18, BulkApproveDialog.tsx:34]
- [x] [Review][Patch] Docs say zod defines the MCP argument schemas; no source imports zod (a peer dependency of the MCP SDK), `argsSchema` is a JSON Schema fragment. AC 1's fact list was wrong; the docs now follow the code [project-context.md stack row and MCP rule, architecture.md § Forms]
- [x] [Review][Patch] `@node-rs/argon2` said to hash tokens; tokens and session ids are SHA-256 (`core/src/auth/store.ts`) [project-context.md stack row]
- [x] [Review][Patch] project-context left out the `small-tablet` Playwright project and listed the audit after Vitest (ci.yml runs it right after install) [project-context.md]
- [x] [Review][Patch] File-organization rows named `packages/server/src/config/` and `packages/core/src/test-fixtures/` (neither exists); also a note that the v0.1 requirements-to-structure table names two paths never built [architecture.md]
- [x] [Review][Patch] Write pipeline step 6 had the wrong order: validation comes before the file writes, and the index upsert before the commit and `index-head` [architecture.md § Write pipeline]
- [x] [Review][Patch] IA spec said cookie then bearer; the bearer token is resolved first and a bad one is a 401 with no cookie fallback [docs/design/identity-access-spec.md]
- [x] [Review][Patch] SD §9 still described a selective copy; the Dockerfile copies the whole `/app` after the in-place production install [docs/design/server-deployment-spec.md]
- [x] [Review][Patch] Stale statements without an as-built note: `better-sqlite3@^11.x` pin, § Validation timing (React Hook Form + Zod), NFR16–22 row `argon2` KDF [architecture.md]
- [x] [Review][Patch] BS line in the 2026-12-24 review block still described `gitRevert` in the present tense [docs/design/blob-storage-spec.md]
- [x] [Review][Patch] The redaction rule kept "Story 35.6:" although the line was edited [project-context.md]
- [x] [Review][Patch] Route-shape rule left out `PATCH` routes (`/api/todos/:id`, saved views, smart groups, users) [project-context.md]
- [x] [Review][Patch] "Direct on any ref / direct everywhere" overstated: uploads, batches and the export are never staged, but a workspace-only user's direct writes on main are refused over HTTP; saved views and smart groups are HTTP-only; local mode may write main directly [architecture.md § Write pipeline, project-context.md, CLAUDE.md proposal]
- [x] [Review][Patch] Readiness report marked FR57 "encrypted backup" ✅ while nothing encrypts; noted as covered-not-built, and the backup guide now says exports are plain files to keep on private storage [implementation-readiness-report-2026-05-12.md, docs/operating/backup-restore-procedure.md]
- [x] [Review][Patch] project-context said the container serves `/s/*`; share links are not built [project-context.md]
- [x] [Review][Patch] ADR-P3 said nothing about the CLIs: index rebuild, blob migration, blob GC and state move hold the server lock file and refuse while the server runs; backup import writes a new folder only [architecture.md § ADR-P3]
- [x] [Review][Patch] ADR-P3 status read "accepted" with no owner decision, and its 0-conflict result had no source; now "as built" with the 25.2 after-run report named [architecture.md § ADR-P3]
- [x] [Review][Patch] "FR55 is served by standard git" without the caveat that a hand revert has none of `gitRevert`'s checks (stop the server; no pre-reshard reverts) [epics.md, readiness report, blob-storage-spec.md]
- [x] [Review][Patch] Stop grace given for compose only; the Unraid template's `--stop-timeout 120` and the source of the 87 s breakdown (SD §8) added [architecture.md § Dockerfile and compose]
- [x] [Review][Patch] BranchPool limits stated as fixed in one place: they are defaults (`max_open_branches`, `branch_idle_minutes`, env overrides); git-refs spec now says the server calls `BranchPool.acquire` through `acquireBranch` [project-context.md, architecture.md, docs/design/git-refs-spec.md]
- [x] [Review][Defer] `Epic N` and free-form story references ("per 27.3", "made before 29.5") not caught by the guard [server/web/scripts comments] — deferred, needs a rule on which carry meaning
- [x] [Review][Defer] Guard does not cover `docker/`, `packages/schema/src`, `.sql`/`.sh`/`.yml`; `docker/` still has `Story 28.x` markers [docker/*] — deferred, outside AC 8's trees
- [x] [Review][Defer] Test infrastructure skipped by the guard keeps markers [mcp-tools/test-harness.ts, packages/web/playwright.config.ts] — deferred, lane A / 35.16 owns them
- [x] [Review][Defer] User-visible tooltips, placeholders and MCP tool descriptions still name stories [FactsTab.tsx, HeirloomsTab.tsx, PersonView.tsx, operations/*] — deferred, runtime strings are out of scope (needs the tools-list snapshot update)
- [x] [Review][Defer] `zod` stays in `packages/server/package.json` with no direct import [packages/server/package.json] — deferred, dependency-hygiene decision
- [x] [Review][Defer] Floating Docker base tag with no pinned digest [docker/Dockerfile] — deferred, image policy; the Dependabot half of the finding is already handled (Node majors ignored, guarded by dependency-hygiene.test.ts)

Dismissed (2): the `LogController` change is unverified (checked in fastify 5.12.10: `createLogController` uses the given instance, `LogController` reads only `disableRequestLogging` and `requestIdLogLabel`, so behaviour is identical to the old option; `log-redaction.test.ts` already fails if the default request lines return, since they carry `"url"`); the comment pass can't be verified (re-ran the comment-stripped transpile proof after the review edits: 488 changed script files, 487 identical, only `app.ts` differs by the import and the `logController` line; the 3 CSS files are identical with comments stripped; no `eslint-`, `@ts-`, `@vite-ignore`, `@deprecated`/`@internal` or other tooling directive was changed; the net added lines come from rewording).

## Dev Notes

### Drift inventory (verified on lane/b @ 22a020f)

Abbreviations: A = architecture.md, PC = project-context.md, GR/IA/SD/BS = the four specs in `docs/design/`.

- Already fixed by earlier Epic 35 stories (do not redo): SPEC.md `AR-` row (35.5), `BRANCH_OPERATION` and
  `gitRevert`/`gitResetHard`/`changesAhead` deleted (35.11), `attachment_text` rebuild + cache (35.8, BS §
  already updated), A ADR-P4 / §6 token rule (35.2), A:1632 route table (35.2).
- Still stale: PC:42–61 stack, PC:109 route shape, PC:117 share.ts, PC:123 mcp-tools schemas, PC:139 forms,
  PC:145 vitest.workspace, PC:155 .eslintrc.cjs, PC:165 CI, PC:169 branch context, PC:171 docs/adrs; A:262
  pins, A:722–728 forms, A:740 bundle, A:754–766 backup encryption (reads as built; no cipher code, Epic 10
  pending), A:800 CI/CD, A:1052 `gitRevert`, A:2140–2480 source tree, no write-pipeline section, no ADR-P3
  heading (cited at A:901/1458/1568/1791); GR:13/33/49/64–67; IA:123 hook.ts; SD:61/239/255/259; BS:16,
  BS:209/223/236 `gitRevert`.
- Deleted names still in comments (35.10 list): `FactsPanel`, `SourceMetadataEditor`, `RegionList`,
  `AttachmentEditor`, `GlobalSearchBar`, `EvidenceClaim`, `ReasoningEditor`, `use-update-conclusion`,
  `use-create-evidence`, `use-update-source-metadata`, `resolve-place-name-at`, `PersonDisambiguationLink`.
  Note: `PersonView`, `PendingReviewChip`, `ConflictPair`, `use-person-detail`, `use-evidence-refs`,
  `format-precise-date`, `ArtifactMetadataEditor` **still exist** (the deferral named the files whose comments
  mention deleted components, not deleted files) — leave references to them.

### Facts to use (checked against source)

- Branch context: `core/src/git/branch-context.ts` `BranchPool` (`DEFAULT_MAX_OPEN_BRANCHES = 8`,
  `DEFAULT_BRANCH_IDLE_MS` 30 min), `branchKey`; `server/src/branch/acting-branch.ts` `runInBranch`,
  `runInMain`, `actingBranch`, `actingBranchOf`, `installBranchAccessors`, `requestedBranch`
  (`X-Rootline-Branch` / `?branch=`), `acquireBranch`, `withBranch`; `ServerContext.main` (`MainHandles`),
  `ctx.branches`.
- Write pipeline: `server/src/operations/registry.ts` (`OperationRegistry`), `execute.ts` (`stageOperation`),
  `apply-on-branch.ts` (`applyOnBranch`), `direct-ledger.ts`; `routes/write-route-helper.ts`
  (`registerWriteRoute`, `allowDirect`, `direct` shape); `mcp-tools/tool-table.ts` (`buildToolTable`,
  `MAIN_ONLY_TOOLS`), `tool-entry.ts`; `problem-mapper.ts` (`thrownProblem`).
- Policies: `auth/direct-write-policy.ts` (`mayWriteMainDirectly`, `tokenWriteProvenance`), 
  `auth/branch-write-policy.ts` (`decideBranchWrite`, `PolicyAction`, `MainEffect`), `auth/permissions.ts`.
- Redaction: `server/src/log-redaction.ts` (`serverLoggerOptions`, `redactingChildLoggerFactory`), core
  `src/redact/`.
- Write lock: `core/src/transaction/repo-write-lock.ts` (`withRepoWriteLock`, `DEFAULT_WRITE_LOCK_TIMEOUT_MS
  = 30_000`, `RepoBusyError`, `holdsRepoWriteLock`, `whenRepoIdle`, `runOutsideWriteLock`).
- Index head: `core/src/git/index-head.ts` (35.17: advances on the app's own commits).
- Web: lazy routes (`web/src/lazy-screen.ts`, `router.tsx`), shared blocks in `web/src/ui/` (35.13), no
  production source maps (35.14; check `vite.config.ts`).
- Docker: `docker/Dockerfile` final stage installs `ffmpeg` (ffprobe), `HEALTHCHECK … --start-period=180s`
  running `docker/healthcheck.mjs`; compose `stop_grace_period: 120s`.
- Fastify 5.12.10 exports `LogController` (`fastify.d.ts`), `logController` option; `FSTDEP023` fires when
  `options.disableRequestLogging !== undefined`.

### Comment pass method (from 35.11)

Script over comment ranges only (TypeScript scanner via full parse + `getLeadingCommentRanges` on every token),
strip leading markers (`Story 28.3 — `, `Review 35.6 — `, `Story 28.3 review: `, `(Story 12.3)`, `(35.6)`, `AC5`),
re-capitalise, then hand-edit what is left mid-sentence. Proof: transpile HEAD version and new version of every
changed file with `removeComments: true` and compare bytes. Runtime strings that name a story are allow-listed
in the guard, not changed.

### Lane and file rules

Only `~/src/am-lane-b`; no test files except the guard; no `_bmad/`; no CLAUDE.md (proposal only); the single
sprint-status line in `~/src/ancestry_manager-dev`. No new dependencies. No commits.

### References

- `_bmad-output/implementation-artifacts/architecture-review-2027-01-01.md` § Architecture drift, Tests #7
- `/Users/mreppot/.claude/jobs/4c65cd23/tmp/winston/arch.md` rows 1–20
- `_bmad-output/implementation-artifacts/deferred-work.md` (35.10 component names, 35.11 markers, `gitRevert`
  traces, ci-cd.md, FSTDEP023)
- `_bmad-output/implementation-artifacts/35-11-core-git-utilities.md` (comment pass and proof)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), lane B worktree `am-lane-b` (branch `lane/b` = dev @ 22a020f).

### Debug Log References

- Comment pass: TypeScript compiler API (full parse, leading/trailing comment ranges of every node, JsxText skipped); only comment text edited. Scripts kept outside the repo (job tmp folder).
- Proof: `ts.transpileModule(..., { removeComments: true })` of HEAD vs working copy for every changed `.ts/.tsx/.mjs/.js/.cjs` file: 488 files, 487 identical, 1 different (`packages/server/src/app.ts`, the AC 7 change only; it was 488/488 before AC 7). The 3 changed CSS files are identical with `/* */` comments stripped.
- FSTDEP023: `app-local-origin-guard.test.ts` printed it 11 times with the old `app.ts`, 0 after; the full Vitest and Playwright logs contain it 0 times.

### Completion Notes List

- Marker removal (comment hits, MARKER regex): server 1,060 in 152 files, web 1,427 in 308 files, scripts 62 in 27 files, plus ~213 "review patch" / split-line remnants in a second pass (77 files). After: 0 comment hits in all three trees; runtime strings that name stories remain (server 11, web 19, scripts 3 lines) and are allow-listed.
- Stale mentions of components deleted in 35.10 (`FactsPanel`, `EvidenceClaim`, `SourceMetadataEditor`, `useUpdateSourceMetadata`, …) reworded; a scan of every web component deleted in the last 30 deleting commits finds no remaining mention.
- Guard: new sibling `scripts/repo/comment-markers.test.ts` (server/web/scripts; ts/tsx/mjs/js/cjs/css; tests, e2e, fixtures and configs skipped; 17-entry runtime-string allow-list, and a second test that each allowed string still exists). The core guard is unchanged.
- FSTDEP023: `app.ts` uses `logController: new LogController({ disableRequestLogging: true })`; the logging plugin still writes the request lines (log-redaction and plugin tests green).
- Docs: project-context.md (stack, paths, branch context as built, Epic 35 rules, write pipeline); architecture.md (as-built source tree, "Write pipeline (as built)", ADR-P3, as-built/superseded notes on pins, forms, bundle, backup encryption (planned, Epic 10), Docker, CI/CD, NFR matrix, ADR-P6 consequences, file-organization table, `gitRevert`); git-refs/identity-access/server-deployment/blob-storage specs; PLAN.md historical banner; component-naming.md (moved/removed rows); ci-cd.md (step 7, PR-based release flow); epics.md and readiness report (`gitRevert` notes); deferred-work.md (closed items marked, new deferrals).
- CLAUDE.md not edited: proposal at `/Users/mreppot/.claude/jobs/4c65cd23/tmp/claude-md-proposal.diff` (applies cleanly with `git apply --check`).
- Deviations / conservative choices: the guard is a sibling in `scripts/repo/` instead of extending the core test (core stays as 35.11 left it); CSS comments were included in the pass; runtime strings (MCP descriptions, tooltips, perf text) kept and deferred because changing them changes behaviour and the pinned tools-list snapshot; free-form references ("the 11.4 token") and review-local finding ids left; ci-cd.md release step updated to the PR flow (main is protected) beyond step 7.
- Verification: `pnpm -s build` 0; `pnpm -s typecheck` 0; `pnpm lint` 0 errors (4 warnings, all `no-console` in scripts, unchanged); Vitest 500 files passed, 3 skipped (503); 4,753 tests passed, 43 skipped; Playwright (E2E_PORT=3995) 338 passed, 3 skipped, 0 flaky.
- Code review (2027-01-01): 24 patches applied, 6 deferred, 2 dismissed (see Review Findings). The guard `scripts/repo/comment-markers.test.ts` now reads only comments (TypeScript parser, CSS blocks), joins adjacent comments, catches `Stories`/`Story-N.N`/hyphen and epic-40+ forms, and has no allow-list; a self-test pins what it matches. About 50 comments reworded (broken fragments, leftover markers); the comment-stripped transpile proof re-run after the review: 487 of 488 changed script files identical, `app.ts` differs only by the `LogController` import and option. Docs corrected against the code (zod, argon2, write-pipeline order, principal order, Dockerfile copy, Playwright projects, CI order, PATCH routes, direct-write scope, ADR-P3 status/CLIs/source, FR55 hand revert, FR57, stop timeout on Unraid, BranchPool settings); the backup guide warns that exports are plain files. CLAUDE.md proposal revised (lock per checkout, "never staged" instead of "direct everywhere", guard parenthetical dropped); `git apply --check` passes.
- Review verification: `pnpm -s build` 0; `pnpm -s typecheck` 0; `pnpm lint` 0 errors (4 `no-console` warnings, unchanged); Vitest 500 files passed, 3 skipped (503); 4,753 tests passed, 43 skipped; FSTDEP023 0 times in the Vitest log; Playwright (E2E_PORT=3995) 338 passed, 3 skipped, 0 flaky.

### File List

- `_bmad-output/implementation-artifacts/35-18-documentation-refresh.md` (new)
- `_bmad-output/implementation-artifacts/deferred-work.md`
- `_bmad-output/project-context.md`
- `_bmad-output/planning-artifacts/architecture.md`
- `_bmad-output/planning-artifacts/epics.md`
- `_bmad-output/planning-artifacts/implementation-readiness-report-2026-05-12.md`
- `docs/design/blob-storage-spec.md`, `docs/design/git-refs-spec.md`, `docs/design/identity-access-spec.md`, `docs/design/server-deployment-spec.md`, `docs/design/rootline-app/PLAN.md`
- `docs/operating/ci-cd.md`, `docs/ui/component-naming.md`
- `docs/operating/backup-restore-procedure.md` (code review: plain-files warning)
- `scripts/repo/comment-markers.test.ts` (new)
- `packages/server/src/app.ts` (AC 7, plus comments)
- Code review, comments only: `packages/server/src/` attachments/extraction-queue.ts, attachments/thumbnails.ts, auth/direct-write-policy.ts, auth/plugin.ts, branch/workspace.ts, operations/{attach-portrait-to-person,attach-to-entity,create-artifact,create-attachment,create-person,execute,update-artifact-metadata}.ts, problem-details.ts, quality/service.ts, routes/{branch-merge,branches,enrich-attachment-hits,exif,search,smart-groups,staged-writes-stream,update-staged-payload}.ts; `packages/web/src/` api/entities.ts, branch/use-branch-navigation.ts, features/artifact/ArtifactView.tsx, features/attachments/VideoPlayer.tsx, features/history/HistoryDialogs.tsx, features/person/{conclusion-helpers.ts,OverviewTab.tsx,edit/EditCoreProfilePage.tsx,modals/SourceUploadModal.tsx}, features/review-queue/BulkApproveDialog.tsx, features/source/{RegionAnnotator.tsx,source-query-keys.ts,SourceView.tsx}, ui/EntityLink.tsx
- Comments only: 151 other files in `packages/server/src`, 312 in `packages/web/src` (incl. `ui/id-copy.css`, `shell/shell-app.css`, `features/tree/tree-phone.css`), 27 in `scripts` (`git diff --name-only` lists them)
- Outside the worktree: sprint-status.yaml (35.18 line only); the CLAUDE.md proposal diff in the job tmp folder

## Change Log

- 2027-01-01: story created (ready-for-dev).
- 2027-01-01: implemented (comment pass + proof + guard, FSTDEP023, docs refresh, CLAUDE.md proposal); status review.
- 2027-01-01: Code review: 24 patches applied, 6 deferred, 2 dismissed. Status → done.
