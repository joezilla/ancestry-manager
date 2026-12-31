---
stepsCompleted: ['step-01-init', 'step-02-discovery', 'step-02b-vision', 'step-02c-executive-summary', 'step-03-success', 'step-04-journeys', 'step-05-domain-skipped', 'step-06-innovation', 'step-07-project-type', 'step-08-scoping', 'step-09-functional', 'step-10-nonfunctional', 'step-11-polish', 'step-12-complete', 'step-e-01-discovery', 'step-e-02-review', 'step-e-03-edit']
status: complete
completedAt: '2026-05-10'
lastEdited: '2026-12-31'
editHistory:
  - date: '2026-12-31'
    changes: 'Git items of SCP 2026-12-22 §4.7, made with Story 29.1 (ADR-P6, Proposed): FR77 snapshots, FR78 branches and work on a branch (people and agents), FR79 merge per entity with recorded reasoning added (v1.5); NFR28 gains the reading of standard ref structures (only refs/heads/* and refs/tags/* persist); FR74 says family line instead of branch, so it never collides with a git branch. Still pending bmad-edit-prd: the v1.5 section, NFR19, NFR30.'
  - date: '2026-12-25'
    changes: 'Deployment items of SCP 2026-12-25 (Epic 28 re-scoped to self-hosted Docker on Unraid, home network first), made with Story 28.1 (ADR-P5, Accepted): FR56 adds server-mode scheduled push; FR66 splits local mode (offline) from server mode (network for git and the blob store); FR80 self-hosted server deployment added (v1.5); FR81 first-run setup added (v1.5); NFR31 added, scoped to cloud hosting (Epic 30). FR77–FR79, NFR19 and NFR30 from SCP 2026-12-22 §4.7 stay pending for bmad-edit-prd.'
  - date: '2026-12-25'
    changes: 'Identity items of SCP 2026-12-22 §4.7, made with Story 27.1 (ADR-P4, Proposed): FR65 and NFR16 reworded (localhost by default; network exposure of the app only with auth on); FR71 users and roles, FR72 per-user tokens, FR73 read access for everyone with an account and the living-person filter for share links (revised the same day by the owner), FR74 share links added (v1.5); NFR32 share-link leak test, NFR33 auth security baseline added. Still pending bmad-edit-prd: the v1.5 section, FR56, FR66, NFR19, FR77–FR80, NFR30–NFR31.'
  - date: '2026-12-23'
    changes: 'Storage items of SCP 2026-12-22 §4.7, made with Story 26.1 (ADR-P1/P2): NFR21 reworded (binaries may live in an S3-compatible store the user owns; free complete export; provider switch = config + copy); NFR28 amended (binaries outside git by content hash, git holds references); FR75 (content-hash blob store, v1.5) and FR76 (full export/import, v1.0, done in Story 26.8) added. The rest of §4.7 (v1.5 section, FR56/65/66, NFR16/19, FR71–74/77–80, NFR30–33) is still pending bmad-edit-prd.'
  - date: '2026-05-18'
    changes: 'Folded findings from technical-non-image-attachments-research-2026-05-18.md into the PRD. Broadened FR16/FR17 to attachment-flavored language (was image-only). Added 7 new FRs (FR16a-e in Sources & Artifacts; FR32a in Capture & Ingest for GEDCOM-7 OBJE round-trip; FR54a in Audit/Backup for orphan-cleanup maintenance). Added 5 new NFRs (NFR15a-c for per-kind size caps, repo-size monitoring, SHA-256 integrity; NFR29a-b for magic-byte content sniffing, optional ffprobe dependency). Added Innovation paragraph framing Attachment-as-first-class-entity as an AI-peer enabler. Added Project Scoping bullets positioning the three-phase rollout in v0.5/v1.0. Document Map FR count updated from 70 to 77. Executive Summary left untouched.'
    inputResearch: '_bmad-output/planning-artifacts/research/technical-non-image-attachments-research-2026-05-18.md'
releaseMode: phased
inputDocuments:
  - _bmad-output/planning-artifacts/product-brief-ancestry_manager.md
  - _bmad-output/planning-artifacts/product-brief-ancestry_manager-distillate.md
  - _bmad-output/brainstorming/brainstorming-session-2026-05-10-1013.md
  - _bmad-output/planning-artifacts/research/technical-non-image-attachments-research-2026-05-18.md
documentCounts:
  briefs: 2
  research: 1
  brainstorming: 1
  projectDocs: 0
classification:
  projectType: web_app
  projectTypeNotes: "Co-resident MCP server is a load-bearing secondary surface (Node + TypeScript, Anthropic MCP SDK; local-only in MVP)."
  domain: general
  domainNotes: "Personal genealogy / archival tooling. No MVP regulatory burden. Privacy-of-living-relatives deferred to year-1 post-MVP but architecture must not preclude per-entity visibility classifications."
  complexity: medium
  projectContext: greenfield
workflowType: 'prd'
---

# Product Requirements Document - ancestry_manager

**Author:** Mreppot
**Date:** 2026-05-10

## Document Map

| Section | Purpose |
|---|---|
| Executive Summary | Vision, differentiator, magic moment, project classification |
| Success Criteria | User / project / technical success + measurable outcomes table |
| Product Scope | What's in MVP, what's out, growth and vision phases |
| User Journeys | Mark (5 journeys), AI Peer, Family Member sketch + journey requirements summary |
| Innovation & Novel Patterns | Innovation bets, market context, validation approach, innovation-bet fallbacks |
| Web Application Specific Requirements | Process topology, browser matrix, performance targets, accessibility posture |
| Project Scoping & Phased Development | v0.1 → v0.5 → v1.0 phase map, post-MVP horizons, project-level risk register |
| Functional Requirements | The capability contract — 77 FRs across 8 capability areas |
| Non-Functional Requirements | Performance, reliability & long-term durability, security, integration NFRs |

## Executive Summary

Family research today is scattered across paid platforms (Ancestry.com), self-hosted narrative tools (MediaWiki), institutional sites (FamilySearch), folders of unread scans (German Kurrent letters), and physical artifacts whose chain of custody lives only in family memory. No tool consolidates this, and every existing platform fails on at least one foundational concern: data ownership, evidence rigor, artifact provenance, or AI integration that is principled rather than feature-driven.

**ancestry_manager is a personal-first, AI-peer-augmented, MCP-server-exposed ancestry and artifact archive.** The canonical store is plain-text markdown in a git repository — readable in thirty years, vendor-independent, push-to-GitHub for free backup. The schema is a GEDCOM-7-superset with a three-layer evidence model (Source → Evidence → Conclusion) that preserves disagreement instead of collapsing it. Every artifact is a first-class entity with a permanent accession ID and a custody chain (made-by → owned-by → inherited-by → currently-held-by). Every fact carries surety and statement-level provenance. An MCP server exposes the entire data store to Claude Desktop and other AI clients, making research agents first-class peers — proposing facts, conducting research, and (with confirmation) manipulating the tree and data on the user's behalf.

Initial user is the sole developer (Mark Reppot). MVP is single-tenant. The project is open-source from the first commit as a public reference implementation, intended to seed an interop standard for personal genealogy archives. The application code is public; the user's genealogical data lives in a separate private repository.

### What Makes This Special

The defensible advantage is the **combination** — not any single pillar. Each of these exists somewhere in the landscape; together, nowhere:

