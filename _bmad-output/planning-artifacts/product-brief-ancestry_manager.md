---
title: "Product Brief: ancestry_manager"
status: "complete"
created: "2026-05-10"
updated: "2026-05-10"
inputs:
  - _bmad-output/brainstorming/brainstorming-session-2026-05-10-1013.md
  - User dialogue (Stages 1 + 3 of /bmad-product-brief, 2026-05-10)
  - Web research synthesis (Stage 2 subagent, 2026-05-10)
---

# Product Brief: ancestry_manager *(working name)*

## Executive Summary

Family memory is uniquely fragile and uniquely irrecoverable. Letters burn, hard drives crash, online services shut down or migrate behind paywalls, and decades of careful research vanish with them. The genealogist who cares about *correctness* — not entertainment — has no tool that respects both the rigor and the messiness of real research: scattered scans across three repositories, a personal MediaWiki for narrative depth that's becoming hard to maintain, an Ancestry.com tree behind a subscription, FamilySearch records that can be read but not programmatically searched, German letters in Kurrent script, and physical artifacts whose chain of custody is tracked only in fading memory.

**ancestry_manager is a personal-first, AI-augmented, MCP-server-exposed ancestry and artifact archive** that prizes durability above features. Storage is plain-text markdown in a git repository — readable in thirty years, vendor-independent, push-to-GitHub for free backup. The schema is a GEDCOM-7-superset with a three-layer evidence model (Source → Evidence → Conclusion) that preserves disagreement instead of collapsing it. Every artifact is a first-class entity with a custody chain. Every fact carries surety and source-level provenance. An MCP (Model Context Protocol) server exposes the entire data store to Claude Desktop and other AI clients, making research agents into first-class collaborators that propose facts as evidence — never as silent rewrites.

The project is **open source from day 1**, intended as a public reference implementation of an MCP-exposed personal genealogy archive. Built solo today, family-collaborative and AI-augmented tomorrow, on the same unmoved foundation.

## The Problem

Serious family research today is spread across:

- A paid Ancestry.com tree that holds the canonical structure but locks data behind GEDCOM 5.5.1 export (and rejects modern GEDCOM 7 imports as of 2025)
- A self-hosted MediaWiki for per-person narrative content that's drifting out of maintenance and becoming a burden
- FamilySearch for record discovery whose flagship Full-Text Search has no public API
- A sprawl of scans from research trips, many in old German Kurrent / Sütterlin handwriting that traditional OCR cannot read
- Physical artifacts (medals, bibles, photographs) whose chain of custody lives only in family memory

No tool consolidates this. Every existing platform fails on at least one foundational concern. **Ancestry and MyHeritage** lock data behind subscriptions and corrupt research with engagement-driven hint farming. **FamilySearch** is institutional and trends toward a single-tree consensus that erases family-specific reasoning. **Gramps** is local and durable but lineage-only and lacks artifact modeling. **Tropy** handles research-trip scans beautifully but isn't ancestry-aware. The new Obsidian-based plugins that emerged in 2024–2025 (Charted Roots, Canvas Roots) get close on plain-text but require Obsidian itself as a runtime dependency and lack MCP, artifact provenance, and three-layer evidence layers.

Meanwhile, AI is about to remake genealogical research. Multimodal LLMs are now competitive with Transkribus on Kurrent transcription and superior on fidelity (preserving original misspellings rather than silently correcting them). But shipped AI-genealogy products fabricate plausible records, blend verified facts with confident inferences, and provide no auditable provenance. Ancestry's CTO has publicly conceded that AI inaccuracies are *"never going to go away."* For research-grade work, that posture is incompatible with serious use.

## The Solution

A web-based, self-hosted, plain-text-canonical archive built around five irreducible principles:

