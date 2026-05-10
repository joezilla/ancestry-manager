---
title: "Product Brief Distillate: ancestry_manager"
type: llm-distillate
source: "product-brief-ancestry_manager.md"
created: "2026-05-10"
purpose: "Token-efficient context for downstream PRD creation"
---

# ancestry_manager — Detail Pack for PRD Creation

Token-efficient companion to the product brief. Captures all material that doesn't fit a 1–2 page executive summary but is load-bearing for PRD authoring, architecture, and implementation. Read alongside `product-brief-ancestry_manager.md`.

---

## Project & User Context

- **Project type:** Personal-use software, single-user MVP, eventually open-source. Not commercial. Initial user: Mark Reppot (`(email withheld)`). Sole developer is the user.
- **Cadence:** Steady, ~8–12 hrs/week of evenings/weekends. Realistic full-MVP timeline 12–18 months.
- **Why now:** Mark's family research is scattered across Ancestry.com (canonical tree), self-hosted MediaWiki (per-person narrative), FamilySearch (research), trip scans (incl. German Kurrent), and family-held physical artifacts. No tool consolidates this. He wants to *own* the data for decades and use AI as a research collaborator, not a feature crutch.
- **Domain depth:** German-heritage family with old letters in Kurrent / Sütterlin script. Tools that assume printed Latin script are insufficient.
- **Personal style signal:** Strong preference for intellectual rigor (lineage, proof, evidence chains). The product is for someone who wants to "do genealogy properly," not consume ancestry-as-entertainment.

---

## Five Irreducible Principles (vision foundation)

1. **The research artifact must outlive the tool.** → plain-text + git + stable IDs + GEDCOM-7-superset.
2. **A claim and its source are separate things.** → three-layer evidence model (Source → Evidence → Conclusion).
3. **Friction at capture causes permanent loss.** → capture before classification.
4. **Objects exist outside any tool.** → artifacts as first-class with custody chains.
5. **AI substrates are timeless; AI features are not.** → AI-ready data foundation; AI features post-MVP except via MCP.

These are non-negotiable. PRD must preserve all five.

---

## Six MVP Design Principles (no-cost charter)

1. **No hint farming** — AI suggestions surface rarely and high-confidence; never as an interruption stream.
2. **Data freedom from day 1** — every export round-trips losslessly; no lock-in.
3. **Records always offline-accessible** — no subscription required to view ingested material.
4. **Audit-trail-protected merges** — every merge of two entities is reversible and requires explicit reasoning.
5. **No silent autocorrect** — system never changes user-entered facts without surfacing the change.
6. **No premium-feature gating on data integrity** — backups, export, history, raw access are core. Even if monetization is added later, the integrity floor never moves.

These cost nothing extra to implement; they shape the bar for "done."

---

## Stack & Architecture Decisions

- **Backend:** Node + TypeScript.
- **Frontend:** React + Material UI (MUI). Component-based. Material Design principles.
- **Canonical store:** Plain-text markdown files on disk (one file per entity), with YAML frontmatter for stable IDs and structured metadata.
- **Derived index:** SQLite or DuckDB, rebuildable from the markdown. Files are truth; index is disposable.
- **Versioning:** native `git` integration writes commits per change (or per logical operation batch).
- **Backup:** `git push` to private GitHub repository. Encrypted local snapshots additionally.
- **MCP server:** Node, using Anthropic's official TypeScript MCP SDK. Co-resident with the web app process; both read/write same plain-text store. **Local-only in MVP** (Claude Desktop on the same machine). Remote MCP is post-MVP.
- **Open-source posture:** Public GitHub repo from the first commit. License: TBD between MIT and Apache 2.0. User's private genealogical data lives in a *separate* private repo (the application code is public; the user's data is not).
- **FOSS-only dependencies.** No Obsidian, no commercial or semi-commercial SaaS. Self-hostable. Fully offline-capable.
- **Web-based** — runs in a browser; no native desktop app. Cross-platform via browser.
- **Schema-first development:** GEDCOM-7-superset native schema is the highest-leverage decision in the project. Author it as a written spec document, publish to the open-source repo, *before* writing any UI code.

---

## Data Model (key concepts)

