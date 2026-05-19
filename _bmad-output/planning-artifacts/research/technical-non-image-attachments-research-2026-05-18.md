---
stepsCompleted: [1, 2, 3, 4, 5, 6]
lastStep: 6
inputDocuments:
  - packages/schema/spec/json-schema/source.schema.json
  - packages/schema/spec/json-schema/artifact.schema.json
  - packages/server/src/routes/upload-attachment.ts
  - packages/server/src/operations/attach-portrait-to-person.ts
  - packages/web/src/features/person/modals/PhotoUploadModal.tsx
  - packages/web/src/features/person/modals/SourceUploadModal.tsx
  - packages/web/src/features/person/modals/ArtifactUploadModal.tsx
  - _bmad-output/planning-artifacts/architecture.md (§8.7)
  - _bmad-output/planning-artifacts/prd.md (FR16-FR20)
  - _bmad-output/implementation-artifacts/deferred-work.md
  - _bmad-output/project-context.md
workflowType: 'research'
research_type: 'technical'
research_topic: 'Extending ancestry-manager attachment storage beyond images (PDFs, audio, video, transcripts, GEDCOM, generic binary)'
research_goals: 'Produce a feasibility + options report covering on-disk layout, schema modeling, validation, UI/preview, indexing, git-binary tradeoffs, annotation pipeline, genealogy-standards alignment, backwards compatibility, and orphan/cleanup story. Concrete recommendation per dimension. Analysis-phase only — no PRD edit or architecture decision yet.'
user_name: 'Mreppot'
date: '2026-05-18'
web_research_enabled: true
source_verification: true
---

# Research Report: Extending ancestry-manager attachment storage beyond images

**Date:** 2026-05-18
**Author:** Mreppot
**Research Type:** technical

---

## Research Overview

Today the archive is image-centric: `attachments/img/` is the only binary directory, and the Source, Artifact, and Person-portrait schemas only persist image references. The `upload_attachment` route already accepts `application/pdf` on the wire but no downstream entity persists the reference — PDFs orphan. The architecture doc reserves `/attachments/doc/` as a placeholder without a design. This research surveys what it takes to extend storage to PDFs, audio, video, plain-text transcripts, GEDCOM, and a generic-binary fallback, anchored in real repo state and the project-context constraints (single-user MVP, standard git only with no LFS, plain-text + git as the audit trail).

The verdict, in one sentence: **the right move is a first-class `Attachment` entity referenced by Source/Artifact/Person/Event, stored under per-format subdirectories of `attachments/`, rolled out in three phases (foundation → preview/non-image kinds → GEDCOM-7 OBJE + maintenance).** Every other architectural question (validation, indexing, UI, migration, orphan cleanup) follows cleanly from that decision. The full case, with sources and code-shape sketches, is in the sections below; the at-a-glance summary and recommendation list are in the Executive Summary that follows.

---

## Executive Summary

The ancestry-manager archive is built around an AI-peer-augmented, plain-text + git canonical store with stable ULIDs and a GEDCOM-7-superset schema. Image attachments have been first-class since v0.5; the upload route was forward-built to accept PDFs but the rest of the system was not. This research closes that gap by designing a generic, format-agnostic attachment model that absorbs PDFs, audio, video, transcripts, GEDCOM, and a binary fallback under a single coherent architecture — without introducing Git LFS, an external object store, or any of the JVM-dependent toolchains common in document-management systems.

The center of gravity is a new first-class `Attachment` entity (`A-<26>` ULID, same `<TYPE>-<ULID>` convention every other entity uses) with its own JSON Schema, frontmatter, and git history. Source/Artifact/Person/Event entities gain an `attachments[]` reference array pointing at Attachment IDs. Files live under `attachments/<kind>/` (img, doc, audio, video, text, gedcom, bin) — human-readable, NFR8-preserving, and aligned with the existing `attachments/img/` convention. Per-kind size caps + `file-type` magic-byte sniffing close the upload-validation gap. PDF text and user-supplied transcripts are indexed into a new `attachment_text` FTS5 virtual table. GEDCOM-7 OBJE records round-trip 1:1 with Attachment entities. Rollout is three independently shippable epics so existing workflows never regress.

**Key Technical Findings:**

