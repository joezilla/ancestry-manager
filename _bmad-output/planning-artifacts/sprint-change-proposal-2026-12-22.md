---
title: Sprint Change Proposal — v1.5 Platform
date: 2026-12-22
author: Mreppot (facilitated by John, PM, via bmad-correct-course)
status: approved 2026-12-22
mode: incremental (9 proposals, each approved)
scope_classification: Major — PM/Architect replan
---

# Sprint Change Proposal — v1.5 Platform

## 1. Issue Summary

**Trigger.** No single story triggered this. The causes are a strategic decision (host the archive, serve several people, run it in several places) and two technical limits found in daily use:

1. **Binaries in git have outgrown the repo.** The data repo `jto-ancestry-tree-data` is 5.7 GB on disk, plus 2.4 GB of `.git` (about 110k objects, 9,685 commits). `attachments/` is 3.1 GB, and `attachments/img/` alone holds 1,839 files in one folder. Folders with this many files are hard to browse on GitHub: `staging/` has 24,272 files, `todos/` 4,716, and `sources/`, `people/` and `attachment-records/` about 2,000 each.
2. **The app becomes unresponsive under MCP load.** The user reports that pages hang for seconds, MCP calls time out, and tree and search are the worst affected while an agent writes in bulk. Likely causes, to be confirmed by measurement:
   - `better-sqlite3` is synchronous on the single Node event loop.
   - The commit path runs a full-tree `git status` across about 40k tracked files, with `core.fsmonitor` and `core.untrackedCache` both off.
   - Live events trigger one UI refetch per commit.

**Category.** Strategic change plus technical limitations. Most of the functional scope (privacy classes, share links, multi-user, hypothesis branches, tag snapshots) is **already in the PRD's post-MVP year-1 horizon** (PRD l.158–182, l.614–629). FR68 and NFR22 already require visibility classes in the data model. This proposal **pulls those items forward** into a new v1.5 milestone and adds blob storage, hosting and performance work.

**Evidence of how staging is used.** Of the 24,272 staged writes, 24,042 are approved (99%), 226 rejected and 4 open. Most come from bulk AI imports, and agents may approve their own batches (decided 2026-12-19). For bulk work, staging has become a formality that leaves permanent files behind.

## 2. Impact Analysis

### Epic impact

| Epic | Status | Impact |
|---|---|---|
| 7 Staging & review | done | Note only: decided proposals are no longer kept in `staging/` (→ 26.9) |
| 10 Backup & restore | backlog | 10-2 and 10-3 are rebased on the 26.8 export; 10-1 gains hosted automatic push |
| 11 OSS & Docker | in progress | 11-3 amended (configurable bind, non-root, healthz); 11-4's shared token becomes per-user (27.4); 11-5 image is used by Epic 28 |
| 15 Attachments GEDCOM/maintenance | backlog | 15-1/2/3 go through the BlobStore; 15-4 folds into 26.4; 15-5 retired (storage by content hash) |
| 21 Live updates | in review | Event coalescing moves to 25.5; 21-8 thumbnails become derived blobs (26.5) |
| 24 Photo albums | in review | Covered by the 26.4 and 26.7 acceptance criteria; no new stories |
| **25–29** | new | See §4 |

### Artifact conflicts

- **PRD:** FR56, FR65, FR66, NFR16, NFR19, NFR21 and NFR28 conflict, and scope needs a v1.5 section. → §4.7
- **Architecture:** "no LFS, binaries in git", per-kind attachment folders, "no auth in MVP", localhost Docker binding, SQLite only on the main thread. → §4.8
- **project-context.md:** rules on git-only binaries, user-initiated push, localhost/no CORS, and single-user. → §4.8
- **UX:** principle 5 ("no login chrome"), routes, review queue, accessibility for share links. → §4.9
- **Secondary:** Docker/compose, deployment runbooks, CI (MinIO for S3 conformance tests), the load-test script, and the re-clone runbook after the history rewrite.

## 3. Recommended Approach

**Hybrid of direct adjustment and an MVP review that adds a milestone.**