1. **The research artifact must outlive the tool.** Plain-text markdown + stable opaque IDs + git + GEDCOM-7-superset schema. Push to private GitHub for backup. No vendor dependency. The tool can disappear; the data survives.
2. **A claim and its source are separate things.** Three-layer evidence model — *Source* (the photographed document), *Evidence* (a claim from it), *Conclusion* (your inference) — never collapsed. Statement-level provenance and surety on every fact. Conflicting evidence preserved, not chosen.
3. **Friction at capture causes permanent loss.** Universal inbox, region-without-transcription, tagging-without-identification, bulk import, email-to-inbox mobile capture. Capture costs less than not capturing.
4. **Objects exist outside any tool.** Artifacts are first-class citizens with permanent accession IDs and custody chains: *made-by → owned-by → inherited-by → currently-held-by*. The system records artifacts even when it cannot hold them.
5. **AI is a fallible, attributed contributor — not a feature.** The data foundation is AI-ready, but no AI is built into the application code. Instead, an MCP server exposes CRUD + search + query operations to Claude Desktop, which becomes the user's research assistant — proposing facts, conducting web research, transcribing handwriting — always reviewed and approved before commit. AI output enters the Evidence layer with model + date + prompt provenance attached, exactly like a human contributor whose claims must be sourced. This stance treats AI's known fallibility as a design constraint, not a marketing problem.

## What Makes This Different

| Dimension | Ancestry | FamilySearch | MyHeritage | Gramps | Tropy | Obsidian + Charted Roots | **ancestry_manager** |
|---|---|---|---|---|---|---|---|
| Data ownership | Subscription, locked-in | Hosted, partial export | Subscription, locked-in | Local, full export | Local | Plugin-on-Obsidian | **Plain-text + git, fully owned** |
| Schema rigor | Flat | Semi-rigorous | Flat | Lineage-only | Source-centric | Plugin-level | **Three-layer evidence + statement provenance** |
| Artifact provenance | None | None | None | None | None | None | **First-class, custody-chain native** |
| AI workflow | Built-in hints | Limited | Built-in (hallucinations) | None | None | None | **MCP-exposed; Claude is the research agent** |
| Source workflow | Hint-driven | Record search | Hint-driven | Manual | Photo-of-source primary | Plugin-level | **Photo-of-source + region annotation + manual transcription** |
| Sharing | Per-tree, gated | Global tree | Per-tree, gated | None | None | Plugin-level | **Post-MVP roadmap (read-only share links + privacy classifications)** |
| Openness | Closed | Service-open, code-closed | Closed | Open-source | Open-source | Open-source | **Open-source from day 1** |
| Vendor cost | $$$ | Free | $$ | Free | $ one-time | Obsidian dependency | **Free, FOSS, self-hosted** |

The defensible advantage is the *combination*: no other tool offers MCP-exposed, three-layer-evidence, plain-text-canonical, artifact-first storage with a capture-before-classification ingest philosophy. Each pillar exists somewhere; together, nowhere.

**Two positioning points worth naming explicitly:**

- **Open-source from day 1.** The project's source code is public from the first commit. The schema and MCP tool definitions are public reference implementations — intended to seed an interop standard for personal genealogy archives, not to extract value from a closed source moat. Defensibility comes from disciplined design, not from secrecy.
- **AI as a fallible, attributed contributor.** Most AI products either over-trust AI output (auto-merging hallucinated facts into the canonical record) or deeply gate it (a sandbox the user has to actively visit). This product takes a third path: AI output enters the *Evidence* layer with full provenance, can be cited or contradicted like any human contributor, and never reaches the *Conclusion* layer without explicit user promotion. The pattern is novel, publishable, and applicable beyond genealogy.

## Who This Serves

**Primary user (MVP and beyond):** the rigorous family historian who has accumulated research across multiple platforms, hit the limits of consumer-cloud tools' rigor, wants to *own* their work for decades, is comfortable with technical tooling (git, self-hosting, Markdown), and wants AI as a research assistant rather than a feature crutch. Initial user: Mark Reppot.

