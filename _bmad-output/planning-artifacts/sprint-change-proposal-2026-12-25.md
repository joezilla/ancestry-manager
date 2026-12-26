---
title: Sprint Change Proposal — Epic 28 re-scoped to self-hosted Docker on Unraid (home network first)
date: 2026-12-25
author: Mreppot (owner), drafted with the Developer agent (bmad-correct-course)
supersedes: sprint-change-proposal-2026-12-22.md §4.4 (Epic 28 and the Docker parts of the Epic 11 amendment) and the deployment rows of §3
status: approved (owner, 2026-12-25)
scope: moderate (backlog reorganization; ADR-P5 rewritten in Story 28.1)
mode: batch (the owner approved all recommended decisions in chat on 2026-12-25)
---

# Sprint Change Proposal — Self-hosted Docker on Unraid, home network first

## 1. Issue summary

**Trigger.** This is a strategic change of direction, not a defect. Before implementation started, the owner did a deep dive on Epic 28 (Hosted Split Deployment) and decided to run the app **on their own Unraid server, on the home network, first**, and only later anywhere else.

**What the 2026-12-22 plan said.**
- Vercel serves the static front end and rewrites `/api/*`, `/mcp` and `/s/*` to one API container on a small cloud host (Hetzner, Fly.io or Railway).
- Budget: under $10/month (NFR31).

**What the deep dive found (evidence, 2026-12-25):**
1. **Vercel's 120-second limit.** Vercel cuts any request it rewrites to an outside origin after 120 s, on every plan ([Vercel limits](https://vercel.com/docs/limits)). The live-update stream (SSE) and MCP streaming would be cut every two minutes. There are unconfirmed reports that the rewrite also buffers streams.
2. **No usable client IP.** Vercel publishes no fixed egress IPs, so the CIDR-based `ANCESTRY_TRUST_PROXY` can't recognise it. Login throttling and the audit log would see only Vercel's addresses.
3. **Repo size on a small cloud disk.** The data repo's `.git` is 2.8 GB until the history rewrite (26.7 T11), which is too big for a small cloud disk. That made hosting depend on the rewrite.
4. **No rule for two writers.** Once a server copy exists, the owner's Mac and the server can both commit and push, and no rule says which copy is primary.
5. **The app already fits one box.** The server already serves the web app (`packages/server/src/plugins/static-spa.ts`). A single container on a box the owner controls has none of problems 1–3.

**The owner's direction (2026-12-25, verbatim intent):**
- "Deployment on my internal network at first."
- "Any config files or the GitHub checkouts should never be inside of the Unraid container, but on a mounted volume."
- "A minimal setup help in the app when it's been installed anew … a quick setup screen that asks for the basics and then once done, acts like it should when configured. That could include R2 keys and things like the initial login."
- The setup: GitHub for the data repo, R2 for binaries (as today), and Docker container(s) on Unraid for the app.

**Decisions approved by the owner ("all recommended"):**

| # | Decision |
|---|---|
| D1 | **Home network only** at first. Auth mode is on. Plain `http://<unraid-ip>:<port>` is accepted on the LAN, with the existing startup warning. Remote access comes in a later epic. |
| D2 | **No state inside the container.** Three mounted volumes: `/config` (settings file, secrets at mode 0600, the deploy key), `/state` (`auth.db`, SQLite index, blob cache, upload outbox), `/data` (the GitHub checkout). The image holds only app code. |
| D3 | **First-run setup wizard** that extends the existing `/setup`. It runs in a new "not configured" start-up mode. Environment variables override the wizard and lock its fields. Afterwards, the same screens live under Settings, owner only. |
| D4 | **The Unraid copy is the primary writer.** The Mac uses it over the LAN through the browser and MCP over HTTP. Local mode stays available for offline work. |
| D5 | **The image is built on Unraid** from a git checkout of the app for now. Publishing to GHCR is deferred. |
| D6 | **Set up on Unraid with a Compose file** through the Compose Manager plugin, so it carries over to other hosts later. |