- **The current attachment shape (per-format scalar fields embedded in parent entities) does not scale beyond images.** Adding PDF/audio/video/transcript/GEDCOM as more scalar fields creates schema explosion, breaks many-to-many references (the same parish-register scan supporting fourteen baptism Sources duplicates fourteen times on disk), and makes GEDCOM-7 OBJE round-trip ugly.
- **A first-class `Attachment` entity is the schema-modeling pattern that fits.** Many-to-many is natural, independent staging history per attachment unlocks AI-peer transcript revisions cleanly, and the 1:1 map to GEDCOM-7 OBJE preserves the GEDCOM-superset promise. This matches 2026 schema-modeling guidance for many-to-many domains ([WegWorks](https://www.wegworks.com/blog/adobe-experience-platform/aep-schema-relationships-guide/), [PuppyGraph](https://www.puppygraph.com/blog/schema-relationship)).
- **Per-format subdirectories beat content-addressable layout for this archive.** CAS would dedup automatically but its hash-named files break NFR8 (the user inspecting `data/attachments/a1/a1b2c3...e5f6.pdf` has no idea what it is). Dedup is a nice-to-have here; human-readability is load-bearing. Store `sha256` in Attachment metadata for integrity + future opportunistic dedup detection.
- **Apache Tika is the wrong fit for this stack.** Every Node bridge for Tika requires JDK 17 on the host — a non-starter for the "single developer, `pnpm start`" local-first story. `unpdf` is the modern, native-dep-free server-side text extraction choice, displacing `pdf-parse` ([pkgpulse 2026](https://www.pkgpulse.com/blog/unpdf-vs-pdf-parse-vs-pdfjs-dist-pdf-parsing-extraction-nodejs-2026)).
- **MCP tool args must never carry binary bytes.** The pattern is robust against the in-flight SEP-1306 MCP File Uploads spec evolution ([SEP-1306](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1306), [MCP working group charter](https://modelcontextprotocol.io/community/file-uploads/charter)): HTTP upload returns `attachment_id`; MCP tool references the ID. The two-step pattern is already half-built and aligns with industry-standard "side channel + lightweight reference" guidance.
- **The orphan-attachment risk already flagged in `deferred-work.md:5-12` is closed by `_batch_id` chaining** — a deferred deliverable that this research validates as the right answer. Upload + entity-binding share a `batch_id`; bulk-approve groups them; bulk-reject deletes the orphan binary.
- **Git binary handling stays inside the "no LFS" guardrail.** The ecosystem is moving the same direction (Large Object Promisers merged into upstream git, 2025 — [Tyler Cipriani](https://tylercipriani.com/blog/2025/08/15/git-lfs/)). Per-kind size caps (PDF 25/100 MB · audio 50/200 MB · video 200/500 MB · text 5/25 MB · GEDCOM 25/100 MB) keep the data repo healthy. Realistic-usage estimate: 200 sources × 3 MB avg = 600 MB. Heavy-usage warning zone: 3 GB+. Future external-store migration is straightforward because `Attachment.local_path` already abstracts the binary location.

**Strategic Technical Recommendations (Top 5):**

1. **Adopt the first-class `Attachment` entity** as the schema-modeling pattern. Reject per-format scalar fields and reject embedded `attachments[]`-on-parent. The migration cost (~1 forward-only script + a reader compatibility window) is bounded; the architectural payoff compounds across every future genealogy feature.
2. **Lay out files under per-format subdirectories** (`attachments/{img,doc,audio,video,text,gedcom,bin}/`) with `sha256` in Attachment metadata for integrity. Reject content-addressable and reject hierarchical-by-entity layouts.
3. **Pin the technology choices now to avoid future churn:** `react-pdf` (preview) + `unpdf` (server text extraction) + `fluent-ffmpeg` (audio/video metadata, optional) + `file-type` (magic-byte sniff). Reject Apache Tika. Defer PDF annotation (`react-pdf-highlighter-plus`) to v2.
4. **Roll out in three independent epics:** Foundation (Attachment entity + storage + chained upload), Preview (PDF.js viewer + audio/video playback + FTS over extracted text), GEDCOM (OBJE round-trip + maintenance tooling). Each epic is shippable on its own and doesn't regress prior work.
5. **Pair the rollout with the existing deferred work** in `deferred-work.md:5-12` — specifically `_batch_id` chaining and AbortController on web uploads. The Foundation epic is the right place for both; they close the orphan-attachment risk that this research's broader format support would otherwise amplify.

**What this research is NOT:** a PRD edit, an architecture decision record, or implementation code. The natural follow-ups, in order: (a) `bmad-edit-prd` to fold these findings into FR16-FR20 + add new NFRs around per-kind validation and storage growth, (b) `bmad-create-architecture` to formalize the design as a committed decision record, (c) `bmad-create-epics-and-stories` to carve the three-phase rollout into work units, (d) `bmad-create-story` per the first epic. None of these are gated by the others — they can be sequenced as the user prefers.

---

## Table of Contents

1. [Research Overview](#research-overview)
2. [Executive Summary](#executive-summary)
3. [Technical Research Scope Confirmation](#technical-research-scope-confirmation) (Step 1)
4. [Technology Stack Analysis](#technology-stack-analysis) (Step 2)
   - Programming Languages
   - Development Frameworks and Libraries
   - Database and Storage Technologies
   - Development Tools and Platforms
   - Cloud Infrastructure and Deployment
   - Technology Adoption Trends
5. [Integration Patterns Analysis](#integration-patterns-analysis) (Step 3)
   - Upload API Design
   - MCP Tool Surface
   - Staged-Write Pipeline Integration
   - Data Formats and Standards
   - System Interoperability Approaches
   - FTS / Indexing Integration
   - Integration Security Patterns
6. [Architectural Patterns and Design](#architectural-patterns-and-design) (Step 4) ← *load-bearing decisions*
   - Schema Modeling — Three Candidate Patterns (recommendation: first-class `Attachment` entity)
   - On-Disk Layout — Four Candidates (recommendation: per-format subdirs)
   - Backwards Compatibility and Migration Strategy
   - Validation Architecture
   - Git Binary Tradeoffs
   - Annotation Pipeline Scope (v1 Decision)
   - Orphan / Cleanup Discipline
   - Data Architecture Patterns
7. [Implementation Approaches and Technology Adoption](#implementation-approaches-and-technology-adoption) (Step 5)
   - Phased Adoption Strategy (Foundation → Preview → GEDCOM)
   - Final Technology Stack Recommendations
   - Testing and Quality Assurance
   - Risk Assessment and Mitigation (10-risk register)
   - Concrete Schema Sketches
8. [Research Synthesis and Recommendations](#research-synthesis-and-recommendations) (Step 6, this section)
   - Strategic Decision Matrix
   - Implementation Roadmap at a Glance
   - Next-Step Skill Recommendations
   - Conclusion and Sign-Off

---

## Technical Research Scope Confirmation

**Research Topic:** Extending ancestry-manager attachment storage beyond images (PDFs, audio, video, transcripts, GEDCOM, generic binary).

**Research Goals:** Produce a feasibility + options report covering on-disk layout, schema modeling, validation, UI/preview, indexing, git-binary tradeoffs, annotation pipeline, genealogy-standards alignment, backwards compatibility, and orphan/cleanup story. Concrete recommendation per dimension. Analysis-phase only — no PRD edit or architecture decision yet.

**Technical Research Scope:**

- Architecture Analysis — schema-modeling patterns, on-disk layout, backwards-compat/migration
- Implementation Approaches — validation rules, orphan/cleanup, AI-provenance/staging integration
- Technology Stack — PDF.js, pdf-parse / pdfjs-dist / Apache Tika, audio/video tooling, GEDCOM alignment, annotation tools
- Integration Patterns — FTS/index integration, MCP write tools, upload route extensions
- Performance Considerations — git binary growth, FTS size impact, preview cost, large-upload handling

**Project-context constraints (load-bearing):**

- Standard git only — **no `git-lfs`, no submodules.** External object stores will be surveyed but the recommendation must stay inside git-without-LFS.
- Plain-text + git IS the audit trail. No separate audit DB; binaries live in the data repo alongside markdown.
- Single-user MVP, AI-peer-augmented. AI-provenance fields mandatory on writes; staged-write discipline must extend to new attachment kinds.
- Annotorious-only for region annotation today (images). Non-image annotation is an open question for this research.

**Research Methodology:**

- Current web data (May 2026) with source verification on every critical claim
- Multi-source validation for library status, licenses, and security posture
- Confidence-level framework on uncertain data (especially around format-specific edge cases)
- Comprehensive technical coverage anchored in real repo state

**Scope Confirmed:** 2026-05-18

---

## Technology Stack Analysis

The host stack is pinned per `project-context.md` and is non-negotiable for this research (no language or framework change is on the table). What matters here is **which libraries within the existing stack** can handle PDFs, audio, video, transcripts, and GEDCOM, and which storage substrates are viable inside the "standard git only, no LFS" guardrail.

### Programming Languages

The codebase is locked to **TypeScript 5.x strict** across all four packages (`schema`, `core`, `server`, `web`). No `any`, no `// @ts-ignore`. New attachment-handling code lives in `core` (canonical-store writes), `server` (upload/serve routes, MCP tools), and `web` (React 19 + MUI 9). No additional runtime needed — Node.js LTS handles every server-side library surveyed below.

_Implications for non-image attachments:_

- Server-side text extraction must run in Node without a separate JVM, or the operational story breaks the "single-user, run `pnpm start`" simplicity. **JVM-dependent tooling (Apache Tika via node-tika / @shelf/tika-text-extract) is ruled out** for the local-first MVP — its node bridges require JDK 17 on the host, plus historically node-java required Python 2 to compile ([node-tika](https://github.com/ICIJ/node-tika)). Tika remains the gold standard for breadth (1,000+ file types) but is wrong-shape for this archive.
- _Source: [Apache Tika](https://github.com/apache/tika), [ICIJ/node-tika](https://github.com/ICIJ/node-tika)_

### Development Frameworks and Libraries

The libraries that actually matter for this research, by attachment kind:

**PDF rendering (web):**

- **`pdfjs-dist` 5.7.284 (May 2026)** — Mozilla's official PDF.js npm build; ~3M weekly downloads; used by 3,080 other npm projects. Canvas-based rendering; worker-script version must match library version exactly ([pdfjs-dist on npm](https://www.npmjs.com/package/pdfjs-dist)).
- **`react-pdf`** (Wojciech Maj) — React wrapper on `pdfjs-dist`; ~950K weekly downloads; provides `Document`, `Page`, `Outline`, `Thumbnail` components. Recommended over hand-rolling `pdfjs-dist` for a React 19 app ([react-pdf](https://github.com/wojtekmaj/react-pdf), [nutrient.io tutorial](https://www.nutrient.io/blog/how-to-build-a-reactjs-pdf-viewer-with-react-pdf/)).
- _Confidence: high._ Both packages are healthy, actively maintained, MIT/Apache-licensed, and fit the existing MUI 9 + React 19 stack without polyfills.

**PDF text extraction (server, for FTS):**

- **`unpdf`** — Modern actively-maintained alternative to `pdf-parse`; ~200K weekly downloads; edge-compatible (runs in Node, Deno, Bun, Cloudflare Workers); recommended migration target from `pdf-parse` ([unjs/unpdf](https://github.com/unjs/unpdf), [pkgpulse comparison](https://www.pkgpulse.com/blog/unpdf-vs-pdf-parse-vs-pdfjs-dist-pdf-parsing-extraction-nodejs-2026)).
- **`pdf-parse`** — 3.78M weekly downloads, last updated 6 months ago, Snyk lists no direct vulnerabilities but counts maintenance as "Healthy" rather than "Active" ([pdf-parse on npm](https://www.npmjs.com/package/pdf-parse), [Snyk advisory](https://security.snyk.io/package/npm/pdf-parse)).
- **`pdfjs-dist`** also runs server-side for text extraction (it's the same library) — but extracts ~50× slower than `unpdf` and ships ~10× the bundle. Use only if you also need the canvas render path on the server.
- _Recommendation for further evaluation:_ default to `unpdf` for FTS-feed text extraction. Both pdf-parse and unpdf wrap pdfjs-dist under the hood; unpdf is the cleaner modern API.
- _Confidence: high (library status); medium (performance claims — pkgpulse benchmark is third-party, verify with a fixture before committing)._

**Audio / video metadata:**

- **`fluent-ffmpeg`** + **`ffprobe`** — Mature Node wrapper over the ffmpeg/ffprobe binaries. Extracts duration, codec, bitrate, dimensions, stream metadata. Requires `ffmpeg` binary installed on the host — `Ffmpeg.setFfmpegPath()` / `Ffmpeg.setFfprobePath()` for explicit paths or `FFPROBE_PATH` env var ([fluent-ffmpeg](https://github.com/fluent-ffmpeg/node-fluent-ffmpeg), [npm page](https://www.npmjs.com/package/fluent-ffmpeg)).
- _Operational implication:_ ffmpeg becomes a system dependency. Acceptable for a single-developer-on-Mac local-first archive; document in setup. Skippable for v1 of audio/video support if metadata extraction is deferred.
- _Confidence: high._

**MIME / content-type sniffing:**

- **`file-type`** — magic-byte detection by binary signature (JPEG `FF D8 FF`, PNG `89 50 4E 47`, PDF `25 50 44 46`, etc.). Industry-standard for "trust the bytes, not the extension." Best-effort hint — does not guarantee the file is valid/non-malformed ([file-type on npm](https://www.npmjs.com/package/file-type), [Snyk examples](https://snyk.io/advisor/npm-package/file-type/example)).
- **`magic-bytes`** / **`mimetics`** — Alternatives; `file-type` has the largest install base and most format coverage.
- _Recommendation:_ adopt `file-type` for upload-time validation alongside the existing MIME allowlist in `upload-attachment.ts:37-46`. Content-sniffing matters when extension and Content-Type disagree (browser uploads with non-standard MIME, copy/paste from chat tools).
- _Confidence: high._

**PDF annotation (if in scope):**

- **`react-pdf-highlighter-plus`** — Open-source headless React PDF viewer + annotation library built on PDF.js. Supports text highlights, notes, drawings, image overlays, export ([demo](https://react-pdf-highlighter-plus-demo.vercel.app/)).
- **`pdfAnnotate`** — Server-side library to write annotations directly into PDF bytes (markup types: Text, FreeText, Highlight, Underline, Squiggly, StrikeOut, Stamp, Ink, etc.) ([highkite/pdfAnnotate](https://github.com/highkite/pdfAnnotate)).
- **PDF.js bare** — Can simulate highlights via HTML overlays but cannot embed/save them into the PDF without an annotation library on top ([PDF.js Express discussion](https://pdfjs.express/pdf-js-annotations)).
- **Annotorious** (currently used for image regions per project-context) — image-only; does not support PDFs. Extending to PDFs means a second annotation toolchain.
- _Confidence: high (library status). v1 scope decision deferred to Step 4._

**GEDCOM parsing:**

- The repo already ships a custom GEDCOM 5.5.1 parser at `packages/core/src/gedcom/parser-551.ts` (project-context calls out: do not replace with `parse-gedcom` or similar). The schema is explicitly a "GEDCOM-7-superset," so the alignment story for non-image OBJE records is **internal**, not library-dependent.
- _Library status (FYI):_ FamilySearch GEDCOM 7.0 specification published 2021; current version 7.0.18 ([gedcom.io spec](https://gedcom.io/specifications/FamilySearchGEDCOMv7.html)). FHISO ([fhiso.org](https://fhiso.org/2021/07/familysearch-gedcom-7/)) is the broader standards body; GEDCOM 7 introduced GEDZip for bundled multimedia and OBJE records reference external digital files, optionally grouped.

### Database and Storage Technologies

Three persistence substrates, all already chosen:

**SQLite via `better-sqlite3` 11.x with FTS5** — the derived index ([project-context.md](`{project-root}/_bmad-output/project-context.md`) tech-stack table). FTS5 is the textbook fit for extracted PDF text and transcript bodies. Storage impact of indexing PDF/transcript content is real but bounded (FTS5 indexes are typically 30–60% of the source text size, not the binary).

**Markdown frontmatter files in `data/`** — the canonical store. Schema lives in `packages/schema/`. New attachment kinds need new fields (per-format) or a new generic field shape (`attachments[]`) — schema-modeling exercise belongs in Step 4.

**Filesystem blobs in `data/attachments/`** — current layout is **flat** under `attachments/img/`. No subdirectories per format today. Extensions discussed: per-format subdirs (`attachments/{img,doc,audio,video,text,gedcom}/`), content-addressable (`attachments/<sha256-prefix>/<sha256>.<ext>`), or hierarchical-by-entity. Tradeoffs analyzed in Step 4.

### Development Tools and Platforms

Already pinned: pnpm 9, Vitest, ESLint + Prettier from root, no Turborepo, no Jest. **No CI in MVP.** Pre-commit hook optional via `lefthook` or `husky`. New attachment work fits the same workflow — no new tooling needed.

**System-level binaries** become a new install-time consideration:

- `ffmpeg` (for audio/video metadata) — system-installable via Homebrew on Mac, apt on Linux, scoop on Windows.
- No JVM — Tika excluded.

Document these in the setup story; do not silently add them.

### Cloud Infrastructure and Deployment

The deployment model is **local-first, single-user**:

- v0.5: web app over `localhost`, single-origin, no CORS.
- v1.0 secondary mode: Docker container; both stdio and streamable-http MCP transports.
- Two-repo split: public app code (`ancestry-manager/`) and private data (`ancestry-manager-data/`), runtime path via `.ancestry-manager.toml`.

This rules out cloud-object-store-as-primary attachment storage (S3, R2, GCS) for the MVP — the archive must be fully usable offline. **External object stores remain viable as a v2-era _supplementary_ backup target** (e.g., manifest-in-git, content-addressable blob in S3) but not as the canonical attachment substrate. Step 4 evaluates this further.

**Git binary tradeoffs:**

- LFS / submodules: **forbidden** per project-context.
- Files >100MB: pushing to GitHub is "strictly blocked"; repos "under 1GB recommended for optimal performance" ([devActivity GitHub limits](https://devactivity.com/posts/apps-tools/optimizing-github-storage-beyond-code-for-enhanced-git-repo-analytics/)).
- Large files that don't compress well and change entirely between versions are git's worst case — "full copy every time you commit changes" — multiple versions dramatically increase clone/checkout/fetch times ([Tyler Cipriani, "The future of large files in Git is Git"](https://tylercipriani.com/blog/2025/08/15/git-lfs/)).
- **Newer alternatives surveyed but ruled out** for ancestry-manager v0.5:
  - **Git Large Object Promisers** — merged into upstream git in 2025; server-side benefits similar to LFS, less user friction; still early and not deployment-ready for solo-dev on GitHub.com ([Cipriani 2025](https://tylercipriani.com/blog/2025/08/15/git-lfs/)).
  - **`git-sfs`** (Symbolic File Storage) — replaces large files with symlinks routed through `rclone` to S3/B2/etc; clever but adds infrastructure ([git-sfs intro](https://dev.to/redeyed/git-sfs-large-file-storage-without-the-lfs-server-5cco)).
  - **Partial clones** — reduce clone time but don't change the underlying storage shape.
- _Implication for this research:_ the canonical attachment substrate stays in-repo. Per-file size caps must keep binaries comfortably under git's discomfort zone. The natural ceiling per file: ~100MB upload cap on GitHub; ~25MB practical comfortable size for repeated cloning.

### Technology Adoption Trends

What's moving in the JavaScript/Node ecosystem (May 2026) relevant to this topic:

- **PDF.js remains the dominant browser-side PDF renderer** with no credible challenger. Forks and wrappers proliferate (react-pdf, EmbedPDF, react-pdf-highlighter-plus, PDF.js Express) but the underlying engine is the same.
- **`unpdf` is displacing `pdf-parse`** as the recommended modern API for server-side text extraction. The migration is API-shape-only (both wrap pdfjs-dist), so an early bet on `unpdf` avoids future churn.
- **Magic-byte content sniffing is becoming standard** for upload validation as MIME-type-from-Content-Type-header is increasingly untrustworthy. `file-type` is the load-bearing library; adoption is broad enough that not using it now looks like a security gap.
- **GEDCOM 7 + GEDZip** is the genealogy-standards direction. The archive's schema is already a GEDCOM-7-superset; OBJE-record-equivalent capability is a natural extension once the multi-kind attachment model lands.
- **Git is slowly building native large-file support** (large object promisers) — meaning the "no LFS" guardrail is well-aligned with where the ecosystem is headed, not against it.

---

_Sources cited in this section:_

- [pdfjs-dist on npm](https://www.npmjs.com/package/pdfjs-dist), [PDF.js home](https://mozilla.github.io/pdf.js/)
- [react-pdf](https://github.com/wojtekmaj/react-pdf), [react-pdf tutorial](https://www.nutrient.io/blog/how-to-build-a-reactjs-pdf-viewer-with-react-pdf/)
- [unpdf](https://github.com/unjs/unpdf), [pkgpulse 2026 PDF library comparison](https://www.pkgpulse.com/blog/unpdf-vs-pdf-parse-vs-pdfjs-dist-pdf-parsing-extraction-nodejs-2026)
- [pdf-parse on npm](https://www.npmjs.com/package/pdf-parse), [Snyk advisory](https://security.snyk.io/package/npm/pdf-parse)
- [Apache Tika](https://github.com/apache/tika), [ICIJ/node-tika](https://github.com/ICIJ/node-tika), [@shelf/tika-text-extract](https://www.npmjs.com/package/@shelf/tika-text-extract)
- [fluent-ffmpeg](https://github.com/fluent-ffmpeg/node-fluent-ffmpeg), [fluent-ffmpeg on npm](https://www.npmjs.com/package/fluent-ffmpeg)
- [file-type on npm](https://www.npmjs.com/package/file-type), [Snyk file-type examples](https://snyk.io/advisor/npm-package/file-type/example), [mimetics](https://www.npmjs.com/package/mimetics)
- [react-pdf-highlighter-plus demo](https://react-pdf-highlighter-plus-demo.vercel.app/), [highkite/pdfAnnotate](https://github.com/highkite/pdfAnnotate), [PDF.js Express annotations](https://pdfjs.express/pdf-js-annotations)
- [FamilySearch GEDCOM 7.0 spec](https://gedcom.io/specifications/FamilySearchGEDCOMv7.html), [FHISO + GEDCOM 7](https://fhiso.org/2021/07/familysearch-gedcom-7/)
- [Tyler Cipriani, "The future of large files in Git is Git"](https://tylercipriani.com/blog/2025/08/15/git-lfs/), [git-sfs intro](https://dev.to/redeyed/git-sfs-large-file-storage-without-the-lfs-server-5cco), [GitHub storage limits](https://devactivity.com/posts/apps-tools/optimizing-github-storage-beyond-code-for-enhanced-git-repo-analytics/)

---

## Integration Patterns Analysis

The system already has a coherent set of integration patterns — HTTP routes, MCP tools, staged-write pipeline, FTS index, GEDCOM round-trip. The question is which patterns absorb non-image attachments cleanly and which require expansion or a new sub-pattern.

### Upload API Design

**Current state:** `POST /api/upload_attachment` in `packages/server/src/routes/upload-attachment.ts` accepts multipart form data (Fastify's `@fastify/multipart` plugin), validates MIME against a tight allowlist (images + `application/pdf`), and writes to `attachments/img/<ULID-prefix>-<sanitized-filename>.<ext>`. The route header comment explicitly notes: *"NOT a staged write: binary bytes live outside the canonical-markdown + staging pipeline."*

**Pattern for non-image extension:**

- Keep the same `POST /api/upload_attachment` route — it's the right shape (multipart, idempotent by request_id, content-sniffed). What changes is the **MIME allowlist** (broader) and the **destination subdirectory** (chosen per detected kind).
- **Streaming, not buffering.** `@fastify/multipart` uses `@fastify/busboy` under the hood, which is a streaming parser that never buffers file content — essential for the 50MB+ video case the current code wasn't designed for ([@fastify/multipart](https://www.npmjs.com/package/@fastify/multipart), [Snyk Fastify upload guide](https://snyk.io/blog/node-js-file-uploads-with-fastify/)).
- **Default limits are conservative.** `@fastify/multipart` sets parts=1000 and fileSize=1,048,576 bytes (1MB) by default — both must be raised explicitly. Today's image-only path already does this implicitly; documenting per-kind caps is now load-bearing.
- **Field ordering matters.** Per the plugin docs, value fields (kind, target_entity, request_id) should be placed BEFORE the file field in the multipart body so they're accessible before the file stream is consumed.
- _Confidence: high._

### MCP Tool Surface

**Current state:** MCP write tools mirror HTTP operations (`upload_attachment`, `attach_portrait_to_person`, `create_source`, `update_artifact_metadata`). Each tool's args are JSON Schema 2020-12. Required AI-provenance fields (`model`, `version`, `prompt_template_id`) on every write tool — fail closed if absent.

**Pattern for non-image extension:** **MCP tools should NOT carry binary bytes.** This is the right architectural call and is now industry-validated:

- The **MCP File Uploads Working Group** ([modelcontextprotocol.io charter](https://modelcontextprotocol.io/community/file-uploads/charter)) explicitly defines the problem space: today servers resort to prose instructions for base64 strings or local paths, producing inconsistent UX. Proper file passing is an open spec question.
- **SEP-1306 — Binary Mode Elicitation for File Uploads** ([GitHub issue](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1306)) is the in-flight proposal to add multipart/form-data side-channel uploads with MCP authorization tokens. **Not yet stable** as of May 2026.
- The pragmatic 2026 pattern ([Future Search blog](https://futuresearch.ai/blog/mcp-large-dataset-upload/)): "tools work through the context window, but large datasets shouldn't live there—instead use a side channel such as local file reads, presigned URLs, or URL fetching to move data to the server, and pass a lightweight reference through the protocol."

**Implication for ancestry-manager:** keep the existing two-step pattern. Step 1 is the HTTP `upload_attachment` route (binary side channel). Step 2 is the MCP tool that **references the resulting `attachment_id`** in its args (e.g., a new `attach_source_document(source_id, attachment_id)` or generic `attach_to_entity(target_entity, attachment_id, kind, role)`). The MCP tool itself never sees the bytes — only the ID. This is robust against SEP-1306 evolution because the canonical reference path stays internal.

- _Confidence: high — pattern is industry-aligned and already partially in place._

### Staged-Write Pipeline Integration

**Current state:** `upload_attachment` is intentionally **outside** the staged-write pipeline. The route comment at `packages/server/src/routes/upload-attachment.ts:13-34` documents the choice: binary bytes don't fit the canonical-markdown+staging discipline well. However, **downstream operations that bind a binary to an entity** (e.g., `attach_portrait_to_person`, `update_artifact_metadata`) DO go through staging.

This split creates the orphan-attachment risk already flagged in `deferred-work.md:5-12`: if the chained operation fails after upload, the binary lives on disk with no referencing entity.

**Pattern for non-image extension:** preserve the split; tighten the discipline.

- Continue: **upload writes binaries directly** (not staged); **entity-binding writes are staged** (go through `withTransaction` and the bulk-approve queue).
- **`_batch_id` chaining is the right answer to orphan risk** (also already deferred per `deferred-work.md:12`). Upload returns the new `attachment_id` + a batch_id; subsequent `attach_*` staged-write claims that batch_id, so the review queue groups the binary write with the entity-binding write. Approval applies the binding; rejection deletes the orphaned binary.
- _Confidence: high. The fix is already understood in the codebase as deferred work; this research validates the direction._

### Data Formats and Standards

**JSON / JSON Schema 2020-12:** every entity, every API request/response, every MCP tool arg uses JSON. Ajv-based validation. No envelopes around success responses (`project-context.md` rules). Adding new attachment kinds means new schema definitions in `packages/schema/spec/json-schema/`, each validated through the same path.

**Markdown frontmatter (YAML):** the canonical store format. Schema fields use `snake_case` at every data boundary. New attachment fields (whether `attachments[]` array or per-kind path fields) live in entity frontmatter, validated against the JSON schema on every write through `core/withTransaction()`.

**GEDCOM 7 OBJE alignment** ([gedcom.io spec](https://gedcom.io/specifications/FamilySearchGEDCOMv7.html)): a GEDCOM 7 OBJE (multimedia object) record references one or more external digital files, with grouped files pertaining to the same context (sound clip + photo of the same event). The ancestry-manager schema is a GEDCOM-7-superset; **whatever attachment-modeling pattern we adopt must round-trip cleanly through OBJE**:

- A first-class `Attachment` entity per binary → natural map to OBJE record.
- A generic `attachments[]` array per entity → maps to multiple OBJE records grouped under the parent.
- Per-format scalar fields (`pdf_local_path`, `transcript_local_path`) → harder; would require GEDCOM exporter to invent OBJE records on-the-fly during export. Possible but uglier.

This is a Step 4 decision but the integration constraint is fixed here.

**GEDZip:** GEDCOM 7 introduced GEDZip — a zip-bundled GEDCOM + multimedia for portable export/import. Aligns naturally with content-addressable on-disk layout.

- _Confidence: high (standards facts); medium (best mapping pattern — depends on Step 4 outcome)._

### System Interoperability Approaches

**Web ↔ Server:** `POST /api/*` over `localhost`, single-origin, no CORS. New attachment-serving routes follow the same shape: `GET /api/serve_attachment/:attachment_id` (already exists or to be added per the upload route's intent), `Content-Type` set from the persisted MIME, `Content-Disposition` for downloads. PDF.js/`<video>`/`<audio>` consume the served bytes directly.

**Server ↔ MCP client (Claude Desktop):** stdio + streamable-http transports, identical tool semantics. Binary not in tool args (per the MCP pattern decision above).

**Server ↔ git data repo:** every write through `core/withTransaction()` + structured git commit. Binary writes commit alongside the markdown changes they relate to, with the `request_id`, `batch_id`, `provenance`, and `reasoning` fields in the commit message (`project-context.md` Critical Rule 5 — atomic commits at the logical-operation boundary). No special case for binary-only commits — they're plain `git add` + commit, same shape.

**Server ↔ Path B (Ancestry.com browser extraction):** browser-mediated extraction pipeline currently produces image screenshots + structured data. Extension path is straightforward: PDF "save as" of an Ancestry record page would arrive at the same `upload_attachment` route, now accepting PDF correctly downstream.

### FTS / Indexing Integration

**Current state:** SQLite `better-sqlite3` 11.x with FTS5 enabled. The derived index covers entity frontmatter + body. FTS5 builds an inverted index from token → row references; supports boolean + phrase queries; BM25 ranking via `bm25()` ([SQLite FTS5 guide](https://thelinuxcode.com/sqlite-full-text-search-fts5-in-practice-fast-search-ranking-and-real-world-patterns/), [blog.sqlite.ai](https://blog.sqlite.ai/fts5-sqlite-text-search-extension)).

**Pattern for non-image extension:**

- **Extracted text from PDFs and transcripts goes into an FTS5 virtual table** alongside (or as part of) the existing index. Add an `attachment_text` virtual table keyed by `attachment_id`, columns `(content, kind, language)`, populated at upload time (or async-queued for large PDFs).
- Index size estimate: FTS5 indexes are typically 30–60% of the source text size. A 5MB PDF with 500KB of extracted text adds ~250KB to the index — bounded.
- **Audio/video:** no automatic transcription in scope. If a user provides a transcript (separate text upload), that gets indexed. Whisper-class auto-transcription is a v2 question.
- **Binary content itself never gets FTS-indexed.** Only extracted text or user-provided transcript text.
- _Confidence: high._

### Microservices / Process Integration

This is a single-process Fastify server — no microservices, no service mesh, no message broker. The "integration" inside the server boundary is between modules (`core`, `server`, `web` via HTTP). Non-image attachment work doesn't change this.

**One process boundary to call out:** `ffmpeg`/`ffprobe` (if adopted for audio/video metadata) and any text-extraction binary (if Tika is ever reconsidered) are **external processes** spawned per request. Standard child-process discipline applies: timeout, output-size limits, sanitize args. `fluent-ffmpeg` wraps this correctly but the operational risk (CPU spike on a multi-GB video probe) needs explicit timeouts at the route layer.

### Event-Driven Integration

The system has no message bus, no event-driven architecture, and shouldn't acquire one for this. The closest pattern is:

- **`processed_requests` SQLite table** for idempotency keying — every write checks the `request_id` to no-op duplicates. Non-image upload + attach inherits this directly; no new mechanism needed.
- **Git commits ARE the event log** (`project-context.md` Critical Rule 10). Audit queries run via `git log`. Adding attachment kinds doesn't change this; commit messages just get richer.

### Integration Security Patterns

**Authn/Authz:** none in MVP (single-user, localhost). Not changed by this research.

**Content-type validation:** the load-bearing security pattern for non-image attachments. Current `upload-attachment.ts:37-46` MIME allowlist trusts the browser's declared `Content-Type` header. Adding `file-type` magic-byte sniffing closes the spoofing gap. **Recommended:** sniff first, fall back to declared MIME only as a tie-breaker, hard-reject on mismatch.

**Size caps:** must be per-kind. PDFs ~25MB practical, ~100MB hard. Audio ~50MB. Video ~200MB (with explicit acknowledgement that ~200MB will inflate the git repo significantly). Plain-text transcripts ~5MB. GEDCOM files ~25MB. These numbers are starting points; Step 4 will refine.

**Path traversal:** `update-artifact-metadata.ts:549-562` already enforces basename-only, no slashes/backslashes, ≤255 chars. Same pattern carries over to new attachment kinds — defense doesn't change.

**Encryption:** plain bytes at rest in the private data repo (`ancestry-manager-data/`). Encryption is a v1.0 "encrypted backup with restore-test" concern, not a v0.5 attachment-storage concern.

---

_Sources cited in this section:_

- [@fastify/multipart on npm](https://www.npmjs.com/package/@fastify/multipart), [fastify/fastify-multipart](https://github.com/fastify/fastify-multipart), [Snyk Fastify file upload guide](https://snyk.io/blog/node-js-file-uploads-with-fastify/)
- [SQLite FTS5 in practice](https://thelinuxcode.com/sqlite-full-text-search-fts5-in-practice-fast-search-ranking-and-real-world-patterns/), [blog.sqlite.ai FTS5 extension](https://blog.sqlite.ai/fts5-sqlite-text-search-extension)
- [MCP File Uploads Working Group charter](https://modelcontextprotocol.io/community/file-uploads/charter), [SEP-1306: Binary Mode Elicitation](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1306), [MCP large-dataset upload patterns](https://futuresearch.ai/blog/mcp-large-dataset-upload/)
- [FamilySearch GEDCOM 7.0 spec — OBJE record](https://gedcom.io/specifications/FamilySearchGEDCOMv7.html)

---

## Architectural Patterns and Design

This is the load-bearing section. The two architectural decisions that shape every other dimension are **how attachments are modeled in the schema** and **how they're laid out on disk**. Everything else (validation, indexing, UI, migration) follows from those.

### Schema Modeling — Three Candidate Patterns

The current schema models attachments as scalar fields embedded in their owning entity:

- `Source.image_local_path` + `Source.external_image_url` (mutually exclusive)
- `Artifact.attachment_id` (basename of an image in `attachments/img/`)
- `Person.portrait_attachment_id` (same shape, restricted to portrait roles)

Extending this pattern across PDFs, audio, video, transcripts, and GEDCOM yields three candidate architectures:

#### Option A — Per-format scalar fields per entity

Add `Source.pdf_local_path`, `Source.audio_local_path`, `Source.video_local_path`, `Source.transcript_local_path`, etc. Mirror across Artifact, Person, Event.

- **Pros:** explicit, easy to validate per-field, no migration effort for the existing image fields.
- **Cons:** schema explodes linearly with formats × entities. Each new format requires a schema migration. No clean way to reference the same attachment from multiple entities (same parish-register scan supporting both a baptism Source and a marriage Source becomes two physical copies). GEDCOM-7 OBJE round-trip is ugly — the exporter must invent OBJE records from scattered fields; the importer must guess which scalar field a given OBJE belongs to.
- **Verdict:** REJECTED. Doesn't scale; doesn't round-trip; doesn't fit many-to-many genealogical reality.

#### Option B — Generic `attachments[]` array embedded per entity

Each entity gains an `attachments[]` array of `{kind, mime, local_path, sha256, role, caption?}` objects. Same array shape on Source, Artifact, Person, Event.

- **Pros:** schema doesn't explode by format. One field shape covers all kinds. Easier than Option A. Validates cleanly.
- **Cons:** still entity-scoped — a scan referenced by multiple entities is still duplicated unless we add a `local_path` lookup convention. Versioning the attachment's *metadata* (role, caption, accession info) is messy since it lives inside the parent's frontmatter rather than its own row. AI-provenance, surety, and staged-write history for the attachment itself become awkward (provenance lives on the parent's write, not the attachment's). GEDCOM-7 OBJE round-trip is improved over Option A (1 OBJE per array element grouped under the parent) but groupings across entities still require fabricating OBJEs.
- **Verdict:** VIABLE but doesn't fully resolve the many-to-many or independent-history problems.

#### Option C — First-class `Attachment` entity (recommended)

Introduce a top-level `Attachment` entity with its own ULID (`A-<26>` per the existing `<TYPE>-<ULID>` convention from `project-context.md` Critical Rule 3). Sources/Artifacts/Persons/Events reference Attachments by ID, optionally with a per-reference role/caption. Each Attachment carries `kind`, `mime`, `local_path`, `sha256`, `size`, ingest metadata, optional `transcript_text`, GEDCOM-7 OBJE mapping fields.

- **Pros:**
  - **Many-to-many naturally.** One parish register scan, referenced by 14 baptism Sources, lives on disk once. The reference-count is queryable from the SQLite index.
  - **Independent history per attachment.** Staging writes, AI-provenance, surety, git commits all attach to the Attachment row itself, not to the parent — so editing a transcript revision doesn't churn every parent's frontmatter.
  - **Clean GEDCOM-7 OBJE round-trip.** 1 Attachment ↔ 1 OBJE record. Grouping flows through cross-entity references, not invented at export time.
  - **Aligns with industry pattern.** 2026 schema-modeling guidance: many-to-many relationships use a bridge/first-class entity ([WegWorks AEP schema relationships](https://www.wegworks.com/blog/adobe-experience-platform/aep-schema-relationships-guide/)); first-class entities enable efficient traversal across interconnected data ([PuppyGraph schema relationships](https://www.puppygraph.com/blog/schema-relationship)).
  - **Auditable through `git log`.** Attachment-as-entity means file moves/renames/superseded versions show up in the git history the same way Person/Source revisions do — preserves `project-context.md` Critical Rule 10 ("plain-text + git IS the audit trail").
- **Cons:**
  - **Two-step write.** Creating a Source with a scan now stages two writes: `create_attachment` + `create_source` (or `update_source` to bind). The `_batch_id` chaining work already deferred (`deferred-work.md:5`, `:12`) is exactly the mechanism needed.
  - **Migration of existing image references.** Existing `image_local_path`, `attachment_id`, `portrait_attachment_id` fields must migrate to `Attachment` IDs. Forward-only migration script per `project-context.md` testing rules.
  - **Slight indirection** when reading a Source's primary scan — frontend joins Source → Attachment.

- **Verdict: RECOMMEND Option C.** The migration cost is real but bounded (~1 migration script + UI updates). The many-to-many and OBJE round-trip benefits compound across every future genealogy-research feature. The independent-history property unlocks AI-staged transcript revisions cleanly — which is the AI-peer story the project is built around.

### On-Disk Layout — Four Candidates

The canonical store is the data repo's `attachments/` tree. Current state: flat `attachments/img/` with `<ULID-prefix>-<sanitized-filename>.<ext>` files.

#### Layout A — Per-format subdirs (recommended)

```
attachments/
  img/      jpg, png, heic, tiff
  doc/      pdf
  audio/    mp3, wav, m4a, ogg
  video/    mp4, webm, mov
  text/     txt, md, srt
  gedcom/   ged, gedcom, gdz (GEDZip)
  bin/      generic binary fallback
```

- **Pros:** human-readable at the filesystem level (NFR8: archive readable in a text editor without ancestry_manager installed). `find attachments/doc -name "*.pdf"` works. Aligns with the existing `attachments/img/` convention — no churn on what's already there. Per-kind operational tooling (e.g., a future "PDF text re-extract" script) targets a clean subdir.
- **Cons:** doesn't dedupe identical files (storage cost). Edge case: file with bytes that don't match any known kind goes to `bin/` — fine.
- **Verdict: RECOMMEND.** Simplicity + human-readability win in a single-user archive.

#### Layout B — Content-addressable (`attachments/<sha256-prefix>/<sha256>.<ext>`)

- **Pros:** built-in deduplication; immutable filenames; integrity baked in ([Wikipedia CAS](https://en.wikipedia.org/wiki/Content-addressable_storage)). Used by git itself for blobs, Perkeep for personal archives ([Perkeep, Grokipedia CAS](https://grokipedia.com/page/Content-addressable_storage)), XET for large-file transfer ([draft-denis-xet-03](https://datatracker.ietf.org/doc/draft-denis-xet/03/)).
- **Cons:** hostile to human inspection. A user opening `data/attachments/a1/a1b2c3d4...e5f6.pdf` has no idea what it is. Breaks the NFR8 promise. Dedup is a "nice to have" not a "load-bearing" property for a single-user archive measured in hundreds-of-files, not millions.
- **Verdict: REJECTED for canonical layout, but DO store `sha256` in Attachment frontmatter** for integrity verification and future dedup-detection tooling. Belt + suspenders: human-readable names + hash audit trail.

#### Layout C — Hierarchical by parent entity (`attachments/source/S-<id>/...`)

- **Pros:** find-related-files is `ls`. Discoverability per-Source is excellent.
- **Cons:** ties an Attachment to one parent — directly contradicts the many-to-many benefit of Option C above. If an Attachment moves to a different primary parent, the file moves on disk → noisy git history. Doesn't combine cleanly with first-class Attachment entities.
- **Verdict: REJECTED.** Worth keeping as a *symlink-based view* (e.g., a per-entity `attachments/by-entity/source/S-<id>/` of symlinks pointing into the canonical per-format tree) if discoverability matters later, but not as the canonical layout.

#### Layout D — Flat (current `attachments/img/` flat structure extended to all kinds)

- **Pros:** zero migration of existing files. Minimal change.
- **Cons:** ~1000 PDFs and ~1000 audio files and ~1000 images in one directory rapidly becomes hostile to both filesystem performance and humans. Doesn't scale.
- **Verdict: REJECTED.**

**Final layout recommendation:** Layout A (per-format subdirs) for the canonical tree, with `sha256` recorded in every Attachment's frontmatter as integrity metadata. If user demand for entity-grouped discoverability emerges later, add the symlink-view (Layout C-as-view) without disturbing the canonical.

### Backwards Compatibility and Migration Strategy

The existing image-attachment fields (`image_local_path`, `external_image_url`, `attachment_id`, `portrait_attachment_id`) must keep working until migration completes. Forward-only migration per `project-context.md` testing rules.

**Migration shape:**

1. **Schema migration 1** — add the new `Attachment` entity schema; add `attachments[]` reference array to Source/Artifact/Person/Event (refs only — `[{attachment_id, role?, caption?}]`); leave existing image fields in place as deprecated.
2. **Data migration** — for every existing `image_local_path` / `attachment_id` / `portrait_attachment_id`, create an `Attachment` entity, populate its `local_path`/`mime`/`sha256`/`size`, add a reference to the new array on the parent. Idempotent (re-runnable on `schema_version` bump).
3. **Reader compatibility window** — readers (web frontend, MCP serializers) prefer the new `attachments[]` reference when present, fall back to legacy fields when absent.
4. **Schema migration 2 (later, post-MVP)** — remove the deprecated fields once the migration has run everywhere. Document the cutoff date.

Migration scripts live in `packages/core/src/migrations/` per `project-context.md` Code Quality rules. Tests use real ephemeral git repos per the testing rules.

### Validation Architecture

Three layers, top-to-bottom:

1. **Upload-time content sniffing.** `file-type` library identifies the binary by magic bytes. If declared `Content-Type` mismatches the sniffed type, hard-reject. The current allowlist trusts the header alone — this layer is new.
2. **Per-kind MIME allowlist.** Centralized in `core` (not hardcoded in route or modal). Source-of-truth: a `KIND_RULES` table mapping `kind` → `{allowed_mimes[], max_size_bytes, file_extensions[]}`. Both server and web import this same table for symmetry.
3. **JSON Schema validation on entity write.** Existing Ajv path. The `Attachment` schema enforces `kind`, `mime`, `size`, `sha256`, `local_path` (path-traversal-safe basename + relative subdir).

**Starting per-kind caps** (refinable per usage data):

| Kind | Practical cap | Hard cap | Rationale |
|---|---|---|---|
| `img` | 25 MB | 50 MB | Existing portrait cap is 25MB; raise hard cap to absorb HEIC/TIFF large scans |
| `doc` (PDF) | 25 MB | 100 MB | Multi-page scans; OBJE-typical |
| `audio` | 50 MB | 200 MB | ~50min mp3 at 128kbps ≈ 45MB |
| `video` | 200 MB | 500 MB | Family oral-history clips; flag total-repo growth |
| `text` | 5 MB | 25 MB | Transcripts; OCR output |
| `gedcom` | 25 MB | 100 MB | Full-tree exports |
| `bin` | 25 MB | 100 MB | Conservative default |

The "practical" column is the soft warning ceiling shown to users on upload. The "hard" column is the route's explicit reject threshold.

### Git Binary Tradeoffs (Deep)

The `attachments/` tree is committed alongside markdown. The git-binary-handling guardrails:

- **Per-file ceiling:** ~25MB comfortable, ~100MB hard. GitHub blocks pushes >100MB outright ([devActivity](https://devactivity.com/posts/apps-tools/optimizing-github-storage-beyond-code-for-enhanced-git-repo-analytics/)). Even private remotes choke at scale on >100MB binary files.
- **Total repo growth:** keep the data repo under 1 GB for "optimal performance" per GitHub guidance. Modern git copes with multi-GB repos but clone/fetch times degrade. A single-user archive with ~500 PDFs at 5MB each + 100 photos at 5MB each = 3GB — already in degradation territory. **Mitigation: opportunistic dedup detection** (run a periodic `find` keyed by `sha256` in Attachment metadata; flag duplicates in the UI; let the user merge references). Not automatic; review-gated like everything else AI-touched.
- **Binary diffs are useless.** Each version of a binary stores in full. Treat binaries as write-once for git's sake — don't "tidy" or re-encode binaries in-place; new version = new Attachment entity referencing a new file.
- **External object stores remain the future.** `git-sfs` ([dev.to](https://dev.to/redeyed/git-sfs-large-file-storage-without-the-lfs-server-5cco)), Git Large Object Promisers ([Tyler Cipriani](https://tylercipriani.com/blog/2025/08/15/git-lfs/)) — both promising, both off-table for v0.5. If the data repo grows past ~5GB, revisit; the `Attachment.local_path` field abstracts the binary location, so a future move to an external store is a migration, not a redesign.
- **LFS forbidden** per `project-context.md` Development Workflow rule. Not revisited.

### Annotation Pipeline Scope (v1 Decision)

**Current state:** Annotorious on images only (`@annotorious/react@^3.x` per `project-context.md` Critical Implementation Rule "Region annotation: Annotorious only. No custom Canvas.").

**Non-image annotation options:**

- **PDF annotation:** `react-pdf-highlighter-plus` ([demo](https://react-pdf-highlighter-plus-demo.vercel.app/)) is the strongest open-source choice. Built on PDF.js. Supports text highlights, notes, drawings, image overlays.
- **Audio/video annotation:** timeline-region annotations are a fundamentally different toolset (wavesurfer.js, peaks.js). No mature React-friendly cross-format tool exists.
- **Transcript annotation:** text selection + comment overlay (the same shape as inline document review).

**Recommendation: v1 = viewers only, no annotation; v2 = PDF annotation.**

- v1 scope (the first epic that ships non-image attachments): view PDF in `react-pdf`, play audio/video via HTML5 `<audio>`/`<video>`, render transcript text inline. No annotation overlay on any non-image format.
- v2 scope (a follow-up epic, post-magic-moment): add `react-pdf-highlighter-plus` for PDF page+region annotations. This is parallel-with-Annotorious, not replacing it — image annotation stays on Annotorious.
- v3+ (deferred indefinitely): audio/video timeline annotation. Not in scope until there's evidence of user demand.

This decision keeps the v1 surface tractable while making a clear path for richer annotation later.

### Orphan / Cleanup Discipline

`deferred-work.md:5-12` already names two orphan risks:

- Chained upload + entity-binding stage fails after upload; binary lives on disk with no referencing entity.
- AbortController missing on `uploadAttachment`; modal close mid-upload leaves an orphan.

**Architecture-level discipline for non-image extension:**

1. **`_batch_id` chaining**, as deferred. Upload returns `{attachment_id, batch_id}`; the subsequent `create_attachment` / `attach_to_entity` staged write uses the same `batch_id`. Bulk-approve groups them. Rejection of any item in the batch triggers deletion of the orphaned binary file.
2. **Garbage-collection sweep** as a maintenance command. `find_unreferenced_attachments` walks `attachments/`, checks each file's `sha256` is referenced by some `Attachment` entity, reports orphans, deletes on explicit user confirmation. Not automatic — human-in-the-loop, same discipline as bulk-reject.
3. **AbortController on web uploads** (the existing AbortController gap is independent of this research but should land in the same epic).

### Data Architecture Patterns

The data architecture extends the existing pattern:

- **Canonical store:** plain-text markdown + YAML frontmatter per entity, including the new `Attachment` entity type. Binaries in `attachments/<kind>/`.
- **Derived SQLite index:** existing `entities` and `staged_writes` tables; ADD an `attachments` table for the new entity type (mirror of frontmatter for fast queries) and an `attachment_text` FTS5 virtual table for extracted text.
- **Cross-references:** parent entities reference Attachments via `attachments[]` array of `{attachment_id, role?, caption?}`. SQLite materializes this as an `entity_attachments` join table for fast reverse lookups ("which Sources reference Attachment A-xxx?").
- **No envelope around responses** per `project-context.md` framework rules.

### Deployment and Operations Architecture

The single-user, single-process Fastify model doesn't change. Operational additions:

- **`ffmpeg`/`ffprobe` binaries** become a documented dev-machine dependency. Setup instructions list them alongside Node/pnpm. Skippable if audio/video metadata-extraction is deferred past v1.
- **Repo size monitoring** becomes a documented user concern. A simple `du -sh data/` check + a "data repo size" indicator on the operator dashboard (post-MVP) keeps the user aware.
- **Backup strategy** — already a v1.0 concern. The encrypted-backup + restore-test work in v1.0 scope must explicitly handle the `attachments/` tree, not just markdown. Out of scope for this research but worth flagging.

---

_Sources cited in this section:_

- [WegWorks — AEP schema relationships guide (2026)](https://www.wegworks.com/blog/adobe-experience-platform/aep-schema-relationships-guide/), [PuppyGraph — Schema Relationships: Types & Examples](https://www.puppygraph.com/blog/schema-relationship)
- [Wikipedia — Content-addressable storage](https://en.wikipedia.org/wiki/Content-addressable_storage), [Grokipedia — Content-addressable storage](https://grokipedia.com/page/Content-addressable_storage), [draft-denis-xet-03](https://datatracker.ietf.org/doc/draft-denis-xet/03/)
- [Tyler Cipriani — The future of large files in Git](https://tylercipriani.com/blog/2025/08/15/git-lfs/), [git-sfs intro](https://dev.to/redeyed/git-sfs-large-file-storage-without-the-lfs-server-5cco), [GitHub storage limits guidance](https://devactivity.com/posts/apps-tools/optimizing-github-storage-beyond-code-for-enhanced-git-repo-analytics/)
- [react-pdf-highlighter-plus demo](https://react-pdf-highlighter-plus-demo.vercel.app/)

---

## Implementation Approaches and Technology Adoption

This section translates the architectural decisions of Step 4 into a concrete implementation shape — schema sketches, package-by-package code changes, phased rollout, testing strategy, migration, and risk register. The intent is that a follow-on `bmad-create-architecture` (formalize the decision) or `bmad-create-epics-and-stories` (carve into work units) starts from this scaffold rather than from a blank page.

### Phased Adoption Strategy

Big-bang is wrong for this — the migration cost compounds and the AI-peer staging discipline must stay intact through every step. **Three phases, each shippable independently.**

#### Phase 1 — Foundation (single epic)

Lands the `Attachment` entity and the storage substrate. **No user-visible UI changes** beyond Source upload now actually accepting PDFs.

- New `Attachment` entity schema + JSON Schema 2020-12 spec.
- New `attachments/<kind>/` subdirectories created on first write.
- `upload-attachment.ts` route: add `file-type` magic-byte sniff, broaden MIME allowlist per `KIND_RULES`, route writes to the correct subdir.
- New `create_attachment` server operation + MCP tool (synchronous from the upload route's perspective).
- New `attach_to_entity(target_entity, attachment_id, role?, caption?)` operation + MCP tool, staged-write disciplined.
- `_batch_id` chaining wired between upload and `attach_to_entity` (closes the orphan risk in `deferred-work.md:5,12`).
- Migration script 1: existing `image_local_path` / `attachment_id` / `portrait_attachment_id` rewritten to `attachments[]` references. Legacy fields kept (deprecated) so readers stay backward-compatible.
- Schema bump on Source, Artifact, Person, Event with the new `attachments[]` array.
- Web SourceUploadModal: PDF MIME now accepted; preview is "file icon + filename" (no PDF rendering yet — Phase 2).

**Acceptance:** existing-image workflows continue to work. A PDF can be uploaded and attached to a Source without orphaning. GEDCOM round-trip preserves all attachments via OBJE.

#### Phase 2 — Preview + non-image kinds (second epic)

Lands the user-visible preview path and audio/video/transcript support.

- Web: `react-pdf` integration for PDF preview inside SourceUploadModal and entity-detail views.
- Web: HTML5 `<audio>` and `<video>` rendering for audio/video attachments.
- Web: inline transcript text rendering.
- Server: `unpdf` integrated for PDF text extraction at upload time (or on-demand if extraction is slow).
- `attachment_text` FTS5 virtual table populated with extracted PDF text + user-supplied transcript text.
- `fluent-ffmpeg` integrated (optional, gated by `ffprobe` availability) for audio/video metadata extraction — duration, codec, bitrate captured in Attachment frontmatter.
- ArtifactUploadModal accepts non-image attachments (drops the image-only restriction).
- New PhotoUploadModal kept image-only (it's specifically for Person portraits).

**Acceptance:** uploading a PDF, MP3, MP4, or transcript surfaces a preview in the entity detail view. FTS search hits PDF and transcript content.

#### Phase 3 — GEDCOM + maintenance (third epic)

- GEDCOM import: OBJE records become Attachment entities; groupings into the right parent entities via the existing GEDCOM-7 mapping.
- GEDCOM export: every Attachment + reference round-trips out as OBJE.
- GEDZip import/export support (`.gdz` files) — bundle the data repo's relevant `attachments/` tree into a portable archive.
- `find_unreferenced_attachments` maintenance command (human-gated orphan GC).
- Repo-size indicator in the operator dashboard (post-MVP if dashboard ships later).
- Opportunistic dedup-detection tool (audit-only, surfaces dupes by `sha256`, lets user merge references).

**Acceptance:** GEDCOM round-trip preserves multi-format attachments. Maintenance tooling lets the user clean up orphans and detect dupes.

#### Deferred to v2 (not in scope for this rollout)

- PDF annotations via `react-pdf-highlighter-plus`.
- Audio/video timeline annotation (separate toolset entirely).
- Auto-transcription (Whisper-class) — wait for clear user demand.
- External object store with manifest-in-git — revisit if repo passes 5 GB.

### Technology Stack Recommendations (Final)

Locked in after Steps 2-4 + this benchmark search:

| Concern | Choice | Rationale |
|---|---|---|
| PDF preview (web) | `react-pdf` (wraps `pdfjs-dist`) | React 19 idiomatic; ~950K wk dl; worker setup well-documented |
| PDF text extraction (server) | `unpdf` | Modern, serverless-first, no canvas native deps; supersedes `pdf-parse` ([pkgpulse 2026 comparison](https://www.pkgpulse.com/blog/unpdf-vs-pdf-parse-vs-pdfjs-dist-pdf-parsing-extraction-nodejs-2026), [Chudi.dev case study](https://chudi.dev/blog/serverless-pdf-processing-unpdf-vs-pdfparse)) |
| Audio/video metadata | `fluent-ffmpeg` + ffprobe | Mature wrapper; requires `ffmpeg` host install; document in setup |
| MIME magic-byte sniff | `file-type` | Industry standard; largest install base; covers all kinds in scope |
| Annotation (v2) | `react-pdf-highlighter-plus` | Open-source; PDF.js-based; parallel to Annotorious |
| FTS over attachment text | SQLite FTS5 (existing) | Already in stack; `attachment_text` virtual table |
| Storage substrate | git data repo + `attachments/<kind>/` | Aligns with project-context "no LFS"; bounded per-kind size caps |

Apache Tika and node-tika **explicitly rejected** (JVM dependency breaks local-first single-developer story).

### Development Workflows and Tooling

No tooling changes. Continue with:

- pnpm 9 workspaces, Vitest, ESLint + Prettier from root.
- No CI in MVP (`project-context.md` workflow rule). Local `pnpm test` + `pnpm build` is the gate.
- Branch-and-commit pattern unchanged. Atomic commits at logical-operation boundary (`project-context.md` Critical Rule 5).
- Schema migrations live in `packages/core/src/migrations/` per existing convention.

**One new operational dependency:** `ffmpeg` binary on the developer machine. Document in README setup section alongside Node and pnpm requirements. Skippable for Phase 1 (no audio/video yet); becomes load-bearing in Phase 2.

### Testing and Quality Assurance

Builds on existing patterns. `project-context.md` testing rules: **real ephemeral git repos, no mocks**.

**Per package:**

- **`schema` package** — JSON Schema validation tests for `Attachment` entity, `attachments[]` reference array, `KIND_RULES` consistency between server and web. Round-trip tests: serialize Attachment frontmatter, parse back, validate.
- **`core` package** — real ephemeral git repo + temp `attachments/` directory. Test cases:
  - Upload + `attach_to_entity` succeed → both staging files written, batch_id linked, approve commits canonical entity + binary.
  - Upload succeeds + `attach_to_entity` fails → batch-reject deletes the orphaned binary file.
  - Migration: pre-existing entity with `image_local_path` rewrites correctly to `attachments[]` reference.
  - `find_unreferenced_attachments` correctly flags orphans, skips referenced files.
- **`server` package** — Fastify `inject()` for routes (no real network):
  - `POST /api/upload_attachment` with each kind in scope; assert magic-byte sniff rejects spoofed MIME.
  - Per-kind size cap rejection at the route layer.
  - `attach_to_entity` MCP tool args validation: provenance fields required, `attachment_id` must exist, target entity must be writable.
  - `GET /api/serve_attachment/:id` returns the correct binary with the correct `Content-Type`.
- **`web` package** — Vitest + React Testing Library:
  - SourceUploadModal accepts PDF, rejects executable.
  - `react-pdf` rendering smoke test (mock the worker; assert document loads).
  - Migration UI smoothness — existing image displays continue to work post-Phase-1.

**Fixture discipline** (`project-context.md` testing rule): no real ancestor data. Use synthetic ancestors + a small library of public-domain PDFs (e.g., a Project Gutenberg sample, a multi-page-scan public-domain map) for PDF tests. Audio/video fixtures: silent 1-second WAV, single-frame MP4 — keep test fixtures tiny.

### Deployment and Operations Practices

Local-first single-process Fastify, identical to current. No new deployment surface.

**Operational additions:**

- README updates documenting `ffmpeg` install (Mac: `brew install ffmpeg`; Linux: `apt install ffmpeg`; Windows: scoop/chocolatey or skip).
- Operator dashboard (post-MVP) gains a "data repo size" indicator with thresholds: green <500MB, yellow 500MB-2GB, red >2GB.
- `du -sh data/` documented as the quick-check command.
- Periodic (manual) `find_unreferenced_attachments` and dedup-detection runs documented in `docs/operations/`.

**No new dependencies on:** cloud storage, message queues, observability vendors, secret stores. Per `project-context.md` Critical Rule 9 (no telemetry, ever). Pino logs to stdout.

### Team Organization and Skill Requirements

Single-developer project. Skills already present (TypeScript, Fastify, React, SQLite, git). **No new skill investment required** for Phase 1 — schema modeling and upload-route extension are familiar territory.

**Phase 2 adds a small ramp:**

- `react-pdf` worker setup is the most fiddly part of the implementation — version must match `pdfjs-dist` exactly per Step 2 finding. Budget ~half a day for that integration.
- `unpdf` API is straightforward; ~hour to integrate.
- `fluent-ffmpeg` requires understanding ffprobe output shape; ~few hours.

**Phase 3** is mostly mechanical (extend the existing GEDCOM exporter, write a sweep utility). No new skills.

### Cost Optimization and Resource Management

Storage is the only meaningful cost dimension for this project (no cloud bill, single developer, no team operating costs).

**Storage growth model** (back-of-envelope):

- Heavy-usage scenario: 1,000 sources, average 1 PDF + 1 image each, average PDF 5MB + image 2MB. → 7GB data repo. Above GitHub's 1GB "comfortable" guidance.
- Realistic-usage scenario: 200 sources, average 1 attachment each at 3MB. → 600MB. Comfortably within bounds.

**Mitigations baked into the architecture:**

- Dedup-detection (manual, audit-only) flags duplicate `sha256` hashes — letting the user collapse multiple references to one file.
- Per-kind size caps prevent accidental huge uploads.
- "Repo size" indicator gives early warning.
- Attachment.local_path indirection means a future external-store migration is straightforward.

**What we're explicitly NOT doing** to control cost:

- No image re-encoding / down-scaling. Original-fidelity is the genealogy archival principle.
- No PDF compression / page-removal. Same.
- No automatic dedup (no silent rewrites — `project-context.md` Critical Rule 7).
- No LFS / no external store (yet).

### Risk Assessment and Mitigation

| Risk | Likelihood | Severity | Mitigation |
|---|---|---|---|
| **Data repo grows past comfortable git limits** | Medium | Medium | Per-kind size caps; size dashboard; dedup-detection; documented "upgrade path" to external store via `local_path` indirection |
| **PDF text extraction is slow on large scanned docs** | Medium | Low | Make extraction async-queued (Phase 2 detail); user sees the attachment immediately, FTS index catches up; document the latency in user-facing copy |
| **PDF MIME spoofing bypasses upload validation** | Low | Medium | `file-type` magic-byte sniff (new layer); hard-reject on declared/sniffed mismatch |
| **Migration script (image refs → Attachment entities) fails partway** | Low | High | Idempotent migration (re-runnable); transaction-per-entity; small batches; backup data repo before first run |
| **Annotorious vs `react-pdf-highlighter-plus` UI divergence confuses users** | Medium | Low | Phase 2 ships PDF preview only (no annotation). Phase 2 v2 adds annotation with clear UX: image regions vs PDF page+region — different tools, different right-rail panels |
| **MCP File Uploads spec (SEP-1306) stabilizes differently than today's two-step pattern** | Low | Low | The two-step pattern (HTTP upload + MCP reference by ID) is robust against any spec evolution; the canonical references stay internal |
| **ffmpeg not installed on user machine** | Medium | Low | Phase 2 gates audio/video metadata behind `ffprobe` availability check; absent → degrade gracefully (no metadata, file still uploadable/playable) |
| **OBJE round-trip loses Attachment metadata** | Low | Medium | Round-trip tests as Phase 3 acceptance gate; GEDCOM 5.5.1 parser (`packages/core/src/gedcom/parser-551.ts`) already in repo, extend for OBJE explicitly |
| **AI-peer staging discipline diluted by new write paths** | Medium | High | `attach_to_entity` is staged like every other write; AI-provenance required on the MCP tool; surety defaults preserved; bulk-approve queue covers the new ops |
| **Orphan attachments from chained-stage failures** | High → Low | Medium | `_batch_id` chaining (Phase 1 deliverable) closes the failure mode; `find_unreferenced_attachments` covers any leak |

### Success Metrics and KPIs

Hard to measure for a single-user MVP, but these are the qualitative gates:

- **Phase 1 acceptance:** A PDF can be uploaded against a Source and survive bulk-approve. GEDCOM export/import round-trips an Attachment-bearing Source identically.
- **Phase 2 acceptance:** The user opens a Source detail page, sees the PDF rendered, scrolls, and reads it without leaving the app. FTS search hits PDF content. An MP3 oral-history clip plays inline.
- **Phase 3 acceptance:** `find_unreferenced_attachments` finds zero false positives on a real-data run. GEDCOM round-trip is byte-identical for the new Attachment shape on both Path A and Path B test fixtures.
- **Magic moment preserved:** every checkpoint above is reachable without leaving "all of the user's scattered ancestry research is centralized in one local, owned, plain-text archive" (`project-context.md` Magic moment statement). A PDF in `attachments/doc/` opened in Preview.app counts as "owned + plain-text-adjacent + portable" — same property holds.

### Concrete Schema Sketches (preview)

A taste of the shape these recommendations imply — to be formalized in `bmad-create-architecture` or directly in `packages/schema/spec/json-schema/`:

```yaml
# Attachment entity (new) — packages/schema/spec/json-schema/attachment.schema.json
$id: 'https://ancestry-manager.local/schema/attachment.schema.json'
type: object
required: [id, type, schema_version, kind, mime, local_path, sha256, size_bytes, created, created_by]
properties:
  id:           { type: string, pattern: '^A-[0-9A-HJKMNP-TV-Z]{26}$' }
  type:         { const: attachment }
  kind:         { enum: [img, doc, audio, video, text, gedcom, bin] }
  mime:         { type: string }                # validated against KIND_RULES
  local_path:   { type: string }                # 'attachments/<kind>/<basename>'
  sha256:       { type: string, pattern: '^[0-9a-f]{64}$' }
  size_bytes:   { type: integer, minimum: 1 }
  original_filename: { type: string }
  duration_seconds:  { type: number }           # audio/video only
  page_count:        { type: integer }          # doc only
  width_px:          { type: integer }          # img only (extend existing exif)
  height_px:         { type: integer }
  extracted_text_sha256: { type: string }       # joins to attachment_text FTS table
  ingest_provenance: { ... }                    # same shape as existing provenance
```

```yaml
# attachments[] reference array (added to Source, Artifact, Person, Event)
attachments:
  type: array
  items:
    type: object
    required: [attachment_id]
    properties:
      attachment_id: { type: string, pattern: '^A-[0-9A-HJKMNP-TV-Z]{26}$' }
      role:          { enum: [primary_scan, supporting_scan, transcript, audio_clip, video_clip, gedcom_export, other] }
      caption:       { type: string }
```

```ts
// KIND_RULES shared between server + web (packages/core/src/attachments/rules.ts)
export const KIND_RULES = {
  img:    { mimes: ['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/tiff', 'image/webp'], practical_max: 25 * MB, hard_max: 50  * MB, exts: ['.jpg','.jpeg','.png','.heic','.heif','.tif','.tiff','.webp'] },
  doc:    { mimes: ['application/pdf'],                                                                practical_max: 25 * MB, hard_max: 100 * MB, exts: ['.pdf'] },
  audio:  { mimes: ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/ogg'],               practical_max: 50 * MB, hard_max: 200 * MB, exts: ['.mp3','.wav','.m4a','.ogg'] },
  video:  { mimes: ['video/mp4', 'video/webm', 'video/quicktime'],                                     practical_max: 200* MB, hard_max: 500 * MB, exts: ['.mp4','.webm','.mov'] },
  text:   { mimes: ['text/plain', 'text/markdown', 'application/x-subrip'],                            practical_max: 5  * MB, hard_max: 25  * MB, exts: ['.txt','.md','.srt'] },
  gedcom: { mimes: ['text/vnd.familysearch.gedcom', 'application/gedcom+zip', 'application/zip'],     practical_max: 25 * MB, hard_max: 100 * MB, exts: ['.ged','.gedcom','.gdz'] },
  bin:    { mimes: ['application/octet-stream'],                                                       practical_max: 25 * MB, hard_max: 100 * MB, exts: [] },
} as const;
```

These are illustrative; finalize during architecture-formalization.

---

_Sources cited in this section:_

- [pkgpulse — unpdf vs pdfjs-dist vs pdf-parse 2026](https://www.pkgpulse.com/blog/unpdf-vs-pdf-parse-vs-pdfjs-dist-pdf-parsing-extraction-nodejs-2026), [Chudi.dev — pdf-parse vs unpdf serverless case study](https://chudi.dev/blog/serverless-pdf-processing-unpdf-vs-pdfparse)
- [unpdf homepage (unjs.io)](https://unjs.io/packages/unpdf/), [unpdf on npm](https://www.npmjs.com/package/unpdf)

---

## Research Synthesis and Recommendations

This section consolidates the steps above into a decision-ready package. It pulls the architectural and implementation findings into a single matrix, sketches the at-a-glance rollout, and names the specific next bmad skills the user should run.

### Strategic Decision Matrix

| Dimension | Recommendation | Rejected Alternatives | Confidence |
|---|---|---|---|
| **Schema modeling** | First-class `Attachment` entity (`A-<26>`), `attachments[]` reference array on parent entities | Per-format scalar fields (schema explosion); generic `attachments[]` embedded in parents (no many-to-many) | High |
| **On-disk layout** | Per-format subdirectories `attachments/{img,doc,audio,video,text,gedcom,bin}/` + `sha256` in metadata | Content-addressable (breaks NFR8); hierarchical-by-entity (ties to one parent); flat (doesn't scale) | High |
| **PDF text extraction** | `unpdf` (server) | `pdf-parse` (legacy); Apache Tika (JVM dependency) | High |
| **PDF rendering** | `react-pdf` (wraps `pdfjs-dist`) | Hand-rolled `pdfjs-dist`; commercial viewers | High |
| **Audio/video metadata** | `fluent-ffmpeg` + ffprobe (optional, gated on host install) | Native Node libs (none mature); cloud transcription (v2) | High |
| **MIME validation** | `file-type` magic-byte sniff + per-kind allowlist + size caps | Trust `Content-Type` header alone (current); extension-only | High |
| **MCP tool surface** | Two-step: HTTP upload returns `attachment_id`; MCP tool references the ID | Binary bytes in MCP tool args (waiting on SEP-1306) | High |
| **FTS over attachments** | SQLite FTS5 `attachment_text` virtual table | Separate search service (over-engineered) | High |
| **Git binary handling** | In-repo, per-kind size caps, opportunistic dedup detection | Git LFS (forbidden); submodules (forbidden); external object store (v2) | High |
| **Annotation pipeline (v1)** | Viewers only — no PDF/audio/video annotation | Defer to v2: `react-pdf-highlighter-plus` for PDFs | High |
| **GEDCOM-7 alignment** | Attachment ↔ OBJE record 1:1; GEDZip for portable export | Skip GEDCOM round-trip (breaks the schema-superset promise) | High |
| **Orphan/cleanup** | `_batch_id` chaining (already deferred); `find_unreferenced_attachments` GC sweep | Garbage-collect on a timer (breaks human-in-the-loop discipline) | High |

### Implementation Roadmap at a Glance

```
Phase 1 — Foundation                  Phase 2 — Preview + non-image kinds      Phase 3 — GEDCOM + maintenance
─────────────────────                  ────────────────────────────────         ──────────────────────────────
Attachment entity schema       →       react-pdf in SourceUploadModal    →    GEDCOM OBJE round-trip (im/ex)
attachments/<kind>/ subdirs    →       HTML5 audio/video rendering       →    GEDZip support
file-type magic-byte sniff     →       inline transcript rendering       →    find_unreferenced_attachments
KIND_RULES shared module       →       unpdf → attachment_text FTS5      →    dedup-detection (audit-only)
create_attachment op + tool    →       fluent-ffmpeg (gated, optional)   →    repo-size operator indicator
attach_to_entity op + tool     →       ArtifactUploadModal accepts all   →
_batch_id chaining             →
Migration script (legacy refs) →
Reader compat window           →

PRD touchpoints: FR16-FR20      PRD touchpoints: new NFRs around          PRD touchpoints: GEDCOM round-trip
broaden to "attachment"         FTS scope, ffmpeg dep, preview            acceptance criteria for OBJE
language                        latency targets
```

Each phase is shippable independently. Phase 1 doesn't change the user-facing UI beyond fixing the silent PDF orphan; Phase 2 is where the magic-moment payoff lands (the user opens a Source and sees the PDF rendered inline); Phase 3 hardens the GEDCOM-7-superset promise and adds the maintenance tooling.

### Next-Step BMad Skill Recommendations

In order, with rationale:

1. **`bmad-edit-prd`** (optional, ~30 min) — Fold these findings into PRD FR16-FR20. The language is currently image-flavored; broaden to "attachment" + add the new functional requirements (FR for attach-to-entity, FR for OBJE round-trip, FR for `find_unreferenced_attachments`) and non-functional requirements (per-kind size caps in NFR catalog, data-repo-size monitoring NFR, ffmpeg as documented dependency). Output: updated `_bmad-output/planning-artifacts/prd.md`.
2. **`bmad-create-architecture`** (recommended, ~1-2 hr) — Formalize the schema-modeling + layout decisions as a committed architecture decision record. Source: this research document. Output: updated `_bmad-output/planning-artifacts/architecture.md` §8.7 (currently a placeholder) with the full Attachment-entity design.
3. **`bmad-create-epics-and-stories`** (when ready to ship, ~30 min) — Carve Phase 1 into stories with acceptance criteria. Use the deferred-work entries in `_bmad-output/implementation-artifacts/deferred-work.md:5-12` as input for the `_batch_id` chaining + AbortController stories.
4. **`bmad-create-story`** per the first Phase-1 story — When you're ready to start coding, run this per-story.

The user originally scoped this work as analysis-only. Stops are valid at any of the above points — there's no obligation to chain through to implementation in one sitting.

### Risk-Mitigation Summary

Top three risks worth pre-mortem attention before any code lands:

1. **Migration breakage on legacy image refs.** Mitigation: idempotent forward-only migration script per `project-context.md`; backup the data repo before first run; small batches; transaction-per-entity. Run on a synthetic-data clone first.
2. **Data repo growth past comfortable git limits.** Mitigation: per-kind size caps from day one; size dashboard from Phase 3; `Attachment.local_path` indirection keeps the future external-store migration cheap if growth ever necessitates it.
3. **AI-peer staging discipline dilution.** Mitigation: every new write operation (`create_attachment`, `attach_to_entity`) is staged through `withTransaction`; AI-provenance fields required on the MCP tool surface; surety defaults unchanged; bulk-approve queue covers the new ops.

Full 10-risk register lives in [Implementation Approaches → Risk Assessment](#implementation-approaches-and-technology-adoption).

### Future Technical Outlook

Two-year horizon (the technology landscape that will be available when the user revisits attachment work):

- **Git native large-file support** (Large Object Promisers) will likely be production-ready by mid-2027, opening the path to a sidecar-store-with-manifest-in-git pattern without abandoning the "no LFS" guardrail. If the data repo grows past 5 GB, this is the upgrade path.
- **MCP File Uploads spec (SEP-1306 + successors)** will likely stabilize a binary upload mode, enabling Claude Desktop and other MCP clients to pass files natively. The two-step pattern adopted here is forward-compatible: when the spec lands, the upload route can additionally accept MCP binary uploads, but the `attachment_id` indirection means no code needs to be rewritten.
- **Whisper-class auto-transcription** in-browser or in a small WASM-friendly Node process is rapidly approaching the "good enough for genealogy oral histories" threshold. v2-or-later candidate; not in scope here.
- **GEDCOM 7.1** (per FHISO discussion in `project-context.md`) may converge with FHISO concepts further; the Attachment-as-OBJE 1:1 mapping should remain valid across the foreseeable schema evolution.

### Methodology and Source Verification

**Research methodology:**

- Web searches conducted May 2026 against current public sources.
- Multi-source validation for critical library claims (download counts, maintenance status, license, security advisories).
- Confidence levels (high/medium/low) attached to claims where source quality varied.
- Findings grounded in the actual `ancestry-manager` repo state at the head of `main` (commit `c4169da`, 2026-05-18).
- `_bmad-output/project-context.md` loaded as persistent fact across every step.

**Source documentation:** every Step section ends with a "Sources cited in this section" block. The combined reference list is at the bottom of this synthesis.

**Limitations and areas for further investigation:**

- Performance benchmarks for `unpdf` vs `pdfjs-dist` text extraction are third-party (pkgpulse, Chudi.dev); verify against an in-repo fixture before committing to PDF-extraction throughput SLAs in the PRD.
- The 10-risk register is qualitative; quantitative thresholds (e.g., "alert at 2 GB data repo") would benefit from real usage telemetry — but per project-context Critical Rule 9 there's no telemetry, ever. Use the operator's own `du -sh data/` checks instead.
- GEDCOM-7 OBJE-record edge cases (multi-file groupings, embedded media-in-GEDZip) deserve a dedicated test corpus in Phase 3 — not engineered in this research.

### Conclusion

The ancestry-manager codebase has all the right architectural primitives — ULID-prefixed entities, staged-write discipline, JSON Schema validation, FTS5 search, git as audit trail, plain-text canonical store — to absorb non-image attachments without compromising any of them. The first-class `Attachment` entity is a small generalization of the existing entity model that unlocks every dimension explored in this research: many-to-many references, GEDCOM-7 OBJE round-trip, independent AI-staged history per attachment, clean migration from the current image-only state.

The three-phase rollout is structured so the user can stop at any phase boundary. Phase 1 alone is genuinely useful (PDFs stop orphaning, the `attachments/` tree becomes format-aware). Phase 2 delivers the user-facing payoff (PDFs render inline, audio plays, transcripts are searchable). Phase 3 hardens the GEDCOM-superset promise. None of the phases require new technology choices that aren't already trivially compatible with the pinned 2026 stack.

The most important non-obvious finding: **`Attachment`-as-first-class-entity is not just a storage decision — it's an enabler for the AI-peer story**. Independent staging history per attachment means AI-suggested transcript revisions, AI-extracted PDF text, and human verification all flow through the same review-queue + bulk-approve discipline that already underpins entity edits. Without first-class Attachments, those AI-peer workflows would either bypass the review queue (bad) or churn parent entities (bad). With them, the discipline composes.

---

**Technical Research Completion Date:** 2026-05-18
**Research Period:** Single-session comprehensive technical analysis
**Document Length:** Comprehensive coverage across 6 sequential steps
**Source Verification:** All technical facts cited with current public sources
**Technical Confidence Level:** High — multi-source validation on critical claims; grounded in repo state at HEAD

_This research document serves as an authoritative technical reference for extending ancestry-manager attachment storage beyond images, and provides decision-ready inputs for the natural follow-on bmad skills: `bmad-edit-prd`, `bmad-create-architecture`, and `bmad-create-epics-and-stories`._

---

## Complete Source Reference List

**PDF rendering / extraction:**
- [pdfjs-dist on npm](https://www.npmjs.com/package/pdfjs-dist), [PDF.js home](https://mozilla.github.io/pdf.js/), [react-pdf](https://github.com/wojtekmaj/react-pdf)
- [unpdf](https://github.com/unjs/unpdf), [unpdf on unjs.io](https://unjs.io/packages/unpdf/), [unpdf on npm](https://www.npmjs.com/package/unpdf)
- [pdf-parse on npm](https://www.npmjs.com/package/pdf-parse), [pdf-parse Snyk advisory](https://security.snyk.io/package/npm/pdf-parse)
- [pkgpulse — unpdf vs pdfjs-dist vs pdf-parse 2026 comparison](https://www.pkgpulse.com/blog/unpdf-vs-pdf-parse-vs-pdfjs-dist-pdf-parsing-extraction-nodejs-2026), [Chudi.dev — pdf-parse vs unpdf serverless case study](https://chudi.dev/blog/serverless-pdf-processing-unpdf-vs-pdfparse)
- [Nutrient — Build a React PDF viewer with react-pdf 2026](https://www.nutrient.io/blog/how-to-build-a-reactjs-pdf-viewer-with-react-pdf/)

**Apache Tika (rejected option):**
- [Apache Tika main repo](https://github.com/apache/tika), [ICIJ/node-tika](https://github.com/ICIJ/node-tika), [@shelf/tika-text-extract](https://www.npmjs.com/package/@shelf/tika-text-extract)

**Audio / video:**
- [fluent-ffmpeg main repo](https://github.com/fluent-ffmpeg/node-fluent-ffmpeg), [fluent-ffmpeg on npm](https://www.npmjs.com/package/fluent-ffmpeg)

**Content sniffing:**
- [file-type on npm](https://www.npmjs.com/package/file-type), [Snyk file-type examples](https://snyk.io/advisor/npm-package/file-type/example), [mimetics on npm](https://www.npmjs.com/package/mimetics)

**Annotation:**
- [react-pdf-highlighter-plus demo](https://react-pdf-highlighter-plus-demo.vercel.app/), [highkite/pdfAnnotate](https://github.com/highkite/pdfAnnotate), [PDF.js Express annotations](https://pdfjs.express/pdf-js-annotations)

**Upload + Fastify:**
- [@fastify/multipart on npm](https://www.npmjs.com/package/@fastify/multipart), [fastify/fastify-multipart repo](https://github.com/fastify/fastify-multipart), [Snyk Fastify file upload guide](https://snyk.io/blog/node-js-file-uploads-with-fastify/)

**FTS / search:**
- [blog.sqlite.ai — FTS5 SQLite text search extension](https://blog.sqlite.ai/fts5-sqlite-text-search-extension), [TheLinuxCode — FTS5 in practice](https://thelinuxcode.com/sqlite-full-text-search-fts5-in-practice-fast-search-ranking-and-real-world-patterns/)

**MCP:**
- [MCP File Uploads Working Group charter](https://modelcontextprotocol.io/community/file-uploads/charter), [SEP-1306 — Binary Mode Elicitation](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1306), [Future Search — MCP large-dataset upload patterns](https://futuresearch.ai/blog/mcp-large-dataset-upload/)

**GEDCOM / FHISO:**
- [FamilySearch GEDCOM 7.0 specification](https://gedcom.io/specifications/FamilySearchGEDCOMv7.html), [FHISO + GEDCOM 7](https://fhiso.org/2021/07/familysearch-gedcom-7/)

**Git binary handling:**
- [Tyler Cipriani — The future of large files in Git is Git (2025)](https://tylercipriani.com/blog/2025/08/15/git-lfs/), [git-sfs intro (dev.to)](https://dev.to/redeyed/git-sfs-large-file-storage-without-the-lfs-server-5cco), [devActivity — GitHub storage limits & best practices](https://devactivity.com/posts/apps-tools/optimizing-github-storage-beyond-code-for-enhanced-git-repo-analytics/)

**Schema modeling:**
- [WegWorks — AEP schema relationships guide (2026)](https://www.wegworks.com/blog/adobe-experience-platform/aep-schema-relationships-guide/), [PuppyGraph — Schema Relationships: Types & Examples](https://www.puppygraph.com/blog/schema-relationship)

**Content-addressable storage:**
- [Wikipedia — Content-addressable storage](https://en.wikipedia.org/wiki/Content-addressable_storage), [Grokipedia — Content-addressable storage](https://grokipedia.com/page/Content-addressable_storage), [draft-denis-xet-03](https://datatracker.ietf.org/doc/draft-denis-xet/03/)

---

🎉 *Technical research workflow complete. All six steps executed, decisions documented, follow-on skill path mapped. Hand off to `bmad-edit-prd` or `bmad-create-architecture` when ready.*
