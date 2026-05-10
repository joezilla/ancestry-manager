---
stepsCompleted: [1, 2]
inputDocuments: []
session_topic: 'Product vision for an AI-centric, wiki-style ancestry management system — personal-first, family-collaborative-by-design'
session_goals: 'Produce: (1) a one-paragraph product vision, (2) a wide idea inventory of 80–120 raw ideas, (3) a differentiation map vs. Ancestry.com / FamilySearch / MyHeritage / Gramps, (4) a wild-ideas annex.'
selected_approach: 'progressive-flow'
techniques_used: ['Cross-Pollination', 'What If Scenarios', 'Reverse Brainstorming', 'Mind Mapping', 'Six Thinking Hats', 'First Principles Thinking', 'Resource Constraints']
ideas_generated: []
context_file: ''
---

# Brainstorming Session Results

**Facilitator:** Mreppot
**Date:** 2026-05-10

## Session Overview

**Topic:** Product vision for an AI-centric, wiki-style ancestry management system — personal-first, family-collaborative-by-design.

**Goals:**
1. A shaped one-paragraph product vision
2. A wide idea inventory (80–120 raw ideas) across features, AI applications, data model, edge cases, contrarian bets
3. A differentiation map vs. existing players (Ancestry.com, FamilySearch, MyHeritage, Gramps)
4. A "wild ideas" annex preserved for later

### Session Setup

**Named pillars in scope:**