**Secondary users (year-1 post-MVP):** family members invited to view (or, eventually, contribute to) shared trees, branches, or artifact pages — typically less technical, accessing through read-only share links once that capability ships post-MVP.

**Aha moment:** the first time the user imports their full Ancestry.com tree, every entity is assigned a stable ID, and the tree visibly opens in their own UI on their own machine, with no subscription required to read it.

## Approach & Stack

- **Backend:** Node + TypeScript. Plain-text/markdown canonical store on disk with a derived SQLite or DuckDB index for fast search and graph queries.
- **Frontend:** React + Material UI (Material Design). Component-based.
- **MCP server:** Node, using Anthropic's official TypeScript MCP SDK. Co-resident with the web app process; both read/write the same plain-text store. **Local MCP only in MVP** (Claude Desktop on the same machine); remote MCP deferred.
- **Storage durability:** native `git` integration writes commits per change; `git push` to private GitHub repo as backup. Encrypted local backup snapshots additionally.
- **Imports (MVP):** Ancestry.com GEDCOM 5.5.1 (the *magic-moment* feature) plus basic Tropy-style folder ingest. **GEDCOM 7 export** is in scope; **GEDCOM 7 import** is aspirational because cloud platforms reject it. **Self-hosted MediaWiki migration is post-MVP** (year-1 roadmap item).
- **AI in MVP:** none built into application code. AI capabilities reach the system *exclusively* through the MCP server and Claude Desktop / claude.ai as the client. AI-proposed facts enter the Evidence layer with surety and model + date + prompt provenance; never auto-promoted to Conclusions.
- **FOSS-only dependencies.** No Obsidian, no commercial or semi-commercial SaaS. Self-hostable on a personal machine; runs entirely offline.
- **Open-source from day 1.** Public GitHub repository under a permissive license (MIT or Apache 2.0 — to be selected). The user's private genealogical data lives in a separate private repository; the application code is public.
- **Schema as a v0.1 deliverable.** The GEDCOM-7-superset native schema is the highest-leverage technical decision in the project. It will be authored as a written spec document, **published to the open-source repo before any UI code**, and iterated openly. Getting it wrong cascades into everything else.

## Success Criteria

**v0.1 first checkpoint *(de-risks everything that follows)*:** prove the **Ancestry.com → GEDCOM 5.5.1 → ancestry_manager → GEDCOM round-trip** works at acceptable fidelity, with explicit reporting of what landed and what was lost in transit. No other v0.1 work proceeds until this checkpoint clears. Ancestry GEDCOM exports are notoriously incomplete — sources stripped, hints dropped, some photos not embedded — and the project's viability hinges on understanding the actual fidelity ceiling *before* building 9–18 months of features on top of it.

**Magic moment (v0.5 deliverable):** the user imports his full Ancestry.com tree, every person and source receives a stable ID, and the tree visibly opens in his own UI for the first time, with what-was-lost-in-import explicitly reported.

**MVP success signals (v1.0):**
- All scattered scanned documents (research trips, family letters, photographs) have a single canonical home with categories and search
- All known family artifacts have entries with at least the current custody link
- Claude Desktop, via MCP, can answer ad-hoc questions like *"show all Reppots born in Cologne before 1850"* and add researched facts as Evidence pending the user's review
- The git repo is backed up to a private GitHub repo; the encrypted local backup has been restore-tested at least once
- The open-source repository has a published schema spec, MCP tool definitions, and at least a README explaining the design rationale

**Long-term success signal (5 years):** the data is still readable, still owned by the user, still in plain-text, and has accumulated narrative + artifact + AI-assisted content that no commercial tool would have preserved across that span.

## Scope