- **Entity types:** `person`, `place`, `source`, `artifact`, `event`. Each has its own page (markdown file), each has a stable opaque ID (e.g., `P-0241`, `S-0042`, `A-0017`), each has structured frontmatter.
- **Three-layer evidence:**
  - *Source* = the photographed/scanned document (e.g., page 7 of 1900 census). Has its own page.
  - *Evidence* = a claim *as observed in* a Source ("name written: John Schmit"). Linked to a Source ID.
  - *Conclusion* = the user's inferred fact ("his actual name was Schmidt — clerk dropped the d"). Cites Evidence by ID; can be revised.
- **Statement-level provenance:** every fact carries qualifiers (start time, end time, source-attribution, certainty, recorder, recording-date).
- **Multi-statement-with-rank:** when sources disagree, *all* statements are kept. One is "preferred"; others are "normal" (kept, not deleted).
- **Surety levels:** every claim has a confidence level (negligible / low / medium / high / certain). UI surfaces uncertain claims visually.
- **Conflict as data:** two sources disagreeing on a date isn't a bug; both are recorded with a reasoning note explaining the user's preferred conclusion.
- **Smart defaults critical:** capture must not force schema-thinking. Typed input defaults to "Conclusion with attached Source"; promotion to "Evidence" is one click. Rigor is *available*, never *required*.
- **AI-extracted facts** enter as *Evidence* with model + version + date + prompt provenance. Never auto-promoted to Conclusions.

### Region annotations on scans

- Draw a rectangle on a scanned page; attach a transcription, claim, or note to that *region*, not the whole document.
- A scan with no transcription, no person assignment, and a vague tag is *infinitely more valuable than the same scan never imported.* The MVP must accept this state as fully valid.

### Artifact provenance chain

- Each artifact has a permanent accession ID (e.g., `A-0042`).
- Provenance chain: made-by → owned-by → inherited-by → currently-held-by. Each link has dates, evidence, photos.
- Acquisition records: when, how, from whom each transition happened, with backstory note.
- Custody tracking = the *current* link in the provenance chain.

---

## MVP Feature Catalog (with brainstorm idea-numbers for traceability)

