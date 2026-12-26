---
title: Sprint plan — v1.5 Platform
date: 2026-12-23
source: sprint-change-proposal-2026-12-22.md
cadence: 2-week sprints
capacity: ~70% platform / ~30% features + reviews
reviews: one code-review pass per epic, platform-relevant epics first
---

# Sprint plan — v1.5 Platform

## Ground rules

- **2-week sprints.** About 70% of each sprint goes to platform work, about 30% to feature work and clearing reviews.
- **Reviews:** one `bmad-code-review` pass per epic. When the pass succeeds, its stories are marked `done`. Epics that touch platform code go first (21 and 24 in S1).
- No implementation of Epics 26–29 starts before its ADR is approved.
- The history rewrite (26.7, stage 4) runs only after a trial period of about a week on the new layout, with a verified export and restore round-trip in hand.
- Planning (PRD, ADRs, UX, creating stories) runs **one sprint ahead** of the build.
- Epic 15 (GEDCOM OBJE) starts only after the S3 switch-over, so it is built on the BlobStore from the start.

## Sprints

| Sprint | Goal | Platform (~70%) | Features + reviews (~30%) | Planning, one sprint ahead | Exit criteria |
|---|---|---|---|---|---|
| **S1** (weeks 1–2) | Fast, with the backlog cleared | ~~25.1–25.4~~ (done; Epic 25 closed 2026-12-23, 25.5 and 25.6 deferred) | Review and close **Epic 21** (8) and **Epic 24** (6); mark Epic 20's 5 stories done; 3-3, 3-4 | `bmad-edit-prd` (§4.7); Winston writes ADR-P1/P2/P3 (P3 can be short: a mutex, no worker thread) | Baseline report; NFR30 confirmed or revised and met; 21/24 closed |
| **S2** (weeks 3–4) | Backup before anything risky; blob store core | 26.8 export/import · 10-1, 10-2, 10-3 · 11-3 Docker · 26.1 spec · 26.2 BlobStore + drivers · 26.4 write path (uploads go to both places) | Review Epics 18, 22, 23; 19-2 | Create Epic 26 stories; ADR-P4 (auth); UX §4.9 | Restore round-trip passes; Docker image runs; new uploads land in R2 |
| **S3** (weeks 5–6) | Switch-over | 26.6 path resolver · 26.5 serving · 26.3 cache · R2 copy + verification · 26.9 archive staging · **26.7 switch-over commits A–D** → trial period starts | Review Epic 19 (19-1), Epic 12 (12-3), 8-6; 19-4 | Create Epic 27 stories; ADR-P5/P6 | App runs from R2 + cache; working tree around 200 MB; index rebuilds clean |
| **S4** (weeks 7–8) | History rewrite + identity | **filter-repo + new GitHub repo** (end of trial) · stage 5 cleanup · 27.1–27.5, 27.7 | 19-5; Epic 15 starts (15-1/15-2 on the BlobStore) | Create Epic 28 and 29 stories | `.git` under 150 MB; NFR32 viewer test passes |
| **S5** (weeks 9–10) | On the home server | Epic 28 (28.1–28.7; can be pulled forward, it no longer waits for 26.7) · 29.1–29.3 snapshots + diff · Epic 11 rest (11-1, 11-2, docs half of 11-5) | 19-6, 19-7; 15-3 | — | Unraid instance running on the LAN, set up through the wizard; the Mac uses it; first family viewer signed in on the LAN |
| **S6** (weeks 11–12) | AI on branches | 29.4 branches · 29.5 AI on a branch · 29.6 merge per entity · 29.7 one review surface | Epic 9 (9-1 dashboard) | — | One AI import reviewed and merged from a branch |
| **S7** (weeks 13–14) | Collaboration + v1.5 gate | 29.8 hypothesis trees · 29.9 workspaces · 27.8 OAuth (optional) | 9-2, 9-3 | Readiness / retrospective | v1.5 gate: local-mode owner workflow no slower, no extra clicks |

## Storage decisions (decided 2026-12-23 by the owner)

1. **Text attachments** (`attachments/text/`, 5 files) **stay in git.** Only binaries move to the blob store.
2. **After the history rewrite, push to a fresh GitHub repo**; the old one is archived read-only as a fallback.
3. **The trial period is one week** on the new layout, with a verified export/restore round-trip, before the rewrite.
4. **Order:** 26.8 export/import is built first (backup before anything risky), with 26.1 (storage ADR and spec) written alongside it.
5. *Still open, needed before 26.7:* other clones of the data repo that will need re-cloning.

## R2 cost note

At today's size (about 3.1 GB of binaries + thumbnails, about 3.5 GB in total) R2 stays inside its free tier (10 GB-month storage, 1M Class A / 10M Class B operations, free egress), so it costs **$0/month**. Above 10 GB it is $0.015/GB-month (100 GB ≈ $1.35/month). Nightly backups must be incremental (git bundle + new blobs only) or go to a second provider (28.5).

## Change 2026-12-25 (SCP 2026-12-25)

Epic 28 is re-scoped to self-hosted Docker on the owner's Unraid server, home network first (28.1–28.7). Vercel/cloud hosting, remote access, GHCR images and the NFR31 cost check move to the deferred Epic 30. Share links (27.5, 27.6) and 27.8 follow Epic 30.