## 2. Impact analysis

### 2.1 Checklist results

| Item | Status | Finding |
|---|---|---|
| 1.1 Trigger | [x] | Deep dive on Epic 28 before story creation; no story was in progress |
| 1.2 Problem type | [x] | Strategic change plus a failed approach (Vercel rewrite limits) |
| 1.3 Evidence | [x] | §1 points 1–5; code facts in §2.4 |
| 2.1 Current epic | [x] | Epic 28 can't be done as written; it is redefined (§4.1) |
| 2.2 Epic-level changes | [x] | Epic 28 redefined; cloud hosting moves to a new deferred epic (§4.2) |
| 2.3 Remaining epics | [x] | Epics 10, 11, 26, 27 and 29 touched (§2.2) |
| 2.4 Obsolete or new epics | [x] | 28.2 "Front-end on Vercel" is dropped; new Epic 30 "Remote access and cloud hosting" (deferred) |
| 2.5 Order | [x] | Epic 28 no longer waits for the 26.7 history rewrite; it can start now |
| 3.1 PRD | [!] | FR56, FR66 and FR80 wording; NFR31 scoped to cloud hosting (§4.4). The pending `bmad-edit-prd` pass takes these |
| 3.2 Architecture | [!] | Deployment decision (§ "Self-hosted, two supported deployment modes"), ADR-P5, and the Vercel lines in ADR-P4 (§4.5) |
| 3.3 UX | [!] | The first-run wizard is a new screen flow (§4.6) |
| 3.4 Other artifacts | [!] | Sprint plan v1.5, sprint-status, operating docs, deferred-work (§4.7) |
| 4 Path forward | [x] | Direct adjustment (§3) |
| 5 Proposal parts | [x] | This document |
| 6 Approval | [x] | Approved by the owner on 2026-12-25 |

### 2.2 Epic impact

| Epic | Status | Impact |
|---|---|---|
| **28** | backlog | **Redefined:** "Self-hosted Docker deployment, Unraid first." Seven stories, 28.1–28.7 (§4.1) |
| **30 (new)** | deferred | "Remote access and cloud hosting": GHCR image builds, remote access (Tailscale, reverse proxy, Cloudflare), the old Vercel and cloud-host comparison, NFR31 cost check, nightly second-provider export |
| **11** | in progress | **11-3 is superseded by 28.4** (marked done-by-28.4 when 28.4 is done). **11-5 is split:** the GHCR image half moves to Epic 30; the operating-docs half stays (28.7 writes `running-with-docker.md`). 11-4 is unchanged (in review) |
| **10** | backlog | 10-1: the "hosted scheduled push" becomes **server-mode scheduled push**, delivered by 28.5. Local mode keeps manual push |
| **26** | in progress | 26.7: the Unraid clone joins the "other clones that need re-cloning" list (open item 5 of the 2026-12-23 storage decisions). The history rewrite no longer blocks Epic 28 |
| **27** | in progress | 27.5 and 27.6 (share links) were gated "after ADR-P5". A share link is only useful when relatives can reach the server from outside, so they now **wait for remote access (Epic 30)**. 27.8 stays skipped |
| **29** | backlog | No change. Snapshots and branches run on the Unraid copy like any other |

### 2.3 Terminology

The 2026-12-22 proposal used "hosted mode" for the server copy. That becomes **server mode**: an always-on instance with auth on, a scheduled push and settings from `/config`. It covers Unraid now and a cloud host later. **Local mode** (the Mac, no auth) is unchanged.

### 2.4 Technical impact (verified in the code, 2026-12-25)