- **Plain-text markdown canonical store** + git + stable opaque IDs (#7, #16, #27, #49)
- **Three-layer evidence model + statement provenance + surety + conflict preservation** (#51, #52, #53, #54, #55, #56)
- **GEDCOM-7-superset native schema** (interop: GEDCOM 5.5.1 import primary; GEDCOM 7 export aspirational)
- **Source as first-class entity** with photo-of-source primary unit, region annotation (#31, #35, #36)
- **Manual transcription UI only** — no OCR/HTR in MVP. AI handwriting transcription is post-MVP via MCP. (#42, scoped to manual)
- **Artifact as first-class entity** + provenance chain + custody tracking + acquisition records (#24, #25)
- **Universal inbox** + bulk import + tagging-without-ID + capture-deferred-classification (#32, #34, #45)
- **MCP server** (local) exposing CRUD + search + query operations, with confirmations/staging for any write
- **Smart Groups** (saved searches as folders) + full-text search + categories + backlinks + embedded queries (light) (#6, #9, #14, #41, #84)
- **Edit history** (free via git) + audit-trail-protected merges + encrypted backup with restore-tested workflow (#80, #83)
- **Basic GEDCOM 5.5.1 import** from Ancestry — round-trip-validated as v0.1 checkpoint
- **Light dashboard** — triage queue size + recent edits panel only; no full dashboard (#88)
- **Email-to-inbox mobile capture** or iOS Shortcut to a synced folder; no native mobile app (#85)
- **Open-source repository** with published schema spec and public MCP tool definitions
- **Place hierarchy with temporal validity** — Königsberg/Kaliningrad case; first-class places with name/border history (#86)
- **Date precision & ranges** — circa, before/after, between, surety-aware (#87)
- **Disambiguation pages** for common names (e.g., three "John Smith"s in tree) (#8)
- **Sub-MVP-implicit (carry-along, low-cost):** templates for source types (#33), condition assessments on artifacts (#26), bidirectional folder sync with on-disk material (#46), stub-to-Featured page-completeness gradient (#5).

---

## Out-of-MVP / Post-MVP (deliberately deferred)

| Cluster | Items | When |
|---|---|---|
| **MediaWiki migration tool** | Sunsets the user's existing self-hosted wiki | Year 1 post-MVP |
| **Privacy classifications + read-only share links** | Visibility field (private / family-only / public) + share-link generator | Year 1 post-MVP |
| **OCR / HTR / multimodal handwriting transcription** | Including German Kurrent/Sütterlin via Claude vision | Year 1 post-MVP, via MCP |
| **AI-import-co-pilot** | Conversational ingest, entity-linking, dup detection, AI-extracted-facts-as-Evidence proposals (#58–66) | Year 1 post-MVP, via MCP |
| **Photos & albums** | Face clustering, person-aging timeline, map view, object detection, auto-album, memories (#17–23) | Year 1 post-MVP |
| **Multi-user collaborative editing** | Family invitations, conflict-resolution UI, talk pages per person (#1, #77), watchlists with diff notifications (#2) | Year 1–2 |
| **Hypothesis branches** | Branch tree to explore alternatives (#48); merge if proven, abandon if not | Year 2–3 |
| **Named git-tag snapshots** | "What I knew before the DNA test" (#50) | Year 2–3 |
| **Remote MCP support** | MCP server reachable from other devices over internet | Year 2–3 |
| **ESM-compliant citation export** | Mills's Evidence Style Manual (#40, #89) | Year 2–3 |
| **Plugin ecosystem** | Community-built modules for specific source types (#15) | Year 2–3 |
| **Graph view** | 3D-ish family + writings + artifacts + events graph (#10) | Post-MVP — backlinks list view substitute in MVP |
| **GEDCOM 7 import** | Cloud platforms reject GEDCOM 7 anyway; export only in MVP | Year 1+ |

---

## Wild Ideas Annex (preserved, deliberately deferred — most are interesting; some are conceptual provocations)

- **#67 Printable QR codes on physical artifacts** linking to provenance pages. Surprisingly low-cost; family treasure becomes self-describing. (User explicitly chose NOT to add to v1.x success criteria.)
- **#69 Audio narration of a person's life** synthesized from sources — makes ancestry consumable for non-researcher family members.
- **#70 Conversation simulation with an ancestor** based on letters + facts (with strict disclosure layer). Genuinely controversial. Powerful for emotional connection; risky for misrepresentation.
- **#73 Sources-only inversion** — radical: no profiles; tree generated from sources at view time; people are evidence aggregations. Forces clarifying question: what's canonical, source or conclusion?
- **#74 External-archive surname-mention monitoring** — Periodic scans of FamilySearch new uploads, Find-A-Grave, Newspapers.com, podcasts/blogs.
- **#57 SPARQL-style power-user queries** — When dataset deserves it.
- **#66 Background research agent** — Ambient AI working overnight on brick walls.
- **#71 Contemporary historical context panels** — On "Cologne, 1905" page: contemporary headlines, weather, currency, local events. From public history APIs.
- **#75 Voice-note capture for artifact stories** — 30-second audio about an object → transcribed, structured, linked to artifact ID.
- **#11 Block-level addressing** — Link to a single paragraph of someone's page, not just the page itself.

---

## Open Decisions & Flags (unresolved during brainstorm/brief)

- **License choice**: MIT vs Apache 2.0 — to be selected before public commit.
- **Ancestry-hosted source-image strategy**: link-vs-duplicate. Three options:
  - **(A)** Pure local duplicate — full one-time GEDCOM import, sources rehosted locally
  - **(B)** Hybrid — import structure (people, relationships, conclusions) but reference Ancestry-hosted source images via URL
  - **(C)** Live federation — tree references Ancestry as remote data source; locally-added material is yours, but anything in Ancestry stays there with deep links
  - User does NOT want to replicate Ancestry's collection/folder structure for sources living there. Likely path: (B) hybrid. To be decided in architecture phase.
- **MCP tool-surface design**: which CRUD ops, query verbs, search ops are exposed? Confirmation/staging UX for any write? To be designed in architecture phase.
- **Schema spec format**: JSON Schema? ADR-style? Something else? Decide before authoring v0.1 spec.
- **Derived index choice**: SQLite vs DuckDB vs in-memory. Decide based on graph-query performance needs once entity count grows.
- **Living-relative privacy**: implementation deferred to year-1 post-MVP, but architecture must not preclude per-entity visibility classifications.

---

## Risks & Mitigations (from review pass)

- **Solo-build feasibility risk.** Stated cadence (8–12 hrs/week) × full MVP is 12–18 months realistic, NOT 4–6 months. Mitigation: phased v0.1 → v0.5 → v1.0 delivery (in brief). Aggressive scope discipline. Avoid feature creep.
- **Ancestry GEDCOM 5.5.1 export incompleteness.** Sources stripped, hints dropped, photos sometimes not embedded. The "magic moment" depends on this. Mitigation: **prove round-trip in v0.1 itself, before any other v0.1 work proceeds.** If GEDCOM is too lossy, surface that immediately and rescope rather than building 18 months on a broken foundation.
- **MediaWiki migration complexity.** Self-hosted MediaWiki may use templates, embedded categories, image transclusions, custom extensions. Mitigation: deferred to year-1 post-MVP; manual copy-paste in MVP for any per-person content the user wants to bring over early.
- **Schema-design risk (highest-leverage technical risk).** GEDCOM-7-superset schema is most expensive thing to get wrong. Mitigation: schema as a v0.1 *written spec* deliverable, published to open-source repo before any UI code. External eyes catch what one head misses.
- **MCP tool schema design risk.** Which operations exposed? Payload sizes? Tool-count limits in Claude Desktop. Mitigation: design tool surface as part of v1.0 milestone with explicit confirmation/staging for writes.
- **Plain-text + git scaling risk.** Doesn't scale gracefully past low thousands of entities. Mitigation: derived index from day 1; files canonical, index rebuildable.
- **MVP capture-paralysis risk.** Three-layer evidence + surety + multi-statement is sophisticated. Mitigation: smart defaults — typed input defaults to "Conclusion with attached Source"; rigor available, never required.
- **Manual-transcription burnout risk.** Without AI, German Kurrent transcription is tedious. Mitigation: region-without-transcription is a fully valid state in MVP (you can capture the scan, mark a region, defer transcription). Post-MVP MCP will let Claude do bulk transcription.

---

## Phased Delivery Detail

**v0.1 (weekend → ~2 weeks) — *file-system convention + Ancestry round-trip checkpoint.***
- Plain-text directory layout (folder per entity type, file per entity).
- Stable-ID frontmatter convention.
- Schema spec authored and published to the open-source repo.
- **First and only blocker:** prove Ancestry → GEDCOM 5.5.1 → ancestry_manager → GEDCOM round-trip works at acceptable fidelity, with explicit fidelity report.
- Migrate one person and one artifact by hand once round-trip clears.

**v0.5 (~4–6 months) — *consolidation MVP.***
- Web app (Node + TypeScript backend, React + MUI frontend) reading/writing the plain-text store.
- Ancestry GEDCOM import + display + visible tree.
- Source-as-first-class with photo-of-source primary, region annotation, manual transcription.
- Artifact provenance basics.
- Universal inbox + bulk import + tagging-without-ID.
- Basic categories.
- **Magic moment achieved: user stops using Ancestry as primary, starts using this.**

**v1.0 (~12–18 months total) — *full MVP.***
- Smart Groups, full-text search, backlinks index.
- MCP server (local) with full CRUD + search + query tool surface.
- Light dashboard (triage queue + recent edits).
- Email-to-inbox mobile capture.
- Encrypted backup with restore-tested workflow.
- All six MVP design principles operationalized.

**Post-MVP horizons in brief.**

---

## Magic-Moment Alternatives Considered

User picked **(iii)**. Discarded options:
- **(i)** Universal inbox + email-to-inbox: forward attachment from phone, file from laptop. (User judged less compelling than the GEDCOM moment.)
- **(ii)** Claude Desktop reads Kurrent letter via MCP, proposes facts. (Compelling but post-MVP, since AI-import is deferred.)
- **(iv)** First artifact entered with complete provenance chain. (Compelling but small in scale.)
- **(v)** Other / describe. (User chose iii instead.)

---

## Patterns to Borrow (from web research / brainstorm cross-pollination)

### From Tropy (research-photo manager — direct fit)
- Photo-of-source as primary unit (#31)
- Bulk-import workflow optimized for trip-scale ingest (#32)
- Templates for common source types (US Census, Civil Registration, Newspaper Obituary, Headstone, Family Letter) (#33)
- Tagging without premature identification (#34)
- Selection-region annotation (#35)

### From Zotero (citation/source management)
- Source-as-first-class entity, not just attachment (#36)
- Collections + tags (hierarchy + cross-cutting) (#37)
- Webpage snapshots for online sources (#38)
- Browser extension for one-click capture (#39)

### From DEVONthink / Obsidian / Logseq
- Smart Groups as saved-search folders (#41)
- Replicants — same item, multiple folders without duplication (#43)
- Universal inbox / dump zone with deferred classification (#45)
- Bidirectional sync with existing on-disk folders (#46)

### From Wikipedia / Wikidata
- Categories system for cross-cutting tags (#6)
- Watchlists & diff notifications (post-MVP)
- Edit history with rollback (#3, free via git)
- Inline citations as first-class (#4)
- Stub-to-Featured gradient (#5)
- Stable opaque IDs (#7)
- Disambiguation pages (#8)

### From Notion / Obsidian / Roam (PKM)
- Backlinks everywhere (#9)
- Bidirectional links + graph view (#10, post-MVP for graph)
- Block-level addressing (#11, post-MVP)
- Templates (#12)
- Daily research notes / journal (#13, post-MVP)
- Embedded queries (#14)
- Markdown / plain-text primary store (#16)

### From Museums / Archives (Dublin Core, CIDOC-CRM, MARC)
- Provenance chain (#24) — flagship pattern, no genealogy tool has it
- Acquisition records (#25)
- Condition assessments (#26)
- Permanent object accession IDs (#27)
- Loan / custody tracking (#28)
- Authority files (LCNAF / VIAF / GeoNames) for places, organizations (#29)

### From Git / Version Control
- Append-only event log under the hood (#47, post-MVP foundation)
- Branches as hypothesis space (#48, post-MVP)
- Plain-text repo you can git-push (#49) — no bespoke backup needed
- Tags for snapshots (#50, post-MVP)

### From Archival Science / GEDCOM-X
- Three-layer model: Source → Evidence → Conclusion (#51) — non-negotiable
- Confidence/surety on every claim (#52)
- Conflicting evidence as first-class concept (#53)
- Reasoning notes / proof arguments (#54)
- Statements with qualifiers (#55)
- Multi-statement with rank (#56)

---

## Competitive Intelligence (from web research)

### MCP for personal research/knowledge
- 17,000+ MCP servers tracked early 2026; Knowledge & Memory largest category (~283 servers).
- Notion's official MCP server (API 2025-09-03), 45+ Obsidian MCP servers exist.
- **No ancestry-specific MCP server exists publicly.** Closest prior art: `mattprusak/autoresearch-genealogy` (templates, not a server). Genuine green-field territory.
- Pattern split: "expose vault as tools" (search/read/write) vs. "expose vault as resources" (URI-based).

### GEDCOM 7 vs GEDCOM-X — current state
- GEDCOM 7.0 (released 2021, latest 7.0.18 on gedcom.io) has slow but real adoption: RootsMagic 9, Gramps, Heredis, Family Historian.
- **Ancestry.com and Family Tree Maker still reject GEDCOM > 5.5.1 as of 2025.** *De facto* round-trip lingua franca remains GEDCOM 5.5.1.
- **GEDCOM-X is dormant outside FamilySearch's internal API.** Lives as serialization for FamilySearch Family Tree, not as interchange.
- Plan: native schema as primary; GEDCOM 7 as aspirational; GEDCOM 5.5.1 as actual interop.

### HTR for Kurrent / Sütterlin
- **Transkribus** still leader for production HTR. "Text Titan I" / "German Genius" super-models trained on 30M+ words across 16th–20th century.
- **Multimodal LLMs now competitive in 2025.** arXiv 2501.11623 and 2503.15195 benchmark GPT-4o and Claude 3.5/3.7 Sonnet — LLMs win on CER/WER for many historical document classes; **Claude rated highest for fidelity** (preserving original misspellings, abbreviations, capitalization vs. silently "correcting").
- **Caveat:** LLMs hallucinate plausible completions on illegible text rather than flagging uncertainty. **Critical for evidence-grade transcription.** Argues for three-layer model being load-bearing — AI must produce Evidence layer with explicit uncertainty markers, never Conclusions.
- Open-source self-hostable HTR (Kraken, eScriptorium) lags Transkribus and frontier LLMs on Kurrent.

### Local-first / plain-text genealogy — competitive landscape (2024–2026)
- **Charted Roots** (banisterious/obsidian-charted-roots) — Obsidian plugin: interactive charts, GEDCOM import/export, evidence tracking, 17 report types incl. Ahnentafel.
- **Canvas Roots** (robynrbieber/obsidian-academic) — Canvas-based tree from YAML frontmatter.
- Nov 2025 blog "Genealogy in Obsidian" (Alexander Kucera) signals mindshare growth.
- **Plain-text-genealogy-in-markdown is no longer empty space.** Differentiation must come from the *combination*: MCP + artifact provenance + capture-before-classify + three-layer evidence. Each pillar exists somewhere; together, nowhere.

### Artifact / heirloom provenance at family scale
- **Essentially nothing consumer-grade exists.** Provenance Chain Network (US Patent 12,387,226, August 2025) targets supply chains and high-value art.
- **PastPerfect** ($1k+ desktop, 12,000+ small museums) and **ArchivesSpace** (institutional, free, heavy) are closest off-the-shelf options.
- Family Tree Magazine still recommends spreadsheets and Evernote for family historians.
- **Genuine whitespace.** Strongest differentiator for ancestry_manager.

### AI-assisted genealogy actually shipping (2025–2026)
- **FamilySearch Full-Text Search** (RootsTech 2024, expanded 2025) — HTR over entire handwritten corpus + AI record summaries. Standout shipping AI feature in genealogy. **Cloud-only, no public API** — so MCP-driven research can't query it programmatically.
- **Ancestry AI Story** (Dec 2025) — narrated audio bios from records. CTO conceded "AI inaccuracies are never going to go away."
- **MyHeritage** AI Biographer (expanded 2025), Photo Repair, Photo Enhancer, In Color, Deep Nostalgia.
- **Quality issues reported:** fabricated "plausible" records where AI fills in missing fields rather than flagging; AI Biographer narratives blending verified facts with confident inferences. Validates "no auto-conclusions" stance.

### Material risk to plan around
- **Commercial-cloud lock-in is hardening, not loosening.** Ancestry's August 2025 ToS (Section 1.3) added use-case restrictions — forbids law-enforcement/forensic/probate work.
- FamilySearch Full-Text Search is cloud-only with no public API — MCP-driven research will mean Claude doing **web scraping, Newspapers.com, archive websites, Wikipedia/Wikidata** — not authenticated calls into major genealogy APIs.
- **Plan for the interchange surface to *degrade*, not improve, over the MVP horizon.**

---

## Source Migration Plan (MVP scope)

| Source | MVP path | Detail |
|---|---|---|
| **Ancestry.com** | Basic GEDCOM 5.5.1 import (no AI) | Full tree + supported sources. Round-trip-validated as v0.1 checkpoint. Expect lossiness; report what landed and what didn't. |
| **Self-hosted MediaWiki** | NOT in MVP — manual copy-paste only | Migrator deferred to year-1 post-MVP. Until then, manual import for any per-person content the user wants to bring over early. |
| **FamilySearch** | NOT a structured import — research workflow | No public API for Full-Text Search. Claude Desktop via MCP will scrape/search FS web UI when accessible. |
| **Trip scans (folder of files)** | Tropy-style folder ingest | Universal inbox + region annotation + bulk tagging + manual transcription. Region-without-transcription is a fully valid state. |
| **Physical artifacts** | Manual entry into artifact pages | Provenance chain + custody tracking. QR codes (#67) deliberately deferred. |

---

## "AI as Fallible Attributed Contributor" — Pattern Detail

This is novel framing worth claiming as a distinguishing positioning point:

- Most AI products either **over-trust AI output** (auto-merging hallucinated facts into canonical record) or **deeply gate it** (sandbox the user must actively visit).
- This product takes a third path: AI output enters the **Evidence layer** with full provenance (model name + version + date + prompt template). Can be cited or contradicted like any human contributor. **Never reaches the Conclusion layer without explicit user promotion.**
- AI is treated as a fallible, attributed contributor whose claims must be sourced — exactly like a human contributor.
- AI's known fallibility becomes a **design constraint**, not a marketing problem.
- Pattern is **publishable beyond genealogy**: applies to any research-grade data system where AI proposes facts but user remains the editor of record.

---

## End-State Vision (5 years out)

The data is still readable, still owned by the user, still in plain-text. It has accumulated narrative + artifact + AI-assisted content that no commercial tool would have preserved across that span. Family members access shared trees and artifacts via read-only links. The MediaWiki has been fully sunset. Old German letters are searchable through AI-assisted transcription. Multiple AI clients (Claude Desktop, claude.ai, others) act as research collaborators. The open-source schema and MCP tool definitions are starting to harden into a *de facto* interop standard for personal genealogy archives. The unmoved foundation — plain-text + stable IDs + three-layer evidence + artifact-first + MCP — supports every horizon item without architectural retrofit.