- **Plain-text + git canonical store** with stable opaque IDs and a GEDCOM-7-superset schema. Data freedom from day 1; readable in 30 years; vendor-independent. Files are truth; the SQLite/DuckDB index is disposable and rebuildable.
- **Three-layer evidence model** — Source (the photographed document), Evidence (the claim as observed), Conclusion (the user's inference) — never collapsed. Conflicting evidence is preserved with reasoning notes, not chosen away. Every claim carries surety and statement-level provenance.
- **Artifacts as first-class entities** with permanent accession IDs and full custody chains. Genuine whitespace — no consumer-grade genealogy tool models this.
- **MCP-exposed from day 1.** Claude Desktop is the research peer, not a feature built into the application code. AI claims enter the Evidence layer with model + version + date + prompt provenance; never auto-promoted to Conclusions.
- **Capture-before-classify ingest.** Friction at capture causes permanent loss. Tagging-without-identification, region-without-transcription, universal inbox, bulk import, email-to-inbox mobile capture — all fully valid states.
- **Open-source from day 1.** Public schema spec and public MCP tool definitions as reference implementations.

**Core insight — AI as peer, not as feature.** Most AI products either over-trust AI output (auto-merging hallucinated facts) or deeply gate it (a sandbox the user must visit). This product takes a third path: AI is brought into the same epistemic discipline as a human researcher — claims are sourced, surety is explicit, provenance is durable, promotion to Conclusion is deliberate. The system raises the bar for AI to "peer," it does not lower AI to "fallible assistant." The unmoved foundation — plain-text + stable IDs + three-layer evidence + artifact-first + MCP — supports decades of horizon items (richer ontology, agent skills-as-data, multi-user, family-share-links, hypothesis branches, AI transcription) without architectural retrofit. Discipline now buys optionality later.

**Magic moment.** All of the user's scattered ancestry research is centralized in one local, owned, plain-text archive — and an AI peer (via Claude Desktop / MCP) can answer questions about it and manipulate the tree and data on the user's behalf. The act of *asking* the archive is what makes it feel different.

### Project Classification

- **Project Type:** Web application (Node + TypeScript backend, React + Material UI frontend) with a co-resident MCP server (Anthropic TypeScript MCP SDK). Both the web app and MCP server read/write the same plain-text canonical store. **MCP is load-bearing for MVP, not an add-on.** Local-only MCP in MVP; remote MCP deferred.
- **Domain:** Personal genealogy and family-archive tooling. No regulatory regime in MVP. Privacy-of-living-relatives is deferred to year-1 post-MVP, but architecture must not preclude per-entity visibility classifications.
- **Complexity:** Medium. The schema (GEDCOM-7-superset with three-layer evidence) is the highest-leverage technical decision; the MCP tool surface is unusual; the Ancestry GEDCOM 5.5.1 round-trip is a v0.1 *blocker* checkpoint. No real-time, safety-critical, or compliance-driven complexity.
- **Project Context:** Greenfield. No existing application code; methodology scaffolding only. Built solo at ~8–12 hours/week. Realistic full-MVP timeline: 12–18 months across phased v0.1 → v0.5 → v1.0 delivery.

## Success Criteria

### User Success

This is a single-user MVP. The user is the developer. Success is defined by whether the product makes the user's actual genealogical research life materially better.

- **Consolidation achieved.** All scattered scanned documents (research-trip scans, family letters, photographs) have a single canonical home in the local archive, with categories, full-text search, and backlinks. Every known family artifact (medals, bibles, photographs, letters) has at least a stub entry with the current custody link recorded.
- **Ancestry.com is no longer primary.** After the v0.5 milestone, the user can stop using Ancestry.com as their primary research surface and start using ancestry_manager. Ancestry remains a reference for hint streams and collection-side records that haven't been pulled local; it is no longer the source of truth for the user's tree.
- **MCP-driven research is real.** Claude Desktop, via the local MCP server, can answer ad-hoc natural-language questions over the archive (example: *"show all Reppots born in Cologne before 1850"*) and propose researched facts as Evidence pending the user's review.
- **MCP-driven curation is real.** Via MCP, an AI peer can manipulate the tree and data on the user's behalf (create, update, link entities; attach sources; promote Evidence to Conclusions) — every write surfaced for confirmation, every change audit-trailed in git.
- **Capture is frictionless.** The user can dump a folder of trip scans into the inbox without naming, classifying, transcribing, or assigning to people, and that state is fully valid — never blocking, never nag-prompting.
- **No data is lost in transit.** Every Ancestry GEDCOM 5.5.1 import surfaces an explicit fidelity report — what landed, what was dropped, what the user should manually re-create.

The **"aha!" moment** is the magic moment described in *Executive Summary > Magic moment*: all of the user's scattered ancestry research is centralized in one local, owned, plain-text archive, and an AI peer can query and manage it through MCP.

### Project Success (open-source / publishable)

Because this is FOSS and personal-use, "business success" is more accurately *project success* — measured by the strength of the public artifacts the project produces.

- **Schema spec published before any UI code.** The GEDCOM-7-superset native schema is authored as a written specification and pushed to the public repository as a v0.1 deliverable. External eyes can review it.
- **MCP tool definitions published.** The MVP MCP server's tool surface (CRUD + search + query, with confirmation/staging for writes) is documented and public.
- **Public reference implementation exists.** A README explains the design rationale (the five irreducibles, the six MVP design principles, the AI-as-peer stance). The repository can serve as the seed of an interop standard for personal genealogy archives.
- **License selected and applied** (MIT or Apache 2.0 — open decision, to be resolved before public commit).

### Technical Success

- **GEDCOM 5.5.1 round-trip validated as v0.1 blocker.** Ancestry.com → GEDCOM 5.5.1 → ancestry_manager → GEDCOM round-trip works at acceptable, documented fidelity. Lossiness is measured, surfaced, and recorded — not glossed over. **No other v0.1 work proceeds until this checkpoint clears.**
- **Plain-text + git is canonical.** Files are truth; the SQLite/DuckDB derived index is disposable and fully rebuildable from the markdown. Every change is committed (per change or per logical-operation batch).
- **Backup is restore-tested.** The git push to a private GitHub repo works. The encrypted local snapshot has been *restore-tested at least once* before v1.0 ships — backup that hasn't been restored is not backup.
- **Stable IDs survive.** Opaque entity IDs (`P-0241`, `S-0042`, `A-0017`, etc.) are assigned on creation and never re-used; renames, merges, and refactors preserve them. The audit trail for any merge is reversible (git revert + reasoning note recorded).
- **Six MVP design principles operationalized.** No hint farming. Data freedom from day 1 (every export round-trips losslessly). Records always offline-accessible without subscription. Audit-trail-protected merges. No silent autocorrect. No premium-feature gating on data integrity.
- **MCP tool surface is rich enough for "manage the tree."** Not just read — meaningful CRUD + query, with explicit confirmation/staging UX for any write, surfaced through the web UI's review queue.

### Measurable Outcomes

| Outcome | Target | When |
|---|---|---|
| Ancestry GEDCOM round-trip fidelity report | Authored, published, lossiness measured | v0.1 |
| Schema spec published to public repo | v0.1 spec document live before UI code | v0.1 |
| Web app reads/writes plain-text store | First entity created and viewed in browser | v0.5 |
| Magic-moment achieved: full Ancestry tree imported | All people + sources have stable IDs; tree opens in own UI | v0.5 |
| MCP server (local) operational | Claude Desktop can query the archive via MCP | v1.0 |
| MCP write operations with confirmation flow | Claude Desktop can propose Evidence; user approves before commit | v1.0 |
| Encrypted backup restore-tested | At least one full restore exercise completed | v1.0 |
| Open-source repo: README + schema + MCP defs | All three public; license selected | v1.0 |
| All scattered scanned documents have a canonical home | Trip scans, family letters, photographs ingested with at least basic categorization | v1.0 |
| All known family artifacts entered | Stub entry per artifact with current custody link | v1.0 |
| Long-term durability (5-year horizon) | Data still readable, still owned, still plain-text | 2031 |

## Product Scope

### MVP — Minimum Viable Product (v1.0, ~12–18 months at 8–12 hrs/week)

Phased v0.1 → v0.5 → v1.0 delivery to de-risk the foundation first.

**Scope (locked from brief and brainstorm):**

- Plain-text canonical store + git + stable opaque IDs + GEDCOM-7-superset schema
- Three-layer evidence model (Source → Evidence → Conclusion) + statement-level provenance + surety levels + conflict preservation
- Source-as-first-class with photo-of-source primary, region annotation, **manual transcription only** (no OCR/HTR)
- Artifact-as-first-class with provenance chain + custody tracking + acquisition records
- Universal inbox, bulk import, tagging-without-ID, capture-deferred-classification
- **MCP server (local-only)** exposing CRUD + search + query operations with confirmation/staging UX for writes
- Smart Groups (saved searches) + full-text search + categories + backlinks + light embedded queries
- Edit history (free via git) + audit-trail-protected merges + encrypted backup with restore-tested workflow
- Basic GEDCOM 5.5.1 import (Ancestry path) — round-trip-validated as v0.1 checkpoint
- Light dashboard (triage queue + recent edits) + email-to-inbox / iOS Shortcut mobile capture (no native mobile app)
- Place hierarchy with temporal validity (Königsberg/Kaliningrad case)
- Date precision and ranges (circa, before/after, between, surety-aware)
- Disambiguation pages
- Open-source repository with published schema spec and public MCP tool definitions
- Six MVP design principles operationalized

**Explicitly out of MVP:**

- Any AI features built into the application code (handled exclusively via MCP / Claude Desktop)
- OCR / HTR / multimodal handwriting transcription (post-MVP via MCP)
- Self-hosted MediaWiki migration tool (post-MVP year-1)
- Privacy classifications + read-only family-share links
- Photos & albums beyond basic source-attachment (face clustering, person-aging timeline, map view, object detection)
- Multi-user collaborative editing
- Hypothesis branches and named git-tag snapshots
- Remote MCP support
- ESM-compliant citation export
- Graph view (backlinks list view as substitute)
- Stub-to-Featured page-completeness gradient
- GEDCOM 7 *import* (export only — cloud platforms reject GEDCOM 7 anyway)

### Growth Features (Post-MVP, Year 1)

- **MediaWiki migration tool** (sunsets the user's existing self-hosted wiki)
- **Privacy classifications + read-only share links** (the family-sharing path)
- **AI-import-co-pilot via MCP** for the German Kurrent backlog (transcription, entity-linking, duplicate detection, AI-extracted-facts-as-Evidence proposals — all routed through Claude Desktop, never built into the app)
- **Photos & albums** (face clustering via MCP + Claude vision; albums; basic map view)
- **GEDCOM 7 export interop maturity**
- **Multi-user collaborative editing** with conflict-resolution UI; family invitations; talk pages per person; watchlists with diff notifications

### Vision (Future, Years 2–3+)

- **Ontology layer for AI peer reasoning.** A semantic layer richer than the GEDCOM-7-superset schema alone — designed so AI peers can reason correctly over the archive (entity semantics, relationship semantics, evidence chains, place/time validity) without re-deriving ontology each session.
- **Skills-files for agents as first-class data inside the archive.** Research skills, transcription skills, ingest skills, etc., versionable and swappable — agents are durable, evolvable peers, not session-scoped helpers.
- **Hypothesis branches** (branch the tree to explore alternatives; merge if proven, abandon if not)
- **Named git-tag snapshots** ("what I knew before the DNA test")
- **Remote MCP support** — MCP server reachable from other devices over internet
- **ESM-compliant citation export** (Mills's Evidence Style Manual)
- **Plugin ecosystem** so other genealogist-developers can extend without touching core
- **The open-source schema and MCP tool definitions hardening into a *de facto* interop standard** for personal genealogy archives
- **Long-term durability vindicated.** At 5 years out: the data is still readable, still owned by the user, still plain-text — and has accumulated narrative + artifact + AI-assisted content that no commercial tool would have preserved across that span.

## User Journeys

### Persona 1 — Mark, the Rigorous Family Historian (primary user, MVP)

**Backstory.** Mark Reppot is a serious genealogist with decades of accumulated research. He is German-heritage, technically capable (Node, TypeScript, git, self-hosting), and prefers intellectual rigor over gamified discovery. His research is spread across a paid Ancestry.com tree (canonical structure, locked behind a subscription), a self-hosted MediaWiki (per-person narrative he's tired of maintaining), FamilySearch (no API access), folders of trip scans (many in old German Kurrent script), and physical artifacts in family hands whose chain of custody lives only in fading memory. He has the rigor to do genealogy *properly* and the patience for a 12–18 month solo build, but no tool he's tried respects both the rigor and the messiness of his real research.

He is also the only user in MVP and the sole developer of this product.

#### Journey 1A — Mark, happy path: "I asked my archive a question and it answered"

**Opening Scene.** It's a Saturday morning, six months after v0.5 shipped. Mark has a decade of Ancestry research now living in his local plain-text store, backed up to a private GitHub repo. He's wondering whether the Reppots in Cologne in the 1840s show up in his tree at all, or whether he's been assuming a connection that the evidence doesn't actually support.

**Rising Action.** He opens Claude Desktop. The local MCP server is already running (auto-started with the web app process). He asks: *"Show me all Reppots born in Cologne before 1850, including surety levels, and tell me which of those have a Source attached versus which are still inference-only."*

Claude calls the MCP `query` tool, scopes by surname + birthplace + date range, follows the Source → Evidence → Conclusion chain for each result, and answers in prose with stable IDs. Three people surface; one has a baptismal record (high surety), two are Conclusions with no underlying Evidence at all.

Mark asks Claude to dig into the two unsupported ones — Claude opens the relevant person pages via MCP, reviews the reasoning notes, and proposes adjusting their surety from "medium" to "low" with a reasoning note that says "no underlying Evidence found in current archive." Mark reviews the proposal in the web UI's review queue, edits the reasoning, and approves. The change commits to git with the AI peer's model + version + date + prompt template recorded in the audit trail.

**Climax.** The act of *asking the archive* in natural language — and the archive answering with stable-ID-anchored citations rather than hallucinated prose — is the moment Mark realizes the 18 months of foundation work paid off. The data is his, the AI is his peer in the work, and nothing happened to the canonical record without his explicit approval.

**Resolution.** Mark commits, pushes to GitHub, closes the laptop. The tree is one increment more honest than it was an hour ago. No subscription was required. No vendor saw the data.

**Capabilities revealed.**

- Plain-text store + stable IDs + git commits per logical operation
- MCP server (local, co-resident) with `query` and `read` tools, surety-aware
- AI-peer write proposals routed through a review queue in the web UI before commit
- Audit trail recording model + version + date + prompt template on every AI claim
- Surety levels first-class on every Conclusion; surety changes are a tracked operation
- Reasoning notes attached to surety / fact changes

#### Journey 1B — Mark, capture-before-classify: "I just got back from a research trip"

**Opening Scene.** Friday evening. Mark has just returned from a two-day trip to a regional archive in Germany. He has 84 photos of documents on his phone: parish records, a couple of estate inventories, two pages of a family letter in Kurrent he can't read yet, and a photo of a gravestone he isn't sure connects to anyone in his tree. He is tired. He wants the photos *off* his phone and *into* the archive tonight, but he has no patience for naming, transcribing, classifying, or assigning to people.

**Rising Action.** He drops the entire folder of photos into the web app's universal inbox via drag-and-drop. The system creates Source stubs for each photo with auto-generated stable IDs (`S-1248` through `S-1331`), captures EXIF data (date taken, GPS), and queues them in the inbox view with no required fields. Mark adds a bulk tag `trip-2026-04-cologne-archives` to all 84 in one selection. He marks three of them as "letter, Kurrent" with a tag — no transcription, no person assignment, no claim attached. He closes the laptop.

**Climax.** Two months later, working on a different research thread, Mark is looking at a person page for Heinrich Reppot (b. 1812). Backlinks surface a Source he doesn't immediately recognize: it's one of the parish-record photos from the April trip, automatically linked because a tag he applied weeks later matched. He opens the photo, draws a region around the relevant entry, attaches a transcription, and writes an Evidence claim. The Evidence cites the Source by ID. The Source had been waiting, fully valid, for two months — never blocking, never nag-prompting.

**Resolution.** The photo that would have died in his Photos library has become a citation in the canonical record. The Kurrent letter remains in the inbox, region-without-transcription, fully valid. He'll come back to it (or, post-MVP, hand it to Claude via MCP for a transcription proposal).

**Capabilities revealed.**

- Universal inbox with bulk drag-and-drop ingest
- Auto-generated stable IDs on Source creation; no required fields at capture
- Bulk tagging in one operation; tags are not coupled to person assignment
- EXIF capture (date taken, GPS) preserved as Source metadata
- Region-without-transcription as a fully valid Source state
- Tagging-without-identification as a fully valid Source state
- Backlinks surface Sources on person pages even when the link is via tag-match
- Inbox triage queue is one of the dashboard's two surfaces (the other is "recent edits")

#### Journey 1C — Mark, edge case: "Did the GEDCOM round-trip *and* the AI-peer extraction both work?"

**Opening Scene.** Two weeks into v0.1. Mark's v0.1 acceptance has *two parallel paths*, and both must clear before any v0.5 work begins. Path A is the GEDCOM 5.5.1 round-trip. Path B is the AI-peer non-GEDCOM extraction — proving that information Ancestry's GEDCOM export drops on the floor (hints, notes, hosted-source images, some attached photos) can be recovered by an MCP-capable AI client driving a browser, and ingested into ancestry_manager via MCP with stable-ID anchoring. The whole project's viability rides on both paths working at acceptable fidelity.

**Rising Action — Path A (GEDCOM round-trip).** Mark exports his Ancestry tree as GEDCOM 5.5.1, imports it into ancestry_manager, then exports a fresh GEDCOM from ancestry_manager. The system writes a fidelity report (markdown, committed to git): which records landed, which fields were dropped, which photos were embedded versus URL-only, which sources were stripped at Ancestry's export boundary. The report names each loss explicitly with the original Ancestry record ID where possible.

**Rising Action — Path B (AI-peer non-GEDCOM extraction).** With Path A's imported tree as the entity-ID skeleton, Mark instructs Claude Desktop to extract one stored note, one hint, and one Ancestry-hosted source image from his Ancestry tree. Claude (with browser-control / Computer Use capability) opens Ancestry, navigates to the relevant person, captures the content, and calls the MCP server's `create_source` / `create_note` / `attach_to_entity` tools, anchoring each new item to the existing person ID from Path A's import. Each write is staged, not committed, and surfaces in the review queue with full AI provenance (model + version + date + prompt). Mark reviews, edits as needed, approves, commits. Git records the operation.

**Climax.** Both paths produce a clear, written, archive-committed record of what worked and what didn't. Mark now knows the *combined* fidelity ceiling — not just "what GEDCOM carried," but "what GEDCOM carried + what the AI-peer extraction can recover." He has measurable answers, before nine months of features get built on top.

**Resolution.** v0.1 clears, with both paths working at acceptable fidelity and documented caveats. Mark proceeds to v0.5 work knowing the migration strategy is real, not aspirational.

**Capabilities revealed.**

- GEDCOM 5.5.1 import with structured field-by-field fidelity reporting
- Fidelity report is a first-class artifact (markdown, committed alongside imported data)
- Round-trip validation as an automated v0.1 acceptance check
- Original Ancestry record IDs preserved on imported entities for re-reconciliation
- MCP server (local) is operational *at v0.1*, not just at v1.0 — at minimum enough surface for the extraction proof
- MCP write tools accept AI-peer-originated entities, sources, notes, and attachments with stable-ID anchoring to existing entities
- AI provenance fields (model + version + date + prompt template) are required on AI-originated writes from day 1
- Review queue with single-item approve/edit/reject UX is operational at v0.1 (bulk-review UX deferred to v0.5)
- Architecture decision flag: Ancestry-hosted source-image strategy now has a third viable option — **(A') selective-local-pull** via AI-peer extraction, in addition to (A) full local duplicate, (B) hybrid link, (C) live federation. Decision deferred to architecture phase.
- Architecture decision flag: ancestry_manager must NOT assume specific Anthropic capabilities (Computer Use, Claude Desktop). The MCP tool surface must be callable by any "MCP-capable AI client with browser primitives."
- Risk flag: Ancestry's August 2025 ToS § 1.3 use-case restrictions. Browser-automation must be rate-limited, scoped to the user's own tree, with manual confirmation at session boundaries.

#### Journey 1D — Mark, scaled migration: "Claude is moving my Ancestry tree, batch by batch"

**Opening Scene.** v0.5 is shipping in two weeks. Mark's full Ancestry tree is imported via GEDCOM 5.5.1; the v0.1 fidelity report shows ~30% of research-grade content (notes, hints, hosted-source images, certain attachments) is *not* in the GEDCOM. He wants that 30% recovered before v0.5 ships, otherwise the "magic moment" — *all my data centralized + AI peer can interact with it* — isn't actually achieved.

**Rising Action.** Mark scopes a batch: "all Reppots in the tree where the GEDCOM import landed a person but no Sources came through." Claude Desktop queries the local archive via MCP `query` to enumerate the affected person IDs (~140 people). For each person, Claude opens that person's Ancestry page in a controlled browser session, captures the source list, and for each source: pulls the source detail page, captures the image URL or downloads the image (per the architecture-phase strategy), and calls MCP `create_source` + `attach_to_entity` with stable-ID anchoring. Each write is staged with full AI provenance.

After three hours, the batch is done. The review queue shows ~520 staged Sources and ~190 staged Evidence claims. Each is tagged with the batch ID `batch-2026-09-15-reppots-source-recovery`.

**Climax.** Mark opens the bulk review UX. He filters by batch ID. He selects all 520 Sources, spot-checks 30 of them at random, accepts the batch with one keystroke. He filters Evidence by surety: he accepts the "high"-surety claims (those with clear citations), reviews "medium" one at a time, rejects "low" with a reason note. The whole review takes 90 minutes. Git commits the batch in chunked logical operations with the batch ID and AI provenance preserved on every write.

**Resolution.** The 30% gap is closed. The full Ancestry tree, plus the non-GEDCOM material the export dropped, now lives in ancestry_manager — locally, plain-text, vendor-independent, AI-peer-curated, human-approved. The v0.5 magic moment is achieved in *full*, not partially. Mark stops using Ancestry as primary.

**Capabilities revealed.**

- MCP write tools support **batch operations** with batch IDs preserved through the audit trail
- Review queue supports **bulk operations**: filter by batch ID, filter by surety, accept-all / reject-all-with-reason, spot-check sampling
- Audit trail supports **chunked logical-operation commits** so a 700-write batch doesn't become 700 single-file git commits — it becomes a reasonable number of grouped commits with batch metadata
- MCP write-quality (staging, provenance, atomic operations, idempotency on retry) is **production-grade by v0.5, not v1.0**
- Rate-limiting + session-boundary confirmation in the AI-peer client side, so ToS/anti-bot exposure stays bounded
- Stable-ID anchoring works across the full migration: every AI-peer write references existing entity IDs that came in via GEDCOM import

### Persona 2 — Claude Desktop / AI Peer (integration "user", MVP)

**Backstory.** Claude Desktop (or any MCP-capable AI client) is the second "user" of the system from day 1. It is not a human, but it is an *integration user* whose journey is real — the MCP server is the API surface it interacts through. Treating Claude as a peer means giving its journey the same seriousness as a human user's.

#### Journey 2 — AI peer: "research, propose, await approval"

**Opening Scene.** Mark has asked Claude to find any newspaper coverage of a particular ancestor, Otto Reppot, from a regional German paper around 1908. Mark gives Claude the relevant person ID (`P-0241`) and steps away from the keyboard.

**Rising Action.** Claude calls MCP `read` to fetch P-0241's known facts, dates, and existing Source list. It identifies a gap: no obituary, no marriage notice, no death notice on record. It conducts web research outside the archive (digital newspaper archives, Wikipedia, FamilySearch web UI scraping where permitted) and finds a probable obituary published 1908-04-12 in the *Kölnische Zeitung*.

It calls MCP `create_source` with a draft Source page (URL, accessed-on date, publisher, page reference). It calls `create_evidence` with a draft Evidence claim ("Otto Reppot, of Cologne, died on or near 1908-04-10, per *Kölnische Zeitung* obituary 1908-04-12, p. 7"), citing the new Source by ID, with surety "medium" (the system's smart default for AI-proposed Evidence). It does **not** call any operation that would promote this Evidence to a Conclusion on P-0241. It does **not** silently mutate the canonical record.

The MCP server treats both writes as *staged*, not committed. They appear in the web UI's review queue with a banner: "Proposed by Claude (model + version + 2026-04-30) — not yet committed."

**Climax.** Mark returns. He sees the review queue, opens the proposed Source and Evidence, reads Claude's reasoning, verifies the obituary text is real and correctly cited, edits the Evidence claim slightly to be more conservative ("died between 1908-04-08 and 1908-04-12"), promotes the Evidence to a Conclusion on P-0241 with reasoning note, and commits. Git records the operation with both the AI peer's prompt provenance and Mark's reasoning + decision.

**Resolution.** A new fact has entered the canonical record. It is sourced. Its provenance includes both the AI peer who proposed it and the human who approved it. Either side can be challenged later — the chain back to the *Kölnische Zeitung* page-7 obituary is intact and durable.

**Capabilities revealed.**

- MCP server (local) exposes a meaningful CRUD surface — not just read; create, link, propose are first-class
- Every write through MCP is staged, never auto-committed; review queue surfaces in the web UI
- AI provenance fields (model, version, date, prompt template) are required on AI-originated writes
- Surety defaults to a conservative level on AI-originated Evidence ("medium" or lower); promotion to Conclusion is always an explicit human action
- Audit trail captures both the AI peer's contribution and the human's decision/edit on commit
- Architecture must accommodate "skills-files for agents as data" (post-MVP) — but in MVP, the agent's identity (model + version) is captured per write

### Persona 3 — Family Member (sketch only, post-MVP year 1)

**Sketch.** Once read-only family share links ship in year 1 post-MVP, a typical journey is: Mark sends an aunt a share link to her great-grandfather's person page. She opens it on her phone. She reads narrative + sees Sources + sees an artifact page for the family bible currently in her brother's possession. No login required for read-only. No technical setup. No app to install. Her contributions (corrections, additional photos, stories) are post-MVP year-1+.

**Why include this in MVP-period journey mapping.** This journey is post-MVP, *but* the architecture chosen in MVP must not preclude per-entity visibility classifications and read-only share-link generation. If the data model bakes in "single-user only" assumptions, retrofitting share links becomes a rewrite rather than an additive layer.

**Capabilities the architecture must accommodate (not build) in MVP:**

- Per-entity visibility classifications (private / family-only / public) on the data model — even if the UI doesn't surface them yet
- Living-relative privacy enforcement is a post-MVP feature, but the architecture must not preclude it
- Read-only share-link generation as an additive capability, not a rewrite

### Journey Requirements Summary

The five MVP journeys (1A, 1B, 1C, 1D, 2) and the post-MVP sketch (3) reveal these load-bearing capability areas. Each maps to specific Functional Requirements below.

| Capability area | Source journeys | Milestone |
|---|---|---|
| Plain-text canonical store + stable IDs + git | 1A, 1B, 1C, 1D, 2 | v0.1 (foundation) |
| GEDCOM 5.5.1 import + fidelity report (Path A) | 1C | v0.1 (blocker checkpoint) |
| MCP server (local) — minimum surface for extraction proof (Path B) | 1C | v0.1 (blocker checkpoint) |
| MCP `create_source`, `create_evidence`, `attach_to_entity`, staged writes | 1C, 1D, 2 | v0.1 (minimum) → v0.5 (production-grade) |
| Single-item review queue (approve / edit / reject + AI provenance) | 1C, 2 | v0.1 |
| Universal inbox + bulk ingest + tagging-without-ID | 1B | v0.5 |
| Source-as-first-class + region annotation + manual transcription | 1B | v0.5 |
| Three-layer evidence model + surety + provenance + reasoning notes | 1A, 2 | v0.5 |
| Backlinks (incl. tag-match-driven) | 1B | v0.5 |
| MCP write batch operations (batch IDs preserved through audit trail) | 1D | v0.5 |
| Bulk review queue (filter by batch ID + surety, accept-all, reject-all-with-reason, spot-check) | 1D | v0.5 |
| Chunked logical-operation git commits for bulk batches | 1D | v0.5 |
| Rate-limiting / session-boundary confirmation pattern (client side, documented in MCP tool docs) | 1D | v0.5 |
| Light dashboard: triage queue + recent edits | 1B | v1.0 |
| MCP server — full read/query/search surface | 1A, 2 | v1.0 |
| MCP write idempotency on retry, atomic operations | 1D, 2 | v1.0 |
| Encrypted backup + git push to private GitHub + restore-tested | (cross-cutting) | v1.0 |
| Per-entity visibility classifications (data-model-level only in MVP) | 3 (sketch) | Architecture must accommodate; UI deferred to post-MVP |
| Read-only share-link generation | 3 (sketch) | Post-MVP year 1 |
| AI-import-co-pilot (transcription, dedup, entity-linking) | 1B (Kurrent letter) | Post-MVP year 1 via MCP |
| Skills-files for agents as data | 2 | Post-MVP / architectural runway |
| Ontology layer for AI peer reasoning | 2 | Post-MVP / architectural runway |

**Architecture flags surfaced by the migration journey (1C Path B, 1D):**

- ancestry_manager must not assume Anthropic-specific capabilities. The MCP tool surface targets "MCP-capable AI client with browser primitives" — whoever provides them.
- Ancestry-hosted source-image strategy now has a third option: **(A') selective-local-pull** via AI-peer browser extraction, in addition to (A) full local duplicate, (B) hybrid link, (C) live federation. Decision deferred to architecture phase.
- Ancestry ToS § 1.3 (Aug 2025) and anti-bot exposure must be designed around: rate-limited extraction, scoped to user's own tree, manual confirmation at session boundaries. Documented as a constraint on the AI-peer client side, not enforced inside ancestry_manager.
- MCP write-quality is **load-bearing for the magic moment**, not a v1.0 polish. Production-grade staging, provenance, idempotency, and bulk review UX must be in place by v0.5.

## Innovation & Novel Patterns

### Detected Innovation Areas

The product makes four genuine innovation bets. Each is *load-bearing* — the product's defensibility depends on at least three of them holding. None are "forced creativity"; each is grounded in real gaps surfaced by the product brief's web research.

#### 1. The combination, not any single pillar

The defensible innovation is the *combination*: plain-text + git canonical store + GEDCOM-7-superset schema + three-layer evidence + artifact-first with custody chains + MCP-exposed-from-day-1 + open-source-from-day-1 + capture-before-classify ingest. Each pillar exists somewhere in the landscape (plain-text in Gramps; source-centric in Tropy; archival-grade evidence in GEDCOM-X / archival science; provenance chains in museum systems; MCP servers in Notion/Obsidian for other domains; open-source genealogy in Gramps and Charted Roots). Together — nowhere. This is the "platform-creating combination" class of innovation, not a single-feature breakthrough.

#### 2. AI as peer, not as feature or fallible assistant

The dominant industry framings of AI in genealogy products in 2025–2026 are:

- **Over-trust** — Ancestry's AI Story, MyHeritage AI Biographer auto-merging AI-generated narratives that blend verified facts with confident inferences. Ancestry's CTO has publicly conceded "AI inaccuracies are never going to go away."
- **Deeply gated sandbox** — AI is a separate surface the user has to actively visit; AI never touches the canonical record.

ancestry_manager takes a third path that has not, to our knowledge, been articulated as a positioning point in any shipping consumer genealogy product: **AI is brought into the same epistemic discipline as a human researcher.** Claims are sourced. Surety is explicit. Provenance is durable. Promotion to Conclusion is deliberate and human-approved. The system raises the bar for AI to "peer," it does not lower AI to "fallible assistant."

The technical mechanism that makes this credible:

- AI-originated writes carry mandatory provenance fields (model + version + date + prompt template)
- AI-originated writes are *staged*, never auto-committed; reviewed in a queue before commit
- AI-originated Evidence defaults to a conservative surety; promotion to Conclusion is always an explicit human action
- Audit trail captures both the AI peer's contribution and the human's decision/edit — so the chain of accountability is visible decades later

This pattern is **publishable beyond genealogy**: it applies to any research-grade data system where AI proposes facts but the human remains the editor of record. We claim the framing as a positioning point.

**Attachment-as-first-class-entity is itself an AI-peer enabler.** Treating every uploaded file (image, PDF, audio, video, transcript, GEDCOM) as a first-class entity with its own stable ID, git history, and staged-write lifecycle means AI-suggested transcript revisions, AI-extracted PDF text, and human verification all flow through the same review-queue + bulk-approve discipline that already governs entity edits. The alternative — embedding attachment metadata inside each parent entity — would either force AI-peer attachment workflows to bypass the review queue (breaking the AI-as-peer mechanism) or churn every parent entity on each attachment revision (breaking audit-trail clarity). The Attachment-entity choice preserves both.

#### 3. Browser-mediated AI extraction as part of the v0.1 acceptance

A novel migration pattern: the v0.1 blocker checkpoint requires *both* a GEDCOM 5.5.1 round-trip (Path A — established interop) *and* a non-GEDCOM extraction proof (Path B — AI peer driving a browser through MCP, recovering material the GEDCOM dropped on the floor). Treating browser-mediated AI extraction as load-bearing for *initial migration* — not as post-launch enrichment — is, to our knowledge, novel in the genealogy space.

The pattern is also broadly applicable: any product migrating from a proprietary cloud platform whose export format is documented-lossy can use this two-path approach. ancestry_manager will be a public reference implementation.

#### 4. Skills-files for agents as first-class data inside the archive (vision)

Architectural runway, not MVP scope. The aspiration: AI peers are durable, versionable, evolvable collaborators whose research/transcription/ingest *skills* live as data inside the archive itself — versioned in git, swappable, shareable. An ontology layer (richer than the GEDCOM-7-superset schema alone) lets AI peers reason correctly over the archive without re-deriving ontology each session.

This is forward-looking. We commit only to **not preclude** it in MVP architecture. We do not commit to building it.

### Market Context & Competitive Landscape

From the product brief's web research synthesis (2026), validated:

- **MCP for personal research/knowledge.** 17,000+ MCP servers tracked early 2026; Knowledge & Memory is the largest category (~283 servers). Notion shipped an official MCP server (API 2025-09-03). 45+ Obsidian MCP servers exist. **No ancestry-specific MCP server exists publicly.** Closest prior art (`mattprusak/autoresearch-genealogy`) is templates, not a server.
- **GEDCOM 7 vs GEDCOM-X.** GEDCOM 7 has slow but real adoption (RootsMagic, Gramps, Heredis, Family Historian). **Ancestry.com and Family Tree Maker still reject GEDCOM > 5.5.1 as of 2025.** GEDCOM-X is dormant outside FamilySearch's internal API. *De facto* round-trip lingua franca remains GEDCOM 5.5.1 — which is why the v0.1 checkpoint targets it.
- **Plain-text genealogy.** No longer empty space. Charted Roots and Canvas Roots (Obsidian plugins) emerged 2024–2025; mindshare is growing. **Differentiation cannot rest on plain-text alone.** Must rest on the combination.
- **Artifact provenance at family scale.** *Essentially nothing consumer-grade exists.* PastPerfect ($1k+ desktop, museum-targeted) and ArchivesSpace (institutional, heavy) are the closest off-the-shelf options. Family Tree Magazine still recommends spreadsheets and Evernote. **Strongest differentiator for ancestry_manager.**
- **AI in shipping genealogy products.** FamilySearch Full-Text Search (HTR + AI summaries, no public API), Ancestry AI Story (CTO conceded "AI inaccuracies never going away"), MyHeritage AI Biographer (quality issues with fabricated records). Validates the AI-as-peer stance — the dominant approach is failing on its own terms.
- **Commercial-cloud lock-in is hardening, not loosening.** Ancestry's August 2025 ToS § 1.3 added use-case restrictions. Plan for the interchange surface to *degrade*, not improve, over the MVP horizon.

### Validation Approach

Innovation bets need validation methodology, not optimism. ancestry_manager's validation approach:

| Innovation bet | Validation mechanism | Timing |
|---|---|---|
| The combination | v0.1 schema spec published to public repo for external review (peer eyes catch what one head misses) | v0.1 |
| The combination | First magic-moment achievement (full Ancestry tree imported, locally owned, AI peer queryable) | v0.5 |
| AI as peer (mechanism) | First end-to-end AI-peer write through staging + review + commit + audit trail | v0.1 |
| AI as peer (positioning) | Public README articulates the stance; technical writeup published alongside MVP for community feedback | v1.0 |
| Browser-mediated AI extraction (Path B) | v0.1 blocker checkpoint: one stored note + one hint + one hosted-source-image extracted by AI peer via MCP, with stable-ID anchoring and full audit trail | v0.1 |
| Browser-mediated AI extraction (scaled) | v0.5 batch-migration: hundreds of items extracted, bulk-reviewed, committed | v0.5 |
| Skills-as-data + ontology layer (vision) | Architecture phase explicitly evaluates against "does this preclude X" — not "does this build X" | Architecture phase |

The discipline is: **validate cheap before invest expensive.** v0.1's two-path checkpoint is the cheapest possible validation of the project's foundational bets. If either path fails at v0.1, rescope before nine months of features get built on top.

### Risk Mitigation

This subsection covers fallbacks for the four innovation bets specifically. Project-level technical, market, and resource risks are tracked separately in *Project Scoping & Phased Development > Risk Mitigation Strategy*.

Each innovation bet has a fallback if the bet doesn't pan out.

- **If the combination doesn't feel novel enough** — open-source-from-day-1 means the schema spec and MCP tool definitions still have value as *contributions* to the broader plain-text-genealogy ecosystem (Charted Roots, Canvas Roots, future entrants). The work is not wasted.
- **If AI-as-peer is hard to operationalize** (e.g., review queue becomes a bottleneck, AI writes are too noisy to triage) — fallback is "AI as query-only in MVP." The read-only MCP surface still delivers significant value (Journey 1A). The peer-write surface can be deferred to a later release.
- **If browser-mediated AI extraction (Path B) fails at v0.1** — fallback is manual re-creation of the 30% non-GEDCOM gap. Mark already does this manually today; the product would simply not solve that subproblem in MVP. v0.5 magic moment becomes "tree imported via GEDCOM" rather than "tree imported in full." Genuine but not catastrophic.
- **If Ancestry ToS / anti-bot blocks browser extraction** — same fallback as above. Architecturally, ancestry_manager is unaffected; the limitation is on the AI-peer client side.
- **If skills-as-data + ontology layer (vision) never crystallizes** — the MVP does not depend on either. The architectural-runway commitment is "do not preclude," not "build." Cost of preserving optionality is low.
- **If MCP standard evolves or fragments** — the application's MCP server is decoupled from the canonical store (both read/write the plain-text files; the MCP server is a thin adapter). Swapping protocols later is feasible.
- **If commercial-cloud interchange degrades further** — assumed in the plan ("interchange surface will *degrade*, not improve, over the MVP horizon"). The product's defensibility *increases* as cloud lock-in hardens, not decreases.

The general pattern: **defensibility comes from disciplined design, not from secrecy or unique technical brilliance.** The biggest risk is not "can we build this" — it is "will we ship the foundation cleanly enough that the horizon items remain reachable." Mitigation: phased v0.1 → v0.5 → v1.0 delivery, with v0.1 as the foundational checkpoint that gates everything.

## Web Application Specific Requirements

### Project-Type Overview

ancestry_manager is a self-hosted, single-user web application running on the user's own machine (`localhost`), backed by a plain-text canonical store on disk and a co-resident MCP server in the same Node process. The web UI is the primary surface for human interaction (capture, browse, edit, review queue, dashboard); the MCP server is the surface for AI peers (read, query, search, staged writes — every write surfaced in the web UI's review queue).

Both surfaces read and write the same plain-text markdown files; both share the same SQLite or DuckDB derived index (rebuildable from the markdown). The web UI never bypasses the data-access layer that the MCP server uses, so write semantics (validation, surety defaults, provenance, audit-trail commits) remain identical across surfaces.

### Technical Architecture Considerations

- **Process topology:** One Node + TypeScript process hosts both the web app (HTTP server + React/MUI UI bundle) and the MCP server (local-only, stdio or local socket transport). Co-resident — not separate services. Both surfaces share an in-process data-access library that is the single point of read/write to the plain-text store + derived index.
- **Canonical store:** Plain-text markdown files on disk, one file per entity, with YAML frontmatter for stable IDs and structured metadata. Files are truth.
- **Derived index:** SQLite or DuckDB. Rebuildable from the markdown at any time. Used for full-text search, graph queries, backlinks, smart-group evaluation. Index choice deferred to architecture phase.
- **Offline-first.** No external network dependency for any MVP feature. `git push` to GitHub is the only outbound call, and only when the user initiates it (or on a configurable schedule). The product runs fully offline by default. AI peers reach the system through the local MCP server; their *own* network calls (web research, browser control) happen in the AI client, not in ancestry_manager.
- **No authentication / authorization in MVP.** The web app binds to `localhost` only and assumes single-user trust. Post-MVP year-1 (read-only share links, multi-user editing) introduces auth — but MVP must not bake in single-user-only assumptions in the data model (per-entity visibility classifications must be representable).

### Browser Matrix

Single-user, developer-controlled environment. We optimize for modern evergreen browsers and explicitly do not target legacy.

- **Targeted (tested):** latest stable Chrome / Edge (Chromium), latest stable Firefox, latest stable Safari. The user runs on macOS primarily.
- **Best-effort:** Chromium-based browsers within the last 2 stable releases.
- **Not targeted:** Internet Explorer (any version), pre-Chromium Edge, Safari < 16.
- **Phones (Rootline 2.0, 2026-12-30):** current Safari on iOS and Chrome on Android are supported for browsing and editing from 360px wide (docs/ui/ui-rules.md §Phones). Email-to-inbox / iOS Shortcut capture stays as an extra path.

### SPA vs MPA

**Single-page application (SPA), client-side rendering.** React + MUI per the brief. Routing client-side. Server is a thin JSON API plus static asset serving for the SPA bundle. Justification:

- Single-user, localhost target — no SEO need, no first-paint cold-start cost worth a multi-page architecture.
- Rich interactivity (region annotation on scans, bulk inbox triage, review queue UX, embedded query result panels) is much cheaper to build as a SPA.
- The MCP server already requires a long-running Node process; adding a JSON API to that same process is essentially free.

### SEO Strategy

**N/A.** Content is private, single-user, and served from `localhost`. No public surface to index. We explicitly do not invest in SEO.

(Post-MVP year-1: read-only share links *do* introduce a limited public surface. SEO concerns at that point will be limited — share links are unlisted and not indexable by default. To be revisited if/when share links ship.)

### Real-Time / Concurrency

**Not required in MVP.** Single-user, single-session per user. There is no collaborative editing, no live notification stream, no multi-tab synchronization concern beyond what a normal SPA handles.

The one place near-real-time matters: **the review queue should auto-refresh when new MCP-staged writes arrive.** A simple polling loop or server-sent events stream is sufficient. WebSocket infrastructure is not justified.

### Performance Targets

Targets are scoped to *the user's actual archive size*, not arbitrary benchmarks. Realistic MVP-horizon corpus: low thousands of people + sources + artifacts (the Ancestry tree, plus trip scans, plus artifacts), with full file-content scans growing over time as Sources accumulate scan images.

| Operation | Target | Notes |
|---|---|---|
| Cold-start application launch | ≤ 5s to first interactive page | Includes index-rebuild check; full rebuild only if files have changed since last index commit |
| Person page open | ≤ 200ms p95 | Reads the markdown file + resolves backlinks + evaluates surety from frontmatter |
| Full-text search across corpus | ≤ 500ms p95 at 5k entities | Backed by the derived index; SQLite FTS5 or DuckDB equivalent |
| Smart Group evaluation (saved query) | ≤ 1s p95 at 5k entities | Index-backed query |
| Universal inbox bulk drag-drop ingest (84 photos) | ≤ 30s for ingest + stable-ID assignment + EXIF capture; further classification happens later | Source files copied/linked, frontmatter stubs created |
| GEDCOM 5.5.1 import (full Ancestry tree, ~5k entities) | ≤ 5 min including fidelity report | Acceptable for a once-or-twice operation |
| Index rebuild from canonical store | ≤ 2 min at 5k entities | Should be infrequent — only after manual file edits, restore from backup, or schema migrations |
| MCP query operation (steady-state) | ≤ 500ms p95 for typical reads | Same path as web UI's data-access layer |
| MCP staged write commit (single) | ≤ 1s including git commit | Not user-blocking — staged writes accumulate in queue, commit on user approval |
| Bulk review queue: load 500 staged items | ≤ 2s | Pagination acceptable beyond first 500 |

If any target slips badly at the user's actual corpus size, the derived-index choice (SQLite vs DuckDB vs in-memory) is the first lever. Plain-text store remains canonical regardless.

### Accessibility

**MVP target: not a priority** — single-user, the user is the developer, no accessibility requirement to meet. We will not invest in WCAG compliance for MVP.

**However**, the architecture must not preclude reasonable accessibility for post-MVP family-share-link recipients (Persona 3 sketch, *User Journeys*):

- Use Material UI components (which carry baseline ARIA semantics) rather than handcrafted controls
- Keep semantic HTML — `<button>` not `<div onclick>`, `<nav>` for navigation, headings in order
- Keyboard navigability for primary flows (review queue, inbox triage)
- Don't bake in mouse-only interactions

This is "do not preclude," not "build to WCAG AA." Year-1 share-link rollout will revisit and invest if family members need accommodations.

### Implementation Considerations

- **Build/dev tooling:** Standard Node + TypeScript stack. Vite or similar for the React SPA build. Single `npm run dev` should bring up both the web app + MCP server in one process. To be finalized in architecture phase.
- **No native desktop wrapper in MVP.** No Electron, no Tauri. The web app runs in the user's existing browser. Lower install burden, fewer cross-platform surprises, smaller dependency surface.
- **Cross-platform via browser.** macOS is the primary target (the user's daily driver), but the Node + browser combination should run unmodified on Linux and Windows. We commit to Linux + macOS in MVP testing; Windows is best-effort.
- **No telemetry, no analytics, no tracking.** Personal-use, FOSS. No outbound network calls beyond user-initiated `git push`.
- **License placeholder:** TBD between MIT and Apache 2.0 (open decision). Block on this before the first public commit.
- **Repository topology:** application code in a public GitHub repo from the first commit; the user's actual genealogical data lives in a *separate private* repo. Both use the same on-disk layout — the public repo includes example/seed data only, never real ancestors.
- **Configuration:** plain-text config file (TOML or YAML) checked into the user's *data* repo, not the application repo. Lets the user version config alongside data.

## Project Scoping & Phased Development

### MVP Strategy & Philosophy

**MVP approach: foundation-first, experience-completeness-second.**

This is a hybrid of two MVP philosophies. *Foundation-first* because the brief's five irreducibles (plain-text + git, three-layer evidence, capture-before-classify, artifacts-first, AI-as-peer-substrate) are non-retrofittable — getting them wrong cascades into every later phase. *Experience-completeness-second* because the magic moment requires the experience to be whole enough that the user actually stops using Ancestry as primary. A foundation-only MVP that nobody can use as their daily research surface fails the magic-moment test.

The phased structure resolves the tension:

- **v0.1** validates the foundation cheaply, *before* building experience on top. Two-path acceptance: GEDCOM 5.5.1 round-trip *and* AI-peer non-GEDCOM extraction. If either fails, rescope. ~2 weekends.
- **v0.5** is the consolidation MVP. Web app over the validated foundation; enough experience completeness that the user can stop using Ancestry as primary. ~4–6 months.
- **v1.0** is the full MVP. MCP server matured to production-grade with bulk operations, dashboard, encrypted backup with restore-test, and the open-source release artifacts (schema spec, MCP tool definitions, README, license). ~12–18 months total.

**Critical questions answered:**

- *What's the minimum that would make the user say "this is useful"?* v0.5: full Ancestry tree imported, locally owned, Sources annotated, AI peer queryable through MCP.
- *What's the fastest path to validated learning?* v0.1's two-path checkpoint. Both paths must clear before any v0.5 work begins. This is the cheapest possible validation of the project's foundational bets.
- *What would make the open-source community say "this has potential"?* v1.0: published schema spec + MCP tool definitions + README articulating the AI-as-peer stance, backed by a real working implementation.

**Resource requirements:** solo developer (the user himself), ~8–12 hours/week, no employees, no contractors, $0 marginal cost (FOSS dependencies, free GitHub). Realistic full-MVP timeline: 12–18 months.

### MVP Feature Set — Phase Map

The complete MVP feature inventory has been documented in *Success Criteria > Product Scope* and *User Journeys > Journey Requirements Summary*. This section synthesizes the phase boundaries; it does not duplicate the inventory.

#### v0.1 — Foundation & Two-Path Acceptance (~2 weekends)

The **only** v0.1 work that proceeds before the two-path checkpoint clears:

- File-system convention: directory layout per entity type, file per entity
- Stable opaque ID convention in YAML frontmatter (e.g., `P-0241`)
- Inline citation syntax (e.g., `[[source:S-0042]]`)
- Schema spec authored as a written document and **published to the open-source repo before any UI code** (highest-leverage decision, gets external eyes early)
- Git init, README scaffolding, license placeholder

The **two-path checkpoint** (blocker for all subsequent work):

- **Path A:** Ancestry → GEDCOM 5.5.1 → ancestry_manager → GEDCOM round-trip with structured fidelity report (markdown, committed)
- **Path B:** AI-peer non-GEDCOM extraction proof — one stored note + one hint + one Ancestry-hosted source image, extracted by Claude Desktop via browser control, ingested through MCP with stable-ID anchoring and full AI provenance

If either path fails, **rescope at v0.1, not at v0.5 or v1.0.**

Once the checkpoint clears: migrate one person and one artifact by hand to prove the workflow.

#### v0.5 — Consolidation MVP (~4–6 months)

The user can stop using Ancestry as primary. Magic-moment achievement.

- Web app: Node + TypeScript backend, React + MUI frontend, reading/writing the plain-text store
- Ancestry GEDCOM 5.5.1 import + display + visible tree
- Three-layer evidence model + statement-level provenance + surety + conflict preservation operational
- Source-as-first-class with photo-of-source primary, region annotation, manual transcription
- Attachment-as-first-class (multi-format): PDFs, audio, video, plain-text transcripts, and GEDCOM files all uploadable, viewable inline, and referenceable by Source/Artifact/Person/Event via stable Attachment IDs. PDF text and transcript content indexed into full-text search. (Foundation + Preview phases of the three-phase attachment rollout land in v0.5; OBJE round-trip in v1.0.)
- Artifact-as-first-class with provenance chain + custody tracking + acquisition records
- Universal inbox + bulk drag-drop ingest + tagging-without-ID
- Place hierarchy with temporal validity, date precision and ranges, disambiguation pages
- Basic categories
- **MCP write-quality production-grade by v0.5** (pulled forward from v1.0 by Journey 1D's bulk-migration use case). Batch operations + bulk review queue UX + chunked logical-operation git commits + idempotency-on-retry.

#### v1.0 — Full MVP (~12–18 months total)

- Smart Groups (saved searches as folders) + full-text search + categories + backlinks + light embedded queries
- Light dashboard (triage queue + recent edits)
- MCP server full read/query/search surface matured
- Edit history + audit-trail-protected merges
- Encrypted backup with **restore-tested** workflow
- GEDCOM 7 OBJE round-trip: Attachments preserved on both export and import (third and final phase of the attachment rollout)
- Attachment maintenance tooling: orphan-detection + dedup-detection (audit-only, human-gated)
- Email-to-inbox / iOS Shortcut mobile capture
- All six MVP design principles operationalized
- Open-source release artifacts complete: README + schema spec + MCP tool definitions + license selected and applied

### Post-MVP Horizons

Per the brief, mapped from journeys and step-4 capability summary.

#### Year 1 Post-MVP (~12–24 months from project start)

- MediaWiki migration tool (sunsets the user's existing self-hosted wiki)
- Privacy classifications + read-only family-share links (Persona 3 path)
- AI-import-co-pilot via MCP (German Kurrent transcription, entity-linking, duplicate detection — all routed through Claude Desktop)
- Photos & albums (face clustering via MCP + Claude vision; basic map view)
- GEDCOM 7 export interop maturity

#### Year 1–2 Post-MVP

- Multi-user collaborative editing with conflict-resolution UI
- Family invitations; talk pages per person; watchlists with diff notifications
- Living-relative privacy enforcement

#### Year 2–3 Post-MVP / Vision

- **Ontology layer for AI peer reasoning** — semantic layer richer than GEDCOM-7-superset alone; load-bearing for skills-as-data
- **Skills-files for agents as first-class data inside the archive** — versionable, swappable, evolvable peers
- Hypothesis branches + named git-tag snapshots
- Remote MCP support
- ESM-compliant citation export
- Plugin ecosystem
- The open-source schema and MCP tool definitions hardening into a *de facto* interop standard

### Risk Mitigation Strategy

This is the project-level risk register (technical, market, resource). Innovation-bet fallbacks (what to do if the four innovation bets don't pan out) are tracked separately in *Innovation & Novel Patterns > Risk Mitigation*.

#### Technical Risks

| Risk | Mitigation | Trigger to act |
|---|---|---|
| GEDCOM 5.5.1 round-trip too lossy (Path A) | v0.1 fidelity report quantifies; rescope at v0.1 if loss exceeds threshold | If > 30% material loss, reassess MVP |
| Browser-mediated AI extraction (Path B) blocked by Ancestry ToS / anti-bot | Path B fallback: manual recreation of non-GEDCOM gap; v0.5 magic moment becomes "tree imported via GEDCOM only" | If Path B blocked at v0.1, document and proceed without it |
| Schema design wrong (highest-leverage decision) | Written spec published to open-source repo before any UI code; external eyes review | Continuous — schema iteration is a v0.1+ activity |
| MCP write-quality pulled to v0.5 introduces schedule slip | Treat MCP-write as an explicit v0.5 acceptance gate, not a stretch goal | If 6 months into v0.5 work and MCP-write-quality still rough, descope MCP bulk ops to v1.0 |
| Plain-text + git scaling beyond low-thousands of entities | Derived index (SQLite or DuckDB) is canonical first-line answer; rebuildable from files | If index queries exceed performance targets at user's actual corpus |
| Bulk review queue becomes the bottleneck | Bulk ops UX in v0.5 acceptance (filter by batch ID, accept-all, surety-aware sort) | If 90-min review for 700-write batch (Journey 1D target) is exceeded |
| MCP standard fragments or evolves | MCP server is a thin adapter over the data-access library; swappable | If a major MCP-standard break ships during MVP horizon |

#### Market / Adoption Risks

This is FOSS personal-use, not a commercial product. "Market risk" is more accurately *open-source adoption risk* — does the published reference implementation seed an interop standard, or sit unused?

- **Risk:** Schema spec + MCP tool definitions get no external traction.
- **Mitigation:** Open-sourcing from day 1 is *additive* — even with zero external adoption, the user gets a fully-functional personal archive. The reference-implementation outcome is a stretch goal, not a load-bearing success criterion. Defensibility comes from the artifacts being public and durable, not from adoption metrics.
- **Trigger to act:** None during MVP. Revisit at year-1 post-MVP if there's a competitive lock-in shift (e.g., Ancestry tightens further, a credible open-standard alternative emerges).

#### Resource Risks

Solo developer + 8–12 hrs/week is the most fragile dimension of the plan.

| Risk | Mitigation |
|---|---|
| Solo burnout over 12–18 month horizon | Phased milestones with real shipping points (v0.1, v0.5, v1.0). Each phase has a usable end-state — not a death-march to v1.0. v0.1 ships in ~2 weekends; v0.5 is independently usable. |
| Cadence drops below 8–12 hrs/week | Phased structure absorbs slip — slippage extends the calendar, doesn't break the plan. v0.1 is the only hard gate. |
| Sole developer is also sole user — no second pair of eyes on schema | Schema spec is published to open-source repo as a v0.1 deliverable specifically to invite external review. |
| MCP write-quality pull-forward (v1.0 → v0.5) is 3–4 months of risk on a 12–18 month plan | Bound the v0.5 MCP-write scope to "production-grade for the migration use case" only — not full read/query/search surface. Full read/query/search remains v1.0. |
| Single-user MVP becomes single-user-forever (motivation drops post-MVP) | Year-1 post-MVP horizon (MediaWiki migration, share links, AI-import-co-pilot) is sequenced specifically so each item delivers value to the existing user, not just to hypothetical future family members. |
| Scope creep eating into the 8–12 hrs/week budget | The "Six MVP design principles" charter and the explicit "Out of MVP" list in *Success Criteria > Product Scope* serve as scope discipline. Re-read them when adding work. |

#### Cross-cutting Risk Posture

The general posture: **ship the foundation cleanly enough that the horizon items remain reachable.** The biggest risk is not "can we build this" — it is "do we ship the v0.1 → v0.5 foundation in a state that supports the year-2–3 vision (ontology layer, skills-as-data, multi-user) without architectural retrofit."

The phased structure is itself the primary risk mitigation — each phase has a usable shipping state, and v0.1 specifically is the cheapest possible validation of the project's foundational bets.

## Functional Requirements

This is the capability contract. Each FR is a testable, implementation-agnostic capability. UX design, architecture, and epic breakdown derive from this inventory; anything not listed here will not exist in the final product unless explicitly added.

### Canonical Storage & Identity

- **FR1:** User can store all archive data as plain-text markdown files on local disk, with one file per entity.
- **FR2:** System assigns a stable opaque ID to every entity (Person, Place, Source, Artifact, Event) on creation.
- **FR3:** System guarantees stable IDs survive renames, merges, and refactors — IDs are never re-used, never mutated.
- **FR4:** System commits every change to canonical storage to git with a structured, meaningful commit message.
- **FR5:** System maintains a derived index that is fully rebuildable from the canonical markdown files.
- **FR6:** User can rebuild the derived index from the canonical files at any time.
- **FR7:** System publishes a GEDCOM-7-superset native schema as a written specification before any UI code ships.

### Evidence & Provenance Model

- **FR8:** User can record a fact at one of three layers — Source (the document), Evidence (claim as observed), or Conclusion (user's inference) — without collapsing them into a single layer.
- **FR9:** User can attach a surety level (negligible / low / medium / high / certain) to every Conclusion and Evidence claim.
- **FR10:** User can preserve conflicting Evidence on the same fact rather than choosing one — both are retained with reasoning notes.
- **FR11:** User can attach statement-level provenance (start time, end time, source attribution, certainty, recorder, recording date) to every fact.
- **FR12:** User can rank multiple statements on the same fact (preferred / normal) without deleting non-preferred statements.
- **FR13:** User can write reasoning notes explaining why a Conclusion was inferred from underlying Evidence, including which Evidence is preferred and why.
- **FR14:** System defaults typed user input to "Conclusion with attached Source"; promotion to Evidence (or other layers) requires no more than one explicit action.

### Sources & Artifacts

- **FR15:** User can create a Source as a first-class entity with its own page, distinct from any Person it references.
- **FR16:** User can attach one or more files (image, PDF, audio, video, plain-text transcript, GEDCOM, or generic binary) to a Source as its primary or supporting content.
- **FR16a:** Attachments are first-class entities with a permanent stable ID. The same file (e.g., one parish-register scan) can be referenced by multiple Sources, Artifacts, Persons, or Events without on-disk duplication.
- **FR16b:** User can reference an existing Attachment from any Source, Artifact, Person (as portrait), or Event via the Attachment's stable ID, optionally with a role label and caption.
- **FR16c:** System extracts text content from uploaded PDFs and indexes it into the full-text search corpus, making PDF body content searchable alongside markdown narrative.
- **FR16d:** User can attach a plain-text transcript to any Source as a separate attachment; transcript content is indexed into full-text search.
- **FR16e:** System validates every uploaded file against a per-kind allowlist (content-detected MIME type, file extension, and size cap); files failing any check are rejected at upload time.
- **FR17:** User can draw a region on a Source's image attachment and attach a transcription, claim, or note to that specific region rather than the whole document. Region annotation on non-image attachments (e.g., PDF page+region) is out of MVP scope.
- **FR18:** User can retain a Source with no transcription, no Person assignment, and only a tag — the Source remains a fully valid record in this state.
- **FR19:** User can create an Artifact as a first-class entity with a permanent accession ID.
- **FR20:** User can record an Artifact's provenance chain (made-by → owned-by → inherited-by → currently-held-by) with dates, evidence, and photos at each link.
- **FR21:** User can record acquisition records on an Artifact (when, how, from whom each transition happened, with backstory note).
- **FR22:** User can model Places as first-class entities with temporal validity (e.g., a single place known by different names across time, such as Königsberg / Kaliningrad).
- **FR23:** User can record dates with precision and ranges (exact, circa, before, after, between) and surety levels.
- **FR24:** User can create Disambiguation pages for entities sharing common names.

### Capture & Ingest

- **FR25:** User can drop a folder of files into a universal inbox via the web UI and receive Source stubs with auto-generated stable IDs.
- **FR26:** System captures EXIF metadata (date taken, GPS coordinates, etc.) on inbox ingest where present, and preserves it as Source metadata.
- **FR27:** User can apply tags in bulk to multiple inbox items in a single operation.
- **FR28:** User can capture material to the inbox via email (forwarding to a configured address) or via iOS Shortcut writing to a synced folder.
- **FR29:** User can import an Ancestry.com GEDCOM 5.5.1 file into the archive.
- **FR30:** System produces a structured GEDCOM 5.5.1 import fidelity report (markdown, committed alongside the imported data) listing every field and record landed, dropped, or transformed.
- **FR31:** System preserves original Ancestry record IDs on imported entities so they can be re-reconciled with the source platform.
- **FR32:** User can export the canonical archive as GEDCOM 7 with documented lossiness.
- **FR32a:** GEDCOM 7 export preserves every Attachment as an OBJE multimedia record, and GEDCOM 7 import ingests OBJE records as Attachment entities — round-trip is lossless for the Attachment shape.

### Search & Discovery

- **FR33:** User can perform full-text search across the entire canonical store.
- **FR34:** User can save a search as a Smart Group whose results auto-update as the corpus changes.
- **FR35:** User can browse cross-cutting Categories (hierarchical and overlapping) without forcing entities into a single category.
- **FR36:** User can navigate Backlinks from any entity to every other entity that references it.
- **FR37:** System surfaces tag-match-driven Backlinks (e.g., a Source tagged for a place/event surfaces on people connected to that place/event) without requiring explicit links.
- **FR38:** User can embed a Smart Group or query result inline on an entity page.

### MCP / AI-Peer Integration

- **FR39:** System exposes a local MCP server co-resident with the web app, sharing the same data-access library and reading/writing the same canonical store.
- **FR40:** AI peer can call MCP tools to read entities, query the corpus by structured criteria, and search content.
- **FR41:** AI peer can call MCP tools to create new entities (Source, Evidence, Note, Artifact stub, etc.) and link them to existing entities by stable ID.
- **FR42:** AI peer can call MCP tools to update existing entities (change surety, add Evidence, attach Source, edit reasoning notes) — all writes are staged, never auto-committed.
- **FR43:** System requires AI provenance fields (model identifier + version + UTC date + prompt template) on every AI-originated write.
- **FR44:** System defaults AI-originated Evidence surety to a conservative level (medium or lower); promotion of AI-originated Evidence to a Conclusion is always an explicit human action.
- **FR45:** User can review every staged AI write in a dedicated review queue surface in the web UI.
- **FR46:** User can approve, edit, or reject any staged AI write before it commits to canonical storage.
- **FR47:** User can attach a reasoning note to any approval, edit, or rejection decision.
- **FR48:** AI peer can submit writes in batches with a shared batch ID.
- **FR49:** User can filter the review queue by batch ID, surety, AI peer identity, or entity type.
- **FR50:** User can accept, reject-with-reason, or spot-check sample any subset of a staged batch.
- **FR51:** System commits approved AI writes to git in chunked logical-operation commits that preserve batch ID and AI provenance on every committed write.
- **FR52:** System auto-refreshes the review queue when new staged writes arrive.
- **FR53:** System enforces idempotency on retry for MCP write operations (a retried write that has already been processed must not duplicate).

### Audit, Backup & Durability

- **FR54:** System produces a complete audit trail in git for every change to the canonical store, including human and AI provenance and reasoning notes.
- **FR54a:** User can run a maintenance command that lists every Attachment file on disk not referenced by any entity, and deletes selected orphans only on explicit user confirmation.
- **FR55:** User can revert any merge, change, or commit using standard git operations.
- **FR56:** User can push the canonical store to a private remote git repository (e.g., GitHub) for off-machine backup. In server mode (v1.5, ADR-P5) the system also pushes on a schedule, fetching first; when GitHub has conflicting changes it stops pushing, keeps every commit locally and alerts the owner.
- **FR57:** System produces an encrypted local backup snapshot suitable for off-machine storage.
- **FR58:** User can perform a full restore from an encrypted backup snapshot and verify content integrity afterward.
- **FR59:** System enforces audit-trail-protected merges: every merge of two entities is reversible and requires explicit reasoning.
- **FR60:** System surfaces every change to user-entered data before commit — no silent autocorrect.
- **FR61:** System publishes a public open-source repository containing application code, schema specification, and MCP tool definitions.
- **FR62:** System carries a clearly stated open-source license (MIT or Apache 2.0).
- **FR63:** System keeps the user's private genealogical data in a repository separate from the application code repository.

### Web App Surface & System Behavior

- **FR64:** User can interact with the canonical store through a single-page React + Material UI web application.
- **FR65:** System binds the web application to localhost by default. From v1.5, the web application and REST API may be exposed on a network only when authentication is on (ADR-P4); with auth off, only the token-protected MCP endpoint may be (Story 11.4).
- **FR66:** System runs fully offline in MVP — no MVP feature requires an outbound network call other than user-initiated git push. From v1.5, local mode stays fully offline (binaries through the verified cache and outbox); server mode needs network access for git fetch/push and the S3-compatible blob store.
- **FR67:** User can view a light dashboard surfacing the inbox triage queue and recent edits.
- **FR68:** System represents per-entity visibility classifications (private / family-only / public) in the data model, even though the web UI does not surface them in MVP.
- **FR69:** System never charges for, paywalls, or otherwise gates core data integrity features (export, history, raw access, backup) regardless of any future monetization.
- **FR70:** System never surfaces AI suggestions or hints as an interruption stream — AI-originated proposals appear only in the explicit review queue surface.
- **FR71 (v1.5):** The owner can turn on authentication and manage users with the roles owner, editor and viewer. Each HTTP operation and MCP tool is allowed or refused by one permission table, and anything not listed is refused. With authentication off (the default), the app behaves as a single-user local app with no login (ADR-P4, Epic 27).
- **FR72 (v1.5):** Each user can create and revoke personal API and MCP tokens with the scopes read, write and approve, always capped by the user's current role. AI writes made with a token record the user as well as the agent (ADR-P4, Story 27.4).
- **FR73 (v1.5):** Everyone with an account (owner, editor or viewer) and their tokens can read the whole archive, including living people; roles limit only what they can change. Share-link recipients never see living people: people presumed living (no death fact and born within 100 years, no birth year, or explicitly marked living, unless explicitly marked deceased) appear as a "Living" placeholder so the tree keeps its shape, and content linked to them is withheld (ADR-P4, Story 27.5).
- **FR74 (v1.5, phase C):** The owner can create anonymous, read-only, expiring and revocable share links scoped to one person, a family line of up to 10 generations, or a saved view, with the living-person filter always applied (ADR-P4, Story 27.6).
- **FR75 (v1.5):** Binary attachments are stored in a content-hash blob store (S3-compatible, such as Cloudflare R2, or a local folder), deduplicated by SHA-256. The data repository holds only text records that reference them. Local mode keeps working offline through a verified read-through cache and an upload outbox (ADR-P1, Epic 26).
- **FR76 (v1.0):** User can produce a complete export of the archive (git bundle of all branches and tags, every blob, and a checksummed manifest) and restore it into a fresh location, with the restore verified before use: refs, counts, full index build and `git fsck` (Story 26.8).
- **FR77 (v1.5):** User and AI agents can create named snapshots of the archive (with reasoning), browse the whole archive read-only as it was at a snapshot, and compare any record with a snapshot field by field (ADR-P6, Stories 29.2, 29.3).
- **FR78 (v1.5):** User and AI agents can open branches beside main (an agent's import, a hypothesis, a family member's workspace) and work on several at once, on the Mac and on the server; writes on a branch apply at once with full provenance and reach main only through review, while proposals on main still go through staging (ADR-P6, Stories 29.4, 29.5, 29.8, 29.9).
- **FR79 (v1.5):** A reviewer (human or agent with the approve permission) can merge a branch into main entity by entity: changes are shown per field, conflicts are resolved per field, the merged result is checked (references exist, relations hold both ways, at most two parents, no cycles), and each entity's decision and reasoning are recorded in the single commit that applies the merge, which can be reverted with standard git (ADR-P6, Stories 29.6, 29.7).
- **FR80 (v1.5):** The app can run as a self-hosted server: one Docker container on the user's own always-on machine, reachable on the home network with authentication on. Settings, app state and the git checkout live on mounted volumes, never inside the container, and one server copy is the primary writer (ADR-P5, Epic 28). Remote access and cloud hosting follow later (Epic 30).
- **FR81 (v1.5):** A new server install can be configured entirely from the browser through a first-run setup: owner account, data repository (clone with a generated deploy key, existing checkout, or empty), blob store (tested before saving) and basics. Values set by environment variables or the config file override the setup and appear locked; secrets are never shown again after saving (ADR-P5, Story 28.6).

## Non-Functional Requirements

NFRs specify *how well* the system performs, not what it does. Categories not relevant to this product (scalability beyond the user's actual corpus size; WCAG accessibility in MVP) are deliberately omitted.

### Performance

Performance targets scoped to the user's actual archive size. Detailed targets are in *Web Application Specific Requirements > Performance Targets*; the headline NFRs:

- **NFR1:** Cold-start application launch produces a first interactive page within ≤ 5 seconds at 5,000-entity corpus.
- **NFR2:** Person page open completes within ≤ 200ms p95 at 5,000-entity corpus.
- **NFR3:** Full-text search across the corpus returns first results within ≤ 500ms p95 at 5,000-entity corpus.
- **NFR4:** Smart Group evaluation returns within ≤ 1 second p95 at 5,000-entity corpus.
- **NFR5:** GEDCOM 5.5.1 import of a full ~5,000-entity Ancestry tree completes within ≤ 5 minutes including fidelity report generation.
- **NFR6:** MCP query operation completes within ≤ 500ms p95 for typical reads.
- **NFR7:** Bulk review queue loads its first 500 staged items within ≤ 2 seconds.

Performance degrades gracefully beyond 5,000 entities; the derived index is the primary lever for sustained performance at larger corpora.

### Reliability & Long-term Durability

This product's central value proposition is durability over decades, not five-nines uptime. NFRs reflect that.

- **NFR8:** Canonical data files are readable by any standard text editor without requiring ancestry_manager itself to be installed or running.
- **NFR9:** Schema specification is published as a public open-source document, sufficient for an independent implementation to read and write the canonical store, before any UI code ships.
- **NFR10:** The full canonical archive can be restored to a working state from a fresh clone of the user's data git repository alone, with no application-side state required.
- **NFR11:** Git commits to the canonical store are atomic — a partial or interrupted operation never leaves the canonical store in a corrupt or partially-applied state.
- **NFR12:** Encrypted local backup snapshots are restore-tested at least once before v1.0 ships, and restore validation is a documented operational procedure thereafter.
- **NFR13:** Stable opaque IDs assigned to entities are guaranteed unique across the full archive lifetime; no ID is ever re-used or re-assigned.
- **NFR14:** Application uptime is best-effort, single-user, no SLA. Crash recovery is bounded by git's transactional semantics: any approved change either committed cleanly or did not commit at all.
- **NFR15:** No MVP feature requires an outbound network call other than user-initiated `git push`. The application remains fully functional with no internet connectivity.
- **NFR15a:** Per-kind size caps enforced at upload time: image ≤ 50 MB, PDF ≤ 100 MB, audio ≤ 200 MB, video ≤ 500 MB, plain-text ≤ 25 MB, GEDCOM ≤ 100 MB, generic binary ≤ 100 MB. Soft warnings surface at ~50% of each hard cap.
- **NFR15b:** Application surfaces a warning when the data repository exceeds 2 GB total size, and a stronger recommendation when it exceeds 5 GB — no automatic action; the user retains full control.
- **NFR15c:** System records a SHA-256 hash of every Attachment file at upload time; integrity verification reports any file whose disk content no longer matches its recorded hash.

### Security & Privacy

The product handles uniquely sensitive data — family genealogical research including names, dates, and stories of living relatives — but the operating posture (single-user, localhost, self-hosted, no telemetry) collapses most conventional security threat models. NFRs focus on what genuinely matters.

- **NFR16:** The web application binds to `localhost` by default; no remote network port is exposed unless the user enables it. A network bind that serves the web application or REST API requires authentication to be on (v1.5, ADR-P4).
- **NFR17:** Encrypted local backup snapshots use a strong, modern symmetric encryption standard (e.g., AES-256-GCM or equivalent), with the key derived from a user-supplied passphrase via a current-best-practice KDF.
- **NFR18:** Outbound network calls (only: user-initiated `git push`) use TLS for transport.
- **NFR19:** The application performs no telemetry, analytics, error reporting, or usage tracking — no outbound network calls beyond NFR18.
- **NFR20:** The user's private genealogical data is stored in a separate repository from the application code; the application code repository is public, and the data repository is the user's responsibility to keep private.
- **NFR21:** Data sovereignty: the user owns the canonical files outright.
  - Text records live in the user's git repository.
  - Binaries may live in an S3-compatible object store **whose account the user owns** (v1.5, ADR-P1).
  - A complete export (git bundle + every binary + checksummed manifest) is always available at no cost.
  - Switching storage provider needs only a configuration change and a copy.
  - Removing ancestry_manager does not remove or encrypt the user's data.
- **NFR22:** Per-entity visibility classifications (private / family-only / public) are representable in the data model in MVP, even if the web UI does not enforce them. Architecture must not preclude post-MVP enforcement for living-relative privacy.

### Integration & Interchange

Integration is unusually load-bearing for this product: the MCP server is a primary surface, GEDCOM is the only currently-viable cloud interchange, and git is the durability foundation.

- **NFR23:** The MCP server adheres to the Anthropic Model Context Protocol specification at the version pinned by the project; protocol changes are treated as breaking and version-bumped accordingly.
- **NFR24:** MCP tool definitions are published in the open-source repository as machine-readable schemas alongside their human-readable documentation.
- **NFR25:** The MCP server implementation does not assume a specific AI client (e.g., Claude Desktop). Any MCP-capable AI client conforming to the pinned protocol version is a valid caller.
- **NFR26:** GEDCOM 5.5.1 import accepts files conforming to the published GEDCOM 5.5.1 specification and produces a structured fidelity report documenting any deviation, loss, or transformation.
- **NFR27:** GEDCOM 7 export produces files conforming to the latest published GEDCOM 7.x specification at the time of release; lossiness relative to the canonical store is documented.
- **NFR28:** The application uses standard `git` operations only — no custom git extensions, custom transports, or non-standard ref structures — so the canonical store is operable with any standard git client. Everything the app keeps lives under `refs/heads/*` or `refs/tags/*` (any clone, mirror or bundle carries it); a ref elsewhere may exist only within one operation (ADR-P6). From v1.5, binaries are kept outside git, addressed by content hash, and git holds the references (Attachment records with `sha256`; ADR-P1).
- **NFR29:** Configuration and the canonical store use widely-adopted formats (markdown, YAML or TOML for frontmatter and config) — no proprietary or application-specific binary formats for any user-meaningful data.
- **NFR29a:** Uploaded files are validated by content-based (magic-byte) type detection in addition to declared MIME type; mismatches between declared and detected type are rejected at upload time.
- **NFR29b:** Audio and video metadata extraction (duration, codec, dimensions) is gated on the host providing an `ffprobe` binary in PATH; the feature degrades gracefully when absent — files remain uploadable and playable, metadata fields unset.
- **NFR32 (v1.5):** An automated test runs every share-link read endpoint with each kind of share link against a fixture with living and deceased people, and fails if any living person's name, date, place or linked content appears in any response or signed URL. It also checks that every other HTTP route and MCP tool refuses a share link, and fails if a share endpoint has no test case (ADR-P4, spec §13).
- **NFR33 (v1.5):** With authentication on: passwords are hashed with argon2id (at least 19 MiB memory, 2 iterations) and must be 12–256 characters and not a common password; sessions are opaque server-side ids (at least 256 bits) in HttpOnly, SameSite=Lax cookies, Secure on https, with idle and absolute expiry; state-changing cookie requests require a CSRF token and a same-origin check; logins are throttled per account and per IP; tokens and session ids are stored only as hashes; and no password, token, session id or signed URL is ever logged (ADR-P4, spec §5).
- **NFR31 (v1.5, cloud hosting, Epic 30):** When cloud-hosted, the running cost stays at or under $10/month at the reference size (about 5,000 people, 20 GB of binaries). The self-hosted server deployment (ADR-P5) adds no running cost beyond the blob store, which stays inside R2's free tier at today's size.