| Fact | Where | Consequence |
|---|---|---|
| The config file is read from the start folder (`path.join(process.cwd(), '.ancestry-manager.toml')`) | `server/src/context.ts:463,470`, `server/src/index.ts:110` | Needs `ANCESTRY_CONFIG_DIR` (28.2) |
| The state folder lives inside the data repo (`<data repo>/.ancestry-manager-state/`: `auth.db`, index, `mcp-http.json`, `server.lock`, blob cache and outbox) | `server/src/settings/mcp-http-settings.ts:23`, `context.ts:55,265` | Needs `ANCESTRY_STATE_DIR`, defaulting to today's location (28.2). The wizard also depends on it: sign-in must work before any repo exists |
| The server refuses to start without `data_repo_root` | `context.ts:141-149` | Needs a "not configured" start-up mode (28.6) |
| First-owner setup with a one-time code in the log already exists | Story 27.2, `/setup` | The wizard builds on it (28.6) |
| The session cookie is `Secure` only for https requests or an https public origin | `server/src/auth/plugin.ts:185` | Sign-in works over plain http on the LAN (D1) |
| `ANCESTRY_PUBLIC_ORIGIN` must be https (plain http only for localhost) | `server/src/auth/mode.ts:107` | Leave it unset on the LAN. It is set with remote access (Epic 30) |
| A network bind serves the web app and REST API only with auth on | FR65 / NFR16 (ADR-P4) | Already true. 11-3's "bind 127.0.0.1 only" is out of date |
| R2 settings come from the environment or `[blob_store]` in the config file; the environment wins | `core/src/blobs/config.ts` | The wizard writes `[blob_store]` to `/config`. Environment values lock the field |
| better-sqlite3 13 is a native module | `core/package.json` | The image uses Debian-slim on Node 24, not Alpine |
| The server already serves the built web app | `server/src/plugins/static-spa.ts` | One container, one port; no web server needed on the LAN |

Runtime footprint on the owner's archive: about 260 MB RSS in dev mode; index rebuild about 8 s (25.1 baseline); working tree about 200 MB; `.git` 2.8 GB until 26.7 T11; state folder about 84 MB.

### 2.5 Risks

