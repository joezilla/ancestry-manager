# Story 26.1: Storage ADR and spec (blob store and data-repo layout)

Status: ready-for-dev

<!-- Created 2026-12-23 by bmad-create-story. Epic 26 (v1.5 Platform). Sprint plan S2, written alongside 26.8 (done). Gate: no Epic 26 implementation story (26.2–26.7, 26.9) starts before this ADR is approved by the owner. -->

## Story

As the owner of the archive,
I want the blob-storage and repo-layout decisions written down, with their alternatives and consequences, plus an implementation spec precise enough to build 26.2–26.7 and 26.9 from,
so that binaries can leave git safely, every later story builds the same design, and I approve the irreversible parts (the migration and history rewrite) knowing exactly what they do.

## Context

- **Approved direction** (SCP 2026-12-22 §2, §4.2, §4.7; brainstorming answers):
  - **Cloudflare R2 holds the master copy** of binaries, with a guaranteed full export;
  - a local driver plus a read-through cache for offline use and self-hosting;
  - content-hash keys `blobs/<aa>/<bb>/<sha256>`;
  - signed URLs for serving;
  - even hash-bucket folders for entity records;
  - decided staged writes archived out of `staging/`;
  - history rewritten afterwards;
  - budget under $10/month (R2 stays in its free tier at today's ~3.6 GB).
- **Owner decisions (2026-12-23):**
  - text attachments (`attachments/text/`, 5 files) **stay in git**;
  - after the rewrite, push to a **fresh GitHub repo** and archive the old one;
  - **one-week trial** on the new layout before the rewrite;
  - 26.8 export/import first (done, rehearsed on the real archive).
- **What exists today:**

  | Item | Today |
  |---|---|
  | Binaries | `attachments/img/` 2,218 files, 3.0 GB · `attachments/doc/` 221 files, 565 MB · `attachments/text/` 5 files, 2.1 MB. All committed; `.git` is about 2.9 GB. |
  | Attachment record (`attachment-records/AT-<ULID>.md`, 2,443 records) | **already has** `sha256` (64 hex) and `size_bytes`, plus `kind`, `mime`, `local_path` (`attachments/<kind>/<basename>`) and `original_filename`. The SCP's "gains `blob_sha256` / `size`" is therefore mostly already true. The open question is `local_path` vs a storage key. |
  | Photos and albums (Epic 24) | reference Attachments (`front_attachment_id`, …), so there is **one binary type: Attachment**. |
  | Thumbnails | derived, in `.ancestry-manager-state/thumbs/` (7.3 MB, not committed), made by `server/src/routes/attachment-thumbnail.ts` and `attachments/render-pdf-thumbnail.ts`. |
  | Readers of `local_path` (all must move to the blob store) | `core/attachments/rules.ts`, `core/schema-validation/dual-write-check.ts`; server `attachments/extraction-queue.ts`, `mcp-tools/upload-attachment-tool.ts`, `operations/{approve,bulk-reject,create-attachment,create-source}.ts`, `photos/read.ts`, `quality/compute.ts`, `routes/{attachment-thumbnail,create-attachment,person-gallery,serve-attachment,tree-neighborhood,upload-attachment}.ts`. Legacy `image_local_path` is dual-written on image Sources. |
  | Entity folders (flat today) | `staging/` 36,493 files · `todos/` 5,014 · `sources/` 3,223 · `attachment-records/` 2,443 · `people/` 2,295 · `places/` 1,159. `rebuildIndex` reads only the top level of each entity folder; 26.8's counts use the same rule. |
  | Export | 26.8 has `BlobSource` / `BlobSink` interfaces and the `blobs/<aa>/<bb>/<sha256>` key layout. The ADR's BlobStore must satisfy them; the sink contract requires atomic writes, and `has()` must mean "complete and verified". |

## Acceptance Criteria

1. **ADR-P1 "Blob storage" in `architecture.md`.**
   - It sits in a new section "v1.5 Platform decisions (ADR-P1…)", with these parts: Status (Proposed → Accepted on owner approval), Context, Decision, Alternatives considered (each with its reason for rejection), Consequences, and Affects (FRs/NFRs, stories).
   - It decides at least:
     - (a) **Where the master copy lives**, per mode. Hosted: R2. Local: R2 with a read-through cache, **or** local driver only. State the recommendation and how a user switches.
     - (b) **Key scheme** `blobs/<aa>/<bb>/<sha256>` (lowercase hex). Dedupe by hash. Blobs are immutable: never overwritten, only added or GC'd.
     - (c) **The record shape.** What happens to `local_path`; whether a stored key is needed or the key is derived from `sha256`; `schema_version` bump; how text attachments (kept in git) are told apart.
     - (d) **Write ordering:** validate → write blob (atomic) → commit record through `withTransaction`. What a crash in between leaves (an orphan blob only, never a record without a blob).
     - (e) **Reads:**
       - signed URLs (lifetime, `Content-Disposition`, range requests for audio and video);
       - streaming by the local driver;
       - a server-side read path for extraction and thumbnails.
     - (f) **Thumbnails and other derived files.** Derived blobs in the store, or local cache only, and their keys.
     - (g) **Cache and offline:**
       - an LRU with a size cap and its location;
       - verify on fill;
       - offline browsing from the cache;
       - an upload queue while offline, and how a queued upload appears in the UI;
       - what happens to a record whose blob is still only in the queue.
     - (h) **Integrity:**
       - verify sha256 on upload and on cache fill;
       - a periodic or on-demand audit;
       - GC of orphans (absorbs 15-4) and reporting of records that share one blob (from 15-5).
     - (i) **Credentials and config:** env and toml keys, never in the data repo; least-privilege R2 token scopes.
     - (j) **Data sovereignty:** the proposed NFR21 wording, plus export and provider switching (config change + copy, with 26.8's `BlobSource` for the copy).
     - (k) **Cost check** at today's size and at the NFR31 reference size (about 20 GB of binaries).
2. **ADR-P2 "Data-repo layout" in `architecture.md`.**
   - It decides:
     - bucket depth per entity type: proposed `<type-dir>/<c>/` with `<c>` the ULID's last character (random part, 32 values); state why one level is enough at the reference size;
     - which folders are bucketed (`staging/` is excluded, see 26.9);
     - the path resolver in core as the only place that maps an ID to a path;
     - that `rebuildIndex`, 26.8's `countAtRev` and every lookup must change together;
     - the archive of decided staged writes (26.9): where decided proposals go (removed from `staging/` in the decision's commit; recovered from git history on index rebuild) and what the review UI loses or keeps.
   - It names the consequences for the history rewrite: paths change, so old commits keep the old layout, and a reader of history must handle both.
3. **Implementation spec `docs/design/blob-storage-spec.md`.** This is the contract 26.2–26.7 and 26.9 build against:
   - the `BlobStore` TypeScript interface (signatures and error types) and how it implements 26.8's `BlobSource` / `BlobSink`;
   - the drivers (local, S3-API with R2 as default, MinIO for tests) and their config keys;
   - the cache API and its eviction rule;
   - the record schema diff (JSON-schema fragment) and the migration of existing records;
   - the path resolver signature and the bucket rule;
   - the conformance test list shared by both drivers (S3 against a local MinIO, never mocked);
   - the error model (Problem Details types for the HTTP API);
   - the 26.7 migration stages A–D (upload and verify → rewrite records → reshard → archive staging), each with entry and exit checks;
   - the history-rewrite runbook outline: filter-repo on a fresh clone, verification, the fresh GitHub repo, re-clone steps, rollback;
   - a re-run of the 26.8 rehearsal as a gate before stages B and D.
4. **PRD storage items updated** in `prd.md`, limited to the storage parts of SCP §4.7:
   - NFR21 reworded;
   - NFR28 gains "binaries outside git by content hash; git holds references";
   - FR75 (content-hash blob store) and FR76 (full export/import, v1.0, done in 26.8) added;
   - a frontmatter changelog entry.

   The rest of §4.7 (auth, hosted deployment, branches, NFR30–33) stays for `bmad-edit-prd`; say so in the changelog.
5. **Epic 26 stories written.** `epics.md` gets full stories with acceptance criteria for 26.2–26.7 and 26.9, derived from the spec and replacing the one-line list. 26.8 is marked done. Story 15-4 (orphan cleanup) and 15-5 (shared-blob report) are marked as absorbed into 26.4.
6. **Open points resolved or listed.**
   - Every choice the ADR could not settle from the approved direction is listed under "Decisions for the owner", each with a recommendation. At least: master copy in local mode; thumbnails in the store vs cache only; signed-URL lifetime; cache size default; the other clones that need re-cloning (asked before 26.7).
   - The story goes to `review`, and the owner's answers are recorded in the ADR. The ADR's status becomes **Accepted** only after the owner approves.
7. **No code changes.** Docs and planning artifacts only. Schema JSON changes land with 26.4 (record) and 26.6 (layout), not here.

## Tasks / Subtasks

- [ ] **T1 — Read and inventory** (AC 1–3):
  - [ ] Every `local_path` reader listed in Context.
  - [ ] `attachment.schema.json`; `SPEC.md` §§ on Attachment and layout.
  - [ ] `core/attachments/rules.ts` (`KIND_RULES`, size caps).
  - [ ] The upload validation pipeline (architecture "Attachment upload validation pipeline") and the orphan-cleanup discipline section.
  - [ ] 26.8's `blob-io.ts` contract.
  - [ ] `server/routes/serve-attachment.ts` (headers and range handling) and the thumbnail routes.
  - [ ] Record anything the spec must preserve: MIME sniffing, `Content-Disposition`, cache headers, PDF text extraction input, ffprobe input.
- [ ] **T2 — Research** (AC 1e, 1i, 1k):
  - [ ] R2: presigned URL limits and max lifetime, range support, conditional put (`If-None-Match`), token scopes, current free tier and prices.
  - [ ] The AWS SDK v3 `@aws-sdk/client-s3` + `s3-request-presigner` versions for Node 24 (the dependency itself is added in 26.2, not here).
  - [ ] MinIO in tests: testcontainers vs a pre-started binary, and how CI and Docker run it.
  - [ ] Cite sources with dates.
- [ ] **T3 — Write ADR-P1 and ADR-P2** (AC 1, 2) in `architecture.md`.
- [ ] **T4 — Write the spec** (AC 3) in `docs/design/blob-storage-spec.md`.
- [ ] **T5 — PRD storage items** (AC 4).
- [ ] **T6 — Epic 26 stories** (AC 5) in `epics.md`, and add or keep the matching keys in `sprint-status.yaml`.
- [ ] **T7 — Decisions for the owner** (AC 6): list them with recommendations; set the status to review.

## Dev Notes

### Guardrails

- **This is a design story.** No `packages/` changes, no new dependency, no schema JSON change (AC 7).
- **Don't contradict the approved direction** (R2 master, content-hash keys, signed URLs, hash buckets, staging archive, history rewrite, fresh repo, one-week trial, text attachments in git). Where the ADR refines it, say so explicitly.
- **Personal-first gate (SCP risk):** local mode must stay usable offline, with no extra clicks for the owner. The design must keep the local workflow no slower.
- **Never a record without a blob.** Ordering, crash cases and GC must preserve that (AC 1d, 1h).
- **Keep 26.8 working:** the export's `BlobSource` / `BlobSink` contract (atomic writes, `has` means verified, verified streaming) is binding for the BlobStore. Counts and `rebuildIndex` must change together with 26.6.
- **Privacy:** examples use synthetic IDs and names. Don't quote real record contents, paths under the home folder or remote URLs.

### References

- [Source: _bmad-output/planning-artifacts/sprint-change-proposal-2026-12-22.md §2 (decisions), §4.2 (Epic 26), §4.6 (Epic 21/24 follow-ups), §4.7 (PRD), §5 (gates), ADR table P1/P2]
- [Source: _bmad-output/planning-artifacts/sprint-plan-v1.5-2026-12-23.md — Storage decisions, S2/S3]
- [Source: _bmad-output/planning-artifacts/architecture.md — "Attachment entity & multi-format file storage", "Attachment upload validation pipeline", "Orphan-attachment cleanup discipline", canonical-store layout]
- [Source: packages/schema/spec/SPEC.md; packages/schema/spec/json-schema/attachment.schema.json]
- [Source: packages/core/src/backup/blob-io.ts (26.8 contract); _bmad-output/implementation-artifacts/26-8-full-export-and-import.md]
- [Source: _bmad-output/planning-artifacts/prd.md — FR16a–e, FR54a, FR56–58, NFR10, NFR15a–c, NFR21, NFR28]

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed — comprehensive developer guide created (2026-12-23).

### File List