- **(a) Genealogy trees + person wikis** — wiki-per-person depth, beyond flat record profiles
- **(b) Family artifacts** — history, provenance, current custody (who has Grandpa's medal)
- **(c) Photos & albums** — cross-referenced with people, places, dates
- **(d) AI-assisted query** *(primary AI use)* — natural-language questions over the corpus
- **(e) AI-assisted research** *(secondary)* — brick-wall help, hypothesis suggestion
- **(f) Ancestry.com import** — onboarding path
- **(g) Family collaboration** — sharing, invites, contributions, permissions, conflict resolution

**Implicit constraints / design tensions surfaced:**
- Single-tenant first, multi-user from the start
- Privacy: living-person rules, sensitive stories, DNA data, per-relation visibility
- Authority/conflict model needed when contributors disagree
- Must work great solo before any family member is added — collaboration is additive

**Pre-session design stance — GEDCOM:**
- GEDCOM (5.5.1 / 7) will be an **import/export interchange format**, not the core data model
- Native schema will be a **GEDCOM-7-superset**: required to losslessly contain everything GEDCOM 7 expresses, extended with the things GEDCOM lacks (artifacts + custody, AI-derived claims with confidence/source, narrative/wiki content, evidence-vs-conclusion split, collaboration/contributor metadata, structured places)
- Inspiration from **GEDCOM-X** (FamilySearch's JSON-based modern model) for entity shapes — but not adopting its serialization
- Export to GEDCOM is acknowledged-lossy and documented as such
- "Data model & interchange" added as a divergence category in the brainstorm

## Technique Selection

**Approach:** Progressive Technique Flow

**Phase 1 — Expansive Exploration (divergent, target 80–120 ideas):**
- Cross-Pollination (transfer patterns from adjacent domains)
- What If Scenarios (break ceiling — unlimited compute, perfect transcription, etc.)
- Reverse Brainstorming (catalog pain in existing tools — pillars by negation)

**Phase 2 — Pattern Recognition (analytical):**
- Mind Mapping (cluster ideas under pillars + cross-cuts)
- Six Thinking Hats — quick pass (White / Black / Yellow / Green) for blind-spot audit

**Phase 3 — Idea Development (convergent):**
- First Principles Thinking (irreducible truth → vision sentence kernel)

**Phase 4 — Action Planning:**
- Resource Constraints (force v1 scoping)
- Synthesis: vision paragraph + differentiation map + ranked pillars + wild-ideas annex

**Sidecar:** Anti-Solution / Provocation Technique pulled in during Phase 1 for wild-ideas annex

## MVP Steering Constraint (set during Phase 1.1)

Mid-session pivot: user identified a strong MVP focus.

**MVP thesis:** A personal, plain-text-backed, wiki-style ancestry & artifact knowledge base with stable IDs, backlinks, embedded queries, and first-class artifact provenance — built for one person consolidating scattered research currently spread across too many sources and locations. AI and collaboration are additive layers, post-MVP.

**Strongly-favored ideas (user picks from Cross-Pollination first volley):**
- #6 Categories System (cross-cutting tags)
- #7 Stable IDs (opaque permanent identifiers)
- #9 Backlinks (auto-mention surfacing)
- #10 Bidirectional graph view (graph beyond lineage tree)
- #14 Embedded queries (auto-aggregating pages)
- #16 Markdown / plain-text primary store
- #24 Provenance chain (artifact custody)
- #25 Acquisition records (when/how/from whom artifact arrived)

All Phase 1 ideas hereafter tagged **[MVP]** or **[post-MVP]** to preserve scope discipline.

## Refined MVP Steering (after Phase 1.1 volley 2)

**Confirmed MVP-core picks (volley 2):** #31, #32, #34, #35, #41, #42 (reframed), #51, #52, #54
**Domain I (evidence-vs-conclusion model)** confirmed as conceptual foundation — preserve conflicts, surety, proof arguments.

**New emergent pillar:** **AI-as-import-co-pilot** — user explicitly wants AI agents to assist with imports (transcription of old German Kurrent/Sütterlin handwriting, classification, entity-linking, duplicate detection). AI is no longer just pillar (d/e); it's also a first-class *ingest* assistant.

**Decision flag — Ancestry.com integration:** User does NOT want to replicate Ancestry's collection/folder structure for sources already living there. Implication: **link/reference Ancestry-hosted sources rather than duplicate them locally**, while building a first-class native source model for material the user brings in himself (German letters, family photos, artifact documentation, etc.). To be revisited in Phase 3.

**User value signal:** Strong preference for intellectual rigor (lineage, proof of everything in the tree). The product is for someone who wants to *do genealogy properly*, not someone who wants ancestry-as-entertainment.

## Final MVP Cut (end of Phase 1)

After three divergence rounds and three feedback passes, the MVP is locked to:

**Confirmed MVP (features):** #6, #7, #9, #10, #14, #16, #24, #25, #27, #31, #32, #34, #35, #41, #42 (**manual transcription UI only — no OCR/HTR in MVP**), #45, #49, #51, #52, #53, #54, #55, #56, plus basic GEDCOM import (no AI).

**Confirmed MVP (design principles, no extra cost):** #76 no hint farming, #77 trees-mergeable-eventually-but-don't-bake-in-blockers, #78 data freedom day 1, #79 records always offline-accessible, #80 audit-trail-protected merges, #81 no silent autocorrect, #82 no paywalls on data integrity.

**Confirmed post-MVP (deliberately deferred):**
- Pillar (c) photos & albums beyond basic source-attachment
- Pillar (d) AI-query
- Pillar (e) AI-research
- Pillar (g) family collaboration
- All of Mini-Domain K (AI-import-co-pilot, #58–66)
- What-If feature ideas (#67–75) except possibly QR codes (#67)
- Hypothesis branches (#48), event-log foundation (#47) — defer the feature, but architecture should not preclude them.

## Green Hat additions confirmed for MVP (Phase 2)

- #83 Backup & disaster-recovery (encrypted, local + cloud, restore-tested)
- #84 Full-text search across corpus
- #85 Mobile capture — **low-cost path: email-to-inbox or iOS Shortcut to synced folder; no native app in MVP**
- #86 Place hierarchy with temporal validity (Königsberg/Kaliningrad)
- #87 Date precision & ranges (circa, before/after, between, surety-aware)
- #88 Research dashboard — **MVP-light: triage queue size + recent edits panel only; no full dashboard**

Post-MVP confirmed: #89 ESM-compliant citation export

## Vision Paragraph (locked, with post-Phase 3 MCP addendum)

*Family memory is fragile and irrecoverable. This is a personal-first ancestry and artifact archive that prizes durability above features: plain-text storage you can still read in thirty years, stable opaque IDs that survive any rename, git-versioned history of every research decision, and a three-layer evidence model that preserves disagreement rather than collapsing it. Every artifact — every medal, bible, and photograph — is a first-class entity with a known custody chain. Capture is nearly free; classification waits. An MCP server exposes the same data store to any AI client, so research agents like Claude Desktop become first-class contributors — proposing facts, conducting web research, transcribing documents — always as evidence, never as silent rewrites. Built solo today, family-collaborative and AI-augmented tomorrow, on the same unmoved foundation.*

## MCP Pillar (added after Phase 3, before product brief)

User addition: the system must be **remote-controllable via MCP (Model Context Protocol)** so AI clients (Claude Desktop, claude.ai, future agents) can read, query, and contribute to the archive — including conducting web research and adding findings as evidence.

**Implications:**
- MCP server is **MVP-foundational**, not a post-MVP feature (architectural retrofit cost too high)
- Pillar (d) AI-query and pillar (e) AI-research are **largely fulfilled by Claude Desktop via MCP**, not by features built into our codebase
- Mini-Domain K (AI-import-co-pilot) likewise: rather than building AI ingest features ourselves, expose tools via MCP and let Claude Desktop be the import assistant
- "No AI in MVP" softens to **"no AI integrations built into our codebase in MVP — but Claude Desktop becomes a first-class research assistant via MCP from day one"**
- Architectural decision flag: **local MCP only in MVP** (local server, local Claude Desktop client); **remote MCP post-MVP** (would require hosting + auth + transport — not load-bearing for personal use yet)
- All AI-proposed facts enter as evidence layer, never as auto-conclusions (extension of three-layer model)
- MCP tool schema becomes part of MVP API contract: CRUD + search + query operations, with confirmation/staging for any write

**Updated MVP feature pillar ranking** (MCP added at rank 6, others shifted):

1. Plain-text + stable IDs + git + GEDCOM-7-superset schema
2. Three-layer evidence model + statement-level provenance + surety
3. Source-as-first-class + photo-of-source primary + region annotation + manual transcription
4. Artifact-as-first-class + provenance chain + custody tracking
5. Universal inbox + bulk import + tagging-without-ID
6. **MCP server exposing CRUD + search + query operations (NEW, load-bearing)**
7. Smart Groups + full-text search + categories + backlinks
8. Edit history + audit-trail merges + encrypted backup
9. Basic GEDCOM 7 import (no AI assistance built-in)
10. Light dashboard + email-to-inbox mobile capture


## The Five Irreducibles (foundation underlying the vision)

1. **The research artifact must outlive the tool.** → plain-text + git + stable IDs + GEDCOM-superset
2. **A claim and its source are separate things.** → three-layer evidence model
3. **Friction at capture causes permanent loss.** → capture before classification
4. **Objects exist outside any tool.** → artifacts as first-class with custody chains
5. **AI substrates are timeless; AI features are not.** → AI-ready data foundation; AI features post-MVP

## Phase 4 — Action Planning Outputs

### Resource Constraints — three scopings

**Weekend v0.1** — File-system schema convention only. Markdown directories for `person/`, `source/`, `artifact/`, `inbox/`. Stable IDs in frontmatter. Inline citation syntax `[[source:S-0042]]`. README. Git init. *Already vision-aligned without any app.*

**Quarter v1.0 solo** — Web app on top of the weekend file layout. Pillars 1–9 below. Cuts if needed: graph view, embedded queries (beyond Smart Groups), stub-to-Featured gradient, disambiguation, date-range parsing UI.

**Zero-budget integrity check** — local files, git push to free GitHub, no paid APIs, no AI in MVP. **Buildable at $0 marginal cost.** Vendor-independent.

### Ranked MVP feature pillars (load-bearing first)

1. Plain-text + stable IDs + git + GEDCOM-7-superset schema
2. Three-layer evidence model + statement-level provenance + surety
3. Source-as-first-class + photo-of-source primary + region annotation + manual transcription
4. Artifact-as-first-class + provenance chain + custody tracking
5. Universal inbox + bulk import + tagging-without-ID
6. Smart Groups + full-text search + categories + backlinks
7. Edit history + audit-trail merges + encrypted backup
8. Basic GEDCOM 7 import (no AI assistance)
9. Light dashboard + email-to-inbox mobile capture

*Forced-cut shipping order: 1–5 first; 6–9 additive.*

### Differentiation map

| Dimension | Ancestry | FamilySearch | MyHeritage | Gramps | Tropy | **This system** |
|---|---|---|---|---|---|---|
| Data freedom | locked-in | hosted, partial export | locked-in | local, full export | local | **plain-text + git, full ownership** |
| Schema rigor | flat | semi-rigorous | flat | lineage-only | source-centric | **three-layer evidence + statement provenance** |
| Artifacts | ❌ | ❌ | ❌ | ❌ | ❌ | **first-class with custody chains** |
| AI ingest | minimal | none | smart matches | none | none | **substrate ready; features post-MVP** |
| Source workflow | hint-driven | record search | hint-driven | manual | photo-of-source primary | **photo-of-source + region + manual transcription** |
| Collaboration | per-tree, gated | global open tree | per-tree, gated | none | none | **post-MVP, designed-for** |
| Cost / vendor | $$$, vendor | free, vendor | $$, vendor | free, local | $, local | **free, local, zero vendor dep** |
| Best-at | record breadth | global consensus | DNA matching | power-user lineage | research-trip ingest | **scattered-research consolidation + artifacts + integrity** |

**Don't compete on:** record breadth, DNA matching, global one-tree consensus.
**Win on:** data ownership, artifact provenance, research integrity, scattered-research consolidation.

### Wild-Ideas Annex (deliberately deferred for future)

- #67 Printable QR codes on artifacts → provenance pages
- #69 Audio narration of a person's life
- #70 Ancestor-conversation simulation (with disclosure layer)
- #73 Sources-only inversion (radical: tree generated from sources)
- #74 External-archive surname-mention monitoring
- #50 Named snapshots / git-tags ("what I knew before the DNA test")
- #57 SPARQL-style power-user queries
- #66 Background research agent
- #48 Hypothesis branches

### Session ledger

- Total ideas generated: 89
- MVP features: ~32
- MVP design principles: 6
- Post-MVP / wild-ideas: ~51
- Techniques used: Cross-Pollination, What-If Scenarios, Reverse Brainstorming, Mind Mapping, Six Thinking Hats (Black/Yellow/Green), First Principles Thinking, Resource Constraints
- Phases completed: 1 → 2 → 3 → 4 ✅