| Risk | Mitigation |
|---|---|
| The Mac and Unraid both write and push → git conflicts | D4 makes Unraid primary. 28.5 fetches before each push. If GitHub has moved on, it rebases. On a conflict it stops pushing, keeps committing locally and shows a banner to the owner. The runbook (28.7) says how to switch the Mac to "use the server" |
| SQLite on Unraid's merged-share filesystem (`/mnt/user`, shfs) has locking and speed problems | 28.7 puts `/state` on the cache pool (`/mnt/cache/appdata/...`). The app warns at start if the state folder is on a `/mnt/user` path |
| Secrets typed into a web page on the LAN travel without TLS | Secrets are only accepted after the owner has signed in. The startup warning stays. Remote access (Epic 30) adds TLS before any outside exposure |
| Someone else on the LAN claims a new install | The setup code is printed in the container log only (existing 27.2 behaviour) |
| The history rewrite (26.7 T11) moves to a fresh GitHub repo | The Unraid clone is re-pointed and re-cloned as part of T11 (runbook step in 28.7; added to 26.7's re-clone list) |
| Docker stops the container before queued writes finish | 28.3 drains the queue on SIGTERM; the compose file sets `stop_grace_period` (60 s) |

## 3. Recommended approach

**Direct adjustment.** Redefine Epic 28 inside the existing v1.5 plan and move the cloud-only parts into a deferred Epic 30. No completed work is rolled back. The v1.5 goals stay the same: multi-user, R2 binaries, snapshots and branches. Only where and how the server runs changes.

- **Effort:** about the same as the old Epic 28. 28.2 (config and state split) and 28.6 (wizard) are new work. The Vercel story, the cloud host comparison and the cost tooling are deferred.
- **Risk:** lower than the old plan. No third-party proxy, no streaming limits, and no dependency on the history rewrite.
- **Timeline:** Epic 28 can start straight away. It no longer waits for the 26.7 trial to end (about 2027-01-01).
- **Order inside the epic:** 28.1 → 28.2 → 28.3 → 28.4 → 28.5 → 28.6 → 28.7. 28.6 depends on 28.2 and 28.5. 28.7 is the acceptance run on the real box.

## 4. Detailed change proposals

### 4.1 epics.md — Epic 28 (replaces the one-line stub)

**OLD**
```
- **Epic 28: Hosted Split Deployment** — Vercel static front-end + API container, under $10/month (amends Epic 11-3).
```

**NEW** (a full section, placed after Epic 27)

```markdown
## Epic 28: Self-hosted Docker Deployment — Unraid first (v1.5 phase C)

Run the app as one Docker container on the owner's Unraid server, on the home network, with the data repo on GitHub and binaries in R2. Nothing lives inside the container: settings and secrets, state, and the git checkout are three mounted volumes. A first-run wizard takes a fresh install to a working instance from the browser. The Unraid copy becomes the primary writer; the Mac uses it over the LAN, and local mode stays available offline. Contract: ADR-P5 (Story 28.1). Replaces SCP 2026-12-22 §4.4 (SCP 2026-12-25). Supersedes Story 11.3. **Order:** 28.1 → 28.2 → 28.3 → 28.4 → 28.5 → 28.6 → 28.7. Remote access and cloud hosting are Epic 30 (deferred).

### Story 28.1: Deployment ADR (ADR-P5) — Unraid, home network, three volumes
ADR-P5 in `architecture.md`: topology (one container, one port, LAN only, auth on); the three volumes and what lives in each; precedence (environment > `/config` file > defaults); server mode vs local mode; the writer rule (Unraid primary, fetch-before-push, stop on conflict); how the image is built (on Unraid from a git checkout; GHCR deferred); what Epic 30 adds later. Updates the deployment section and the Vercel lines of ADR-P4, and the PRD items in SCP 2026-12-25 §4.4. Story file: `implementation-artifacts/28-1-deployment-adr.md`.

### Story 28.2: Config and state outside the checkout
As the owner, I want settings and app state kept apart from the git checkout, so that a container can mount each one separately and the checkout holds only the archive.

**Acceptance Criteria:**
- `ANCESTRY_CONFIG_DIR` sets where `.ancestry-manager.toml` (and the other settings files) are read and written; default: today's start folder.
- `ANCESTRY_STATE_DIR` sets where `auth.db`, the index, `mcp-http.json`, `server.lock`, the blob cache and the outbox live; default: `<data repo>/.ancestry-manager-state` (today).
- With neither variable set, behaviour, paths and every existing test are unchanged (regression).
- A one-shot `pnpm state:move --to <dir>` moves an existing state folder safely. It refuses while the server runs (lock), copies, verifies and only then removes the old folder.
- Index rebuild, `backup:export`/`import` and blob GC honour the new location (tests).
- No secret is ever written to the data repo. A test checks the repo tree after setup.

### Story 28.3: API in server mode
As the owner, I want the server to behave well as a long-running container, so that it starts cleanly, reports its health, logs usefully and never loses a queued write on shutdown.

**Acceptance Criteria:**
- Every setting can come from environment variables; a startup summary logs where each setting came from (env, file, default) and never logs a secret value.
- JSON logs to stdout in server mode; the current pretty logs stay in local dev.
- `GET /healthz`: 200 once ready, 503 while starting or rebuilding the index; no auth needed; no data in the body.
- SIGTERM: stop accepting new writes, drain the per-repo write queue and outbox, flush the index, then exit 0. Tested with a queued write in flight.
- `ANCESTRY_TRUST_PROXY` unchanged (CIDR list, never `true`); documented for a reverse proxy later (Epic 30).
- With a network bind and no https: the existing warning stays; startup refuses a network bind with auth off (unchanged rule, regression test).

### Story 28.4: Production image and compose file (supersedes 11.3)
As the owner, I want a Docker image and compose file I can build and run on Unraid, so that the app runs without a Node setup and keeps nothing inside the container.

**Acceptance Criteria:**
- `docker/Dockerfile`: multi-stage; final stage Node 24 on Debian-slim (better-sqlite3 is native); includes git and openssh-client; no dev dependencies; non-root user, UID and GID configurable (default 99:100 for Unraid's `nobody:users`); `HEALTHCHECK` on `/healthz`.
- `docker/docker-compose.yml`: one service; volumes `/config`, `/state`, `/data` (plus an optional `/blobs` for the local blob driver); an `env_file` for secrets; `stop_grace_period: 60s`; `restart: unless-stopped`; port mapping from a variable.
- The image contains no config, no secrets and no data: `docker run --rm <image> find / -name '.ancestry-manager*'` finds nothing outside the mounts (test script).
- Recreating the container (down, then up) keeps users, sessions, settings and the index (test script).
- `docker compose up` on an already configured volume set reaches healthy within 60 s on the owner's archive (index rebuild included).
- Build instructions for building on Unraid from a git checkout of the app (D5).

### Story 28.5: Data repo in the container, with scheduled push
As the owner, I want the server to keep its checkout in sync with GitHub on its own, so that GitHub always has a recent copy and the Mac can follow it.

**Acceptance Criteria:**
- The deploy key lives in `/config` (mode 0600); git uses it through `GIT_SSH_COMMAND`, with `known_hosts` pinned for github.com.
- First start: clone into `/data` if it is empty; reuse an existing checkout if it is a valid data repo (same remote); refuse anything else with a clear message.
- Scheduled push in server mode (interval set in config; default 15 min; also after a batch is approved). Before each push: fetch; fast-forward or rebase if GitHub moved; on a conflict, stop pushing, keep committing locally, raise an owner banner and an audit event.
- Push status (last push, ahead/behind, last error) is visible to the owner in Settings and in `/healthz` detail for the owner only.
- Local mode: push stays manual (FR56 unchanged); no scheduler runs.
- Tested against a temp bare repo for: empty start, reuse, conflict, and network down (retries with backoff).

### Story 28.6: First-run setup wizard
As the owner installing a new instance, I want the app to walk me through the basics in the browser, so that a fresh container becomes a working, configured app without editing files.

**Acceptance Criteria:**
- **Not-configured mode:** with no data repo configured, the server starts and serves only the setup screens and `/healthz` (503 `setup-required` elsewhere). Once setup finishes it switches to full mode in place, without a restart.
- Steps:
  1. setup code from the log (existing);
  2. owner account (existing);
  3. data repo: clone from GitHub (the app generates an ed25519 deploy key, shows the public key to paste into GitHub, then tests read and write access), use an existing checkout in `/data`, or start an empty repo;
  4. binaries: R2/S3 (endpoint, bucket, keys; tested by writing, reading and deleting a test object), a local folder, or none;
  5. basics: commit name and email, push interval, time zone;
  6. finish: clone and index build with visible progress, then the normal app.
- Secrets are written only to `/config` (mode 0600) and are never sent back to the browser; the page shows "set" with a Replace action.
- A field set by an environment variable shows as locked ("set by the environment") and can't be changed in the wizard.
- No step accepts a secret before the owner has signed in.
- After setup, steps 3–5 are available under Settings → Server (owner only) for rotating keys and changing the schedule.
- Keyboard and screen-reader pass; component tests for each step; an end-to-end test from an empty volume set to a working app (temp repo, MinIO or the local driver).

### Story 28.7: Running it on Unraid — install, backup, update, runbook
As the owner, I want a tested way to install, back up, update and roll back the app on Unraid, so that the server is dependable and I know what to do when something goes wrong.

**Acceptance Criteria:**
- `docs/operating/running-with-docker.md` and `docs/operating/unraid.md`: Compose Manager setup, appdata on the cache pool (not `/mnt/user`), user 99:100, ports, first-run wizard.
- The app warns at start if `/state` resolves to an Unraid `/mnt/user` path.
- Backup: `/config` and `/state` (`auth.db`) through the Appdata Backup plugin or a documented script; GitHub holds the data, R2 the binaries; restore tested from scratch.
- Update and rollback: rebuild with a git tag; images tagged by version; rollback = previous tag; index rebuilds on schema change.
- Switching the Mac to "use the server" (browser and MCP over HTTP with a personal token); taking a local-mode copy offline and back (pull first, push through the server).
- The 26.7 re-clone step for the Unraid copy.
- Acceptance run on the real Unraid box with the owner: install from scratch, the wizard, the first family viewer signed in on the LAN, a push to GitHub, a container recreate, a rollback. `perf:baseline` is run on the box (closes the deferred item from Epic 25).
```

### 4.2 epics.md — new Epic 30 (deferred)

```markdown
- **Epic 30: Remote access and cloud hosting** *(deferred; SCP 2026-12-25)* — reach the server from outside the home: remote access (Tailscale Serve, or a reverse proxy with TLS and `ANCESTRY_TRUST_PROXY`/`ANCESTRY_PUBLIC_ORIGIN`), GHCR image builds (from 11.5), optional cloud hosting (the 2026-12-22 Vercel/Hetzner/Fly/Railway comparison, with the 120 s rewrite limit and egress-IP findings of 2026-12-25), NFR31 monthly cost check, nightly export to a second provider. Share links (27.5, 27.6) and MCP OAuth (27.8) follow it.
```

### 4.3 epics.md — other edits

- **Epic 27 header, Order sentence.** OLD: "27.5 and 27.6 together after ADR-P5 (Epic 28)". NEW: "27.5 and 27.6 together after remote access (Epic 30; SCP 2026-12-25)". The same change applies to the 27.6 heading: "*(phase C, after ADR-P5)*" → "*(after remote access, Epic 30)*".
- **Story 11.3.** Add a note: "*Superseded by Story 28.4 (SCP 2026-12-25): Debian-slim instead of Alpine; network bind with auth on instead of 127.0.0.1 only; three volumes.*"
- **Story 11.5.** Add a note: "*Split by SCP 2026-12-25: the GHCR image publishing moves to Epic 30; `running-with-docker.md` is written by Story 28.7; the remaining docs stay here.*"
- **Epic 25 deferred item (line ~2249).** "re-running `perf:baseline` on the Docker/VPS target (Epic 28)" → "…on the Unraid server (Story 28.7)".

### 4.4 PRD (left for the pending `bmad-edit-prd` pass)

- **FR56.** Add: "In server mode the system also pushes on a schedule, fetching first; a conflict stops pushing and alerts the owner."
- **FR66.** Change to: "Local mode runs fully offline (no outbound call other than user-initiated git push). Server mode needs network access for git push/fetch and the S3-compatible blob store."
- **FR80.** OLD (2026-12-22, not yet written): "hosted split deployment". NEW: "**Self-hosted server deployment:** one Docker container on the user's own server, home network first, with settings, state and the git checkout on mounted volumes and a first-run setup wizard (v1.5). Remote access and cloud hosting follow later (Epic 30)."
- **New FR81.** "A new install can be configured entirely from the browser through a first-run wizard (owner account, data repo, blob store, basics); environment variables override and lock wizard fields."
- **NFR31.** Keep it, scoped as "when cloud-hosted (Epic 30)". The Unraid deployment adds no running cost (R2 stays in its free tier).
- **NFR16 / FR65.** No change: they already require auth for a network bind.

### 4.5 Architecture

- **"Self-hosted, two supported deployment modes" (lines ~772–835).** The Docker mode becomes a server-mode container that is reachable on the LAN with auth on (instead of "bound to 127.0.0.1, not exposed to the LAN"). It uses three volumes instead of "data repo + config file" and Debian-slim instead of `node:lts-alpine`. The Dockerfile and compose sketches are updated by 28.1 and finalized by 28.4.
- **ADR-P5.** It was "Vercel static front-end + same-origin rewrite → API container; host comparison". It becomes "Self-hosted Docker, Unraid first: topology, volumes, precedence, writer rule, image build". The Vercel analysis is kept as background for Epic 30. Written in 28.1.
- **ADR-P4 lines ~1136 and ~1265.** "first locally on the network and then hosted (ADR-P5)" stays true. "Hosted, the browser sees one origin: Vercel serves the SPA and rewrites …" becomes "The server serves the SPA, the API, `/mcp` and `/s/*` from one origin (ADR-P5); a cloud setup (Epic 30) must keep one origin. Still no CORS."
- **Source tree (line ~1725).** `docker/` is a v1.5 deliverable (28.4) instead of v1.0.

### 4.6 UX specification

Add a "First-run setup" flow (owner only, auth-mode screens):
- the six steps of 28.6, a progress indicator and back/next;
- locked fields set by the environment;
- secrets shown as "set" with a Replace action;
- test results for each connection, and clone and index progress.

Add **Settings → Server** with the same steps 3–5 and the push status. Written in 28.1 (UX section) or at the start of 28.6.

### 4.7 Other artifacts

- **`sprint-plan-v1.5-2026-12-23.md`.**
  - S5 goal "On the web" becomes "On the home server".
  - Platform: Epic 28 (28.1–28.7), 29.1–29.3, and the Epic 11 rest (11-1, 11-2, the docs half of 11-5).
  - Exit criteria: "Unraid instance running on the LAN, set up through the wizard; the Mac uses it; first family viewer signed in on the LAN."
  - 27.6 moves to after Epic 30.
  - Epic 28 can be pulled forward, because it no longer waits for 26.7.
- **`sprint-status.yaml` (local, gitignored).**
  - Replace the five 28-x keys with 28-1 … 28-7 (all backlog).
  - Add `epic-30: backlog` with a comment.
  - Annotate 11-3 (superseded by 28-4), 11-5 (split) and 27-5/27-6 (after Epic 30).
- **`deferred-work.md`.** The 27.7 item "MCP panel shows 127.0.0.1 in auth mode until Epic 28" becomes "…until 28.6 (Settings → Server shows the LAN address)".
- **Operating docs.** `running-with-docker.md` and `unraid.md` are new (28.7). `mcp-over-http.md` gets a section on pointing the Mac at the server (28.7).

## 5. Implementation handoff

**Scope: Moderate.** The backlog is reorganized and the architecture contract is rewritten in Story 28.1. No PRD goal changes.

| Who | Does what |
|---|---|
| Developer agent (now, after approval) | Apply §4.1–§4.3 to `epics.md`, §4.7 to the sprint plan, sprint-status and deferred-work; commit on `dev` |
| Story 28.1 (create-story → dev-story) | Writes ADR-P5 and applies §4.5 (architecture) and §4.6 (UX); records the PRD items of §4.4 |
| `bmad-edit-prd` (pending pass, already planned) | Applies §4.4 together with the other open SCP 2026-12-22 items |
| Owner | Approves this proposal; provides the Unraid details at 28.7 (share paths, port, cache pool name) |

**Success criteria:**
- Epic 28 in `epics.md` has stories 28.1–28.7, and sprint-status matches.
- No artifact still plans a Vercel front end as part of v1.5.
- ADR-P5 is Accepted before 28.2 starts.
- At the end of the epic, a fresh Unraid container is configured through the wizard. It serves the owner and a family viewer on the LAN, pushes to GitHub on schedule, and survives a recreate and a rollback with nothing stored inside the container.