- **Direct adjustment:** amend Epics 7, 10, 11, 15, 21 and 24. Low effort, low risk.
- **New v1.5 "Platform" milestone:** Epics 25–29. v1.0 stays as defined, except that 26.8 (export/import) is pulled into v1.0 so the promise of a restore-tested backup by v1.0 holds.
- **Rollback:** not viable or needed. Nothing shipped needs reverting.
- **Fast-track:** Epic 25 (performance) starts immediately and does not wait for the architecture decisions.

### Decisions locked during facilitation

| Topic | Decision |
|---|---|
| Users | Family viewers, co-researchers, per-user AI tokens, public share links |
| Vercel | Static front-end on Vercel; API + git store in a container elsewhere; same-origin rewrite |
| Binaries | Cloudflare R2 holds the master copy; full export guaranteed; local driver + read-through cache for offline and self-hosting; NFR21 reworded |
| History | Rewrite data-repo history to strip binaries (`git filter-repo`), in one migration window together with the reshard |
| Layout | Even hash buckets, depth set per entity type; `staging/` holds only open proposals |
| Budget | Under $10/month hosted |
| Branches | All four uses (snapshots, AI on a branch, hypotheses, workspaces), delivered rung by rung |
| Staging vs branches | Split by shape: small, independent proposals → staging (main only); bulk or coherent work → a branch; one review surface; branch reviews record per-entity decision + reasoning |
| Living cut-off | Presumed living = no death fact and born within 100 years, or explicitly marked |
| Hosted push | Automatic, on a schedule, in hosted mode only |
| Desktop/mobile app | Kept possible (same API); no epic yet |

### Sequencing

| Phase | Work | Notes |
|---|---|---|
| **A0 (now)** | Epic 25 Performance | 25.1 measurement gates 25.3–25.4 |
| **v1.0 carry** | 26.8 export/import → Epic 10 → 11-3 Docker | export works on today's `attachments/` folder or the local driver |
| **A** | Epic 26 (26.1–26.7, 26.9) | one migration window: blobs out, reshard, archive staging, history rewrite |
| **B** | Epic 27 (27.1–27.5, 27.7), Epic 11 completion | auth before any network exposure |
| **C** | Epic 28, Epic 29 rung 1 (29.1–29.3), 27.6 share links, 27.8 (optional) | |
| **D** | Epic 29 rungs 2–3 (29.4–29.9) | 29.6 merge is the hardest story |

### Effort and risk

| Epic | Effort | Main risk → mitigation |
|---|---|---|
| 25 Perf | M | Wrong diagnosis → 25.1 measures before 25.3/25.4 are built |
| 26 Storage | L | Data loss in the history rewrite → dry run, verified full backup first, hash check of every blob before anything is deleted, re-clone runbook |
| 27 Identity | L | Living relatives leak through a read path that skips the filter → filter enforced in core's query layer; NFR32 test runs every read operation as a viewer and as a share link |
| 28 Hosting | M | Cost creep → monthly cost check against NFR31 |
| 29 Git | XL | A merge leaves the relation graph invalid → field-level three-way merge + graph validation after every merge |
| All | — | Multi-user erodes the personal-first focus → v1.5 gate: local-mode owner workflow no slower, no extra clicks |

## 4. Detailed Change Proposals (all approved)

### 4.1 NEW Epic 25 — Performance & Concurrency Under MCP Load (A0, fast-tracked)

Goal: the UI and MCP stay responsive while an AI peer writes in bulk.
Targets: during a 200-write MCP batch, person page p95 < 300 ms, tree/search p95 < 1 s, zero MCP client timeouts, event-loop delay p99 < 50 ms.

- **25.1 Measure first.** Per-request timing, an event-loop delay monitor (perf_hooks), and per-step git and SQLite query timings in Pino logs. A repeatable load script runs a concurrent MCP batch alongside UI tree/search reads and records baseline numbers. *This story gates 25.3–25.4.*
- **25.2 Git hot path.** Enable `core.fsmonitor` and `core.untrackedCache` on the data repo at startup. Replace the full-tree `git status` on the commit path with a status limited to the changed paths.
- **25.3 Reads off the main thread.** A worker-thread pool with its own better-sqlite3 read connections (WAL) serves tree, search and stats. Scope to be confirmed by 25.1.
- **25.4 One write queue.** `withTransaction` runs serialized in a writer worker, and reads never wait on writes. Scope to be confirmed by 25.1.
- **25.5 Coalesce live events.** Commit notifications are batched in a window of about 250 ms. Amends Epic 21.