**In MVP:**
- Plain-text canonical store + git + stable IDs + GEDCOM-7-superset schema
- Three-layer evidence model + statement-level provenance + surety + conflict preservation
- Source-as-first-class with photo-of-source primary, region annotation, **manual transcription only** (no OCR/HTR)
- Artifact-as-first-class with provenance chain + custody tracking
- Universal inbox, bulk import, tagging-without-ID
- MCP server exposing CRUD + search + query operations (local only)
- Smart Groups + full-text search + categories + backlinks
- Edit history (free via git) + audit-trail merges + encrypted backup
- Basic GEDCOM 5.5.1 import (Ancestry path) — round-trip-validated as v0.1 checkpoint
- Light dashboard (triage queue + recent edits) + email-to-inbox mobile capture
- Open-source repository, published schema spec, public MCP tool definitions
- Six MVP design principles: no hint farming, data freedom day 1, records always offline-accessible, audit-trail-protected merges, no silent autocorrect, no premium-feature gating on data integrity

**Out of MVP (deliberately deferred):**
- All AI features built into the application (handled via MCP/Claude Desktop instead)
- **MediaWiki migration tool** (post-MVP year-1 — until then, manual copy-paste for any per-person content the user wants to bring over early)
- **Privacy classifications + read-only share links** (post-MVP — pure single-user MVP)
- OCR / HTR / multimodal handwriting transcription
- Photos and albums beyond basic source-attachment (face clustering, person-aging timeline, map view, object detection)
- Multi-user collaborative editing
- Hypothesis branches and named snapshots
- Remote MCP support (local only in MVP)
- ESM-compliant citation export
- Graph view (backlinks list view as substitute)
- Embedded queries beyond Smart Groups
- Stub-to-Featured page-completeness gradient
- GEDCOM 7 *import* (export only)

## Roadmap

**Phased delivery at steady cadence (~8–12 hrs/week).** The MVP feature set realistically runs **~12–18 months** at this cadence. Phasing exists primarily to de-risk *the foundation* — if the foundation is wrong, every later month compounds the cost — and secondarily to give the user something usable as early as possible.

- **v0.1 (weekend → ~2 weeks) — *the file-system convention + Ancestry round-trip checkpoint.*** Plain-text directory layout, stable-ID frontmatter, schema spec authored and published to the open-source repo. **First and only blocker:** prove the Ancestry → GEDCOM 5.5.1 → ancestry_manager → GEDCOM round-trip works at acceptable fidelity. If it doesn't, surface that *now* and rescope rather than building 18 months on a broken foundation. Migrate one person and one artifact by hand once the round-trip clears.
- **v0.5 (~4–6 months) — *the consolidation MVP.*** Web app (Node + TypeScript backend, React + MUI frontend) reading/writing the plain-text store. Ancestry GEDCOM import + display, source-as-first-class, region annotation, manual transcription, artifact provenance basics, universal inbox, basic categories. The user can stop using Ancestry as primary and start using this.
- **v1.0 (~12–18 months) — *the full MVP.*** Smart Groups, full-text search, backlinks index, MCP server (local) with full CRUD + search + query tool surface, light dashboard, email-to-inbox capture, encrypted backup with restore-tested workflow.

**Post-MVP horizons (years 1–3 after v1.0):**

- **Year 1 post-MVP:** MediaWiki migration tool (sunsetting the user's existing wiki); privacy classifications + read-only share links (the family-sharing path); photos & albums (face clustering via MCP + Claude vision); AI-import-co-pilot via MCP for the German Kurrent backlog; GEDCOM 7 export interop maturity.
- **Year 1–2:** Multi-user collaborative editing with conflict-resolution UI; family invitations; living-relative privacy enforcement; talk pages per person; watchlists with diff notifications.
- **Year 2–3:** Hypothesis branches; named git-tag snapshots ("what I knew before the DNA test"); ESM-compliant citation export; remote MCP support; plugin ecosystem so other genealogist-developers can extend without touching core; the open-source schema and MCP tool definitions hardening into a *de facto* interop standard for personal genealogy archives.

The unmoved foundation — plain-text + stable IDs + three-layer evidence + artifact-first + MCP — supports every horizon item without architectural retrofit. Discipline now buys optionality later.