### 4.2 NEW Epic 26 — Blob Storage & Data-Repo Layout (v1.5 phase A; 26.8 in v1.0)

Goal: binaries live in a blob store (R2 holds the master copy), the data repo holds only text and stays small and browsable, and one command produces a complete backup.

- **26.1 Storage ADR + spec.** BlobStore interface; key scheme `blobs/<aa>/<bb>/<sha256>`; Attachment record gains `blob_sha256` / `size` / `storage_key`; NFR21 reworded; cache and offline semantics; bucket depth per type.
- **26.2 BlobStore core.** Interface, local-disk driver and S3-API driver (R2 by default; S3 and MinIO work too). One shared conformance test suite runs against both drivers; S3 tests use a local MinIO and nothing is mocked.
- **26.3 Local read-through cache.** An LRU cache with a size cap. Browsing works offline from the cache, and uploads queue offline and sync when the network returns.
- **26.4 Write path.** Validate (magic bytes, `KIND_RULES`), write the blob, then commit the record through `withTransaction`. Dedupe by hash. An orphan GC job removes blobs nothing references; it absorbs 15-4 and reports when two records point at the same blob (from 15-5).
- **26.5 Serving.** The API hands out short-lived signed R2 URLs, so the browser downloads directly and the API host carries no egress. The local driver streams the file. Thumbnails are stored as derived blobs (picks up 21-8).
- **26.6 Hash-bucket folders.** A path resolver in core places `todos|people|sources|places|attachment-records/<1 char>/` (the ULID's last character). Index rebuild and lookups go through the resolver. `staging/` is excluded (see 26.9).
- **26.7 One-time migration + history rewrite.** Upload every binary and verify its hash, rewrite the records, reshard the folders, sweep decided staged writes, then `git filter-repo` binaries out of all history. Dry run first, a verified full backup taken before starting, and a re-clone runbook. Target: `.git` from about 2.4 GB to under 150 MB. Covers photo binaries and album records (Epic 24).
- **26.8 Full export & import [v1.0].** `export` writes a git bundle, every blob and a sha256 manifest; `import` restores into a fresh install. Includes a round-trip test.
- **26.9 Archive decided proposals.** Approved or rejected staged writes leave `staging/` in the same commit as the decision, so `staging/` holds only open proposals. Index rebuild recovers decided proposals from git history, tested by deleting the index and rebuilding it.

### 4.3 NEW Epic 27 — Identity & Access (v1.5 phase B; 27.6/27.8 phase C)

Goal: owners, co-researchers, family viewers, AI agents and share-link recipients each see and do exactly what their role allows.

| | read | living people | write | approve | manage users | share links |
|---|---|---|---|---|---|---|
| owner | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| editor | ✓ | ✓ | ✓ | ✓ | – | – |
| viewer | ✓ | – | – | – | – | – |
| share link | scoped | – | – | – | – | – |

- **27.1 Auth ADR.** Identity model, role matrix, session model, same-origin proxy via Vercel rewrite, local no-auth mode. Users live in an auth SQLite file in the state dir, never committed.
- **27.2 Users & login.** argon2id passwords, owner setup on first run, httpOnly SameSite session cookies, CSRF token, login rate limit, password reset by the owner.
- **27.3 Role enforcement.** One permission table covers every HTTP operation and MCP tool. The git commit author is the acting user, and AI provenance fields stay as they are.
- **27.4 Per-user MCP tokens.** Tokens are scoped read / write / approve, capped by the user's role, and revocable. They replace the single shared token (amends 11-4).
- **27.5 Living-person filter.** Living status is computed from the 100-year rule or an explicit mark, combined with FR68 visibility classes. It is enforced in core's query layer for every read path: person, tree, search, stats, GEDCOM export and MCP. Hidden people appear as "Living" placeholders so the tree keeps its shape.
- **27.6 Share links.** Scope is a person, a branch (N generations) or a saved view. Links expire, can be revoked, and are anonymous and read-only, with the living filter always on and `noindex` set.
- **27.7 UI.** Login screen, user menu, users and tokens admin page, share-link manager.
- **27.8 (optional) MCP OAuth 2.1.** Remote MCP clients sign in as a user instead of pasting a token.

### 4.4 AMEND Epic 11 + NEW Epic 28 — Hosted Split Deployment (v1.5 phase C)

**11-3 amended.** Compose mounts the data repo and a blob cache volume. The port binding comes from config (127.0.0.1 by default, 0.0.0.0 behind a proxy). The image includes git and ffprobe is optional. It runs as non-root, adds a `/healthz` endpoint, and is the same image Epic 28 deploys.

**Epic 28.** Goal: the front-end runs on Vercel and the API plus git store run in one small container, for under $10/month, while local installs keep working unchanged.

- **28.1 Deployment ADR.** Topology diagram; host comparison covering Hetzner CX22 + Caddy, Fly.io and Railway on cost, RAM, volumes, TLS and effort to run; secrets handling; a recommendation.
- **28.2 Front-end on Vercel.** Static SPA build. `vercel.json` rewrites `/api/*` and `/mcp` to the API origin, keeping one origin. Preview deploys per commit.
- **28.3 API in production mode.** Trusts the proxy's headers, TLS at the edge, settings from environment variables, structured logs to stdout, and a graceful shutdown that waits for queued writes to finish.
- **28.4 Data repo in the container.** Cloned with a deploy key on first start, index rebuilt on start, and an **automatic push on a schedule in hosted mode**.
- **28.5 Operations.** Nightly `export` to a second bucket or provider, uptime check, upgrade and rollback runbook, monthly cost check.

Out of scope but kept possible: a desktop app (Tauri/Electron wrapping local mode) and a mobile app.

### 4.5 NEW Epic 29 — Git Snapshots, Branches & Merge (v1.5 phases C–D)

Depends on Epic 26 (small repo) and Epic 27 (permissions). Working principle: **staging is the suggestion inbox, branches are the workspace, and one review surface covers both with the same approve / reject + reasoning semantics.**

*Rung 1 — snapshots (phase C)*
- **29.1 Git ADR.** Ref naming (`snap/`, `ai/`, `hypo/`, `work/<user>/`), one worktree plus one index per branch, limits on open worktrees, standard git only (NFR28). **Routing rule:** small, independent proposals go to staging (main only); bulk or coherent work goes on a branch.
- **29.2 Snapshots.** Annotated tags via MCP and UI; a read-only "tree as of snapshot"; compare an entity with a snapshot.
- **29.3 Diff per entity.** Field-level diff between any two refs.

*Rung 2 — branches + AI review (phase D)*
- **29.4 Branches.** Create, list and abandon. Every MCP tool and API call takes an optional `branch`. A branch picker plus an always-visible banner. Staging tools refuse any branch other than main.
- **29.5 AI works on a branch.** The agent writes directly to `ai/...`; review uses the 29.3 diff, approved per entity or as a whole (agents may approve).
- **29.6 Merge per entity.** Three-way merge on parsed fields, conflicts resolved per field, graph validation after the merge (no third parent, no cycles). Each entity's decision and reasoning is recorded in staging's `human_decision` / `human_reasoning` shape and stored with the merge.
- **29.7 One review surface.** The review queue lists open proposals and branches waiting for review, with the same j/k · a/r flow and the same reasoning dialog.

*Rung 3 — collaboration (phase D)*
- **29.8 Hypothesis trees.** Mark a branch as a hypothesis, compare a person side by side, promote or abandon it with the reasoning recorded.
- **29.9 Per-person workspaces.** Editors work in `work/<user>` by default, and the owner reviews their merge requests.

### 4.6 Amendments to existing epics

- **Epic 7 (done):** note only. "Decided staged files are retained in `staging/`" (7-2/7-5) is replaced by 26.9.
- **Epic 10 (backlog):** 10-1 keeps manual push for local mode, with hosted scheduled push via 28.4. 10-2 encrypts the 26.8 export bundle (AES-256-GCM + Argon2id). 10-3 decrypts, then runs 26.8 `import`, and the integrity check covers every blob's sha256. 10-4 is unchanged. 10-2 and 10-3 now come after 26.8 (which is now v1.0).
- **Epic 15 (backlog):** 15-1/2/3 read and write binaries through the BlobStore. 15-4 folds into 26.4. 15-5 is retired, and its "two records point at the same blob" report folds into 26.4.
- **Epic 21 (in review):** coalescing moves to 25.5, and 21-8 thumbnails become derived blobs under 26.5. Follow-up only, no reopening.
- **Epic 24 (in review):** no new stories; covered by the 26.4 and 26.7 acceptance criteria.
- **Epic 11 (in progress):** 11-3 as amended in §4.4; 11-4's shared token is replaced by per-user tokens via 27.4; 11-5 publishes the image Epic 28 deploys.

### 4.7 PRD changes (`prd.md`)

1. Frontmatter changelog entry, 2026-12-22.
2. A new **"v1.5 — Platform"** section. Goal: run anywhere, serve several people at the right access level, keep binaries out of git, stay fast under AI load, and stay personal-first. Pulled forward: privacy classes + share links, living-relative privacy, hypothesis branches, tag snapshots, and multi-user (roles + workspaces only). Still post-MVP: talk pages, watchlists, presence, family invitations by email, MediaWiki migration.
3. FR changes:
   - **FR56** gains hosted scheduled push.
   - **FR65** → localhost by default; network exposure only with auth enabled (v1.5).
   - **FR66** → local mode stays fully offline; hosted mode needs a network connection.
   - New **FR71** users & roles · **FR72** per-user MCP tokens · **FR73** living-person filter on every read path · **FR74** share links · **FR75** content-hash blob store · **FR76** full export/import [v1.0] · **FR77** snapshots · **FR78** branches + AI on a branch · **FR79** merge per entity with recorded reasoning · **FR80** hosted split deployment.
4. NFR changes:
   - **NFR16** reworded to match FR65.
   - **NFR19** keeps zero telemetry; the only outbound calls are git push and a blob store the user configures.
   - **NFR21** → binaries may live in an S3-compatible store whose account the user owns; a complete export is always available at no cost; switching providers needs only config + copy.
   - **NFR28** gains "binaries outside git by content hash; git holds references."
   - New **NFR30** performance targets (§4.1) · **NFR31** ≤ $10/month hosted at the reference size (about 5k people, 20 GB of binaries) · **NFR32** viewer/share-link test of every read operation · **NFR33** auth security baseline.
5. Success criteria (v1.5): `.git` under 150 MB after migration; NFR30 met; one family viewer onboarded; one AI import reviewed and merged from a branch.
6. Risk: multi-user scope erodes the personal-first focus → v1.5 gate: local-mode owner workflow no slower and needs no extra clicks.

### 4.8 Architecture & project-context changes

**architecture.md** — a new "v1.5 Platform decisions" section with these ADRs:

| ADR | Decision | Source |
|---|---|---|
| P1 Blob storage | BlobStore interface, R2 master copy, local driver + cache, content-hash keys, signed URLs | 26.1 |
| P2 Data-repo layout | Bucket depth per type, path resolver in core, decided proposals archived | 26.1 / 26.6 / 26.9 |
| P3 Concurrency | Read workers + one writer queue; git hot path (written after 25.1's data) | Epic 25 |
| P4 Identity & access | Role matrix, sessions, per-user tokens, living filter in core's query layer, local no-auth mode | 27.1 |
| P5 Deployment | Vercel static front-end + same-origin rewrite → API container; host comparison | 28.1 |
| P6 Git refs & merge | Ref names, worktree per branch, staging-vs-branch routing, merge per entity | 29.1 |

Sections amended in place:
- Data architecture (~l.324–331)
- Attachment "Git-binary handling" (~l.555–600)
- Authentication (~l.744–750)
- Deployment (~l.776–835)
- Cross-cutting: SQLite access is no longer only on the main thread

**project-context.md** — edited after the ADRs land:
- Keep "no LFS"; add "binaries go through core BlobStore, never fs."
- "git push is user-initiated only" → "…in local mode; hosted mode pushes on a schedule."
- "No CORS / localhost-only" → "Still no CORS (same-origin proxy); network bind only with auth enabled."
- "Single-user MVP" → "Personal-first; multi-user from v1.5 per ADR-P4."
- New rule: every read path goes through core's visibility filter, with no raw index queries from routes or MCP tools.
- New rule: staging only on main; bulk AI work goes on a branch.
- The BlobStore lives in core, and the server never writes blobs directly.

### 4.9 UX spec + sprint-status

**ux-design-specification.md**
- Principle 5 → "Personal-first. Through v1.0: no login chrome. From v1.5: login chrome shows only when auth is on; local no-auth mode looks exactly as before."
- New routes: `/login`, `/settings/users`, `/settings/tokens`, `/shares`, `/s/:token`, `/snapshots`, `/branches`.
- Amended routes: `/review-queue` lists proposals and branch reviews; `/backup` gains Export / Import.
- New components: `<LoginForm>`, `<UserMenu>`, `<UsersTable>`, `<TokenManager>`, `<ShareLinkDialog>`, `<LivingPlaceholder>`, `<BranchPicker>` + `<BranchBanner>` (secondary amber), `<SnapshotList>`, `<EntityDiff>`, `<MergeConflictField>`, `<BranchReviewItem>`.
- Accessibility: the share-link view gets a WCAG AA pass from v1.5.

**sprint-status.yaml**
- Add epic-25 … epic-29 (backlog) with the stories above; epic-25 marked as the next epic.
- Add a comment block "v1.5 Platform — Sprint Change Proposal 2026-12-22".
- 26.8 grouped with v1.0.
- 15-4 / 15-5 marked "folded into 26.4 (SCP 2026-12-22)".

## 5. Implementation Handoff

**Scope: Major.** This is a replan that involves the PM and the Architect.

| Order | Role / skill | Responsibility | Deliverable |
|---|---|---|---|
| 1 | Dev (Amelia) — `bmad-create-story` → `bmad-dev-story` | Start Epic 25 now (fast-track): 25.1 then 25.2 and 25.5 | Baseline numbers; quick wins |
| 2 | PM (John) — `bmad-edit-prd` | Apply §4.7 | Updated `prd.md` |
| 3 | Architect (Winston) — `bmad-create-architecture` (edit) | Write ADR-P1…P6, amend sections, then update `project-context.md` (§4.8) | Updated `architecture.md`, `project-context.md` |
| 4 | UX (Sally) — `bmad-create-ux-design` (edit) | Apply §4.9 and design the new components | Updated UX spec |
| 5 | PM (John) — `bmad-create-epics-and-stories` | Add Epics 25–29 and amendments (§4.1–4.6) with full acceptance criteria | Updated `epics.md` |
| 6 | PM (John) — `bmad-check-implementation-readiness` | Check that PRD, architecture, UX and epics are aligned | Readiness report |
| 7 | SM — `bmad-sprint-planning` | Refresh sprint-status (§4.9) | Updated `sprint-status.yaml` |

**Success criteria for this change**
- PRD, architecture, UX and epics all reflect v1.5, and the readiness check passes.
- Epic 25 baseline measured, and NFR30 targets confirmed or revised from the data.
- No implementation of Epics 26–29 starts before its ADR is approved.
- Before the 26.7 migration runs: a verified full export (26.8) and the restore round-trip pass.

## 6. Approval & Handoff Log

- **2026-12-22 — Approved** by Mreppot (all 9 proposals approved one at a time; the full proposal approved).
- **Applied in this session:** `epics.md` gained Epic 25 (full stories) and a v1.5 summary for Epics 26–29; `sprint-status.yaml` gained Epics 25–29 (backlog) and the 15-4/15-5 notes.
- **Not yet applied (handoff steps 2–7):** PRD edit (§4.7), architecture ADRs + project-context (§4.8), UX spec (§4.9), full stories for Epics 26–29 and amendments to existing epics (§4.2–4.6), readiness check.
- **Next action:** `/bmad-create-story 25.1`, then `/bmad-dev-story`.
