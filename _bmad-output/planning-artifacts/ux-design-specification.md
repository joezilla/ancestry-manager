---
stepsCompleted: ['step-01-init', 'step-02-discovery', 'step-03-core-experience', 'step-04-emotional-response', 'step-05-inspiration', 'step-06-design-system', 'step-07-defining-experience', 'step-08-visual-foundation', 'step-09-design-directions', 'step-10-user-journeys', 'step-11-component-strategy', 'step-12-ux-patterns', 'step-13-responsive-accessibility', 'step-14-complete']
status: complete
completedAt: '2026-05-12'
project_name: 'ancestry-manager'
user_name: 'Mreppot'
date: '2026-05-12'
workflowType: 'ux-design'
inputDocuments:
  - _bmad-output/planning-artifacts/prd.md
  - _bmad-output/planning-artifacts/architecture.md
  - _bmad-output/planning-artifacts/epics.md
  - _bmad-output/planning-artifacts/product-brief-ancestry_manager.md
  - _bmad-output/planning-artifacts/product-brief-ancestry_manager-distillate.md
  - _bmad-output/project-context.md
  - design/README.md
  - design/SKILL.md
  - design/colors_and_type.css
  - design/ui_kits/web/README.md
  - design/ui_kits/mobile/README.md
designSystem: 'Rootline (design/ — pre-existing, treated as locked foundation)'
---

# UX Design Specification — ancestry-manager

**Author:** Mreppot
**Date:** 2026-05-12
**Brand:** Rootline (locked — see `design/` in the repository root)
**Companion docs:** `prd.md`, `architecture.md`, `epics.md`

---

> **Reading order.** This document derives the web UI for ancestry-manager from (a) the locked Rootline design system in `design/` and (b) the functional requirements in `prd.md`. Where the Rootline UI Kit's reference components show a feature this product does not have (e.g. record-match hint cards, multi-user collaborator chips), those references are explicitly out of scope and called out below. Where the PRD demands a surface the UI Kit doesn't show (universal inbox, AI-peer review queue, three-layer evidence display, artifact custody chains), this document fills that gap.

---

## 1. Executive Summary

### 1.1 Project Vision

ancestry-manager is a personal-first, AI-peer-augmented, MCP-server-exposed ancestry and artifact archive. The canonical store is plain-text markdown in a git repository — readable in thirty years, vendor-independent, push-to-GitHub for free backup. The web UI is the *primary human surface* over that store; the MCP server is the parallel surface for AI peers. The UX must make the three-layer evidence model (Source → Evidence → Conclusion), artifact custody chains, and AI-peer-staged-writes-with-provenance feel *natural to operate*, not punitively rigorous.

The magic moment the UX must deliver: **all the user's scattered ancestry research is centralized in one local, owned, plain-text archive — and an AI peer can answer questions about it and (with confirmation) manipulate the tree on the user's behalf, with every change auditable in git.**

### 1.2 Target Users

| Persona | Role in UX | Notes |
|---|---|---|
| **Mark (the developer-user)** | Sole MVP user. Reads, captures, edits, reviews AI proposals. | Deep technical fluency; high tolerance for archival rigor; impatient with hint-farming. |
| **Claude Desktop / any MCP-capable AI peer** | Second "user" of the system, but it consumes the *MCP surface*, not the web UI. The web UI's job is to *make every AI write reviewable, traceable, and reversible*. | Never appears in the UI as an interruption stream (FR70). Only appears in the Review Queue and in entity provenance badges. |
| **Family member (post-MVP year 1+)** | Read-only share-link recipient. | Not an MVP UI persona. The MVP must not bake in single-user-only assumptions: visibility classifications are in the data model, semantic HTML keeps share-link a11y future-proof. |

### 1.3 Key Design Challenges

1. **Three-layer evidence has to feel like one document.** The PRD's evidence rigor (FR8–14) is the product's defensibility, but if "Source → Evidence → Conclusion" reads as three nested clicks, users will collapse it back into one in their head. Resolution: a single expandable fact line where the layers cascade visually, not navigationally.
2. **AI-peer writes have to feel like collaboration, not contamination.** Hundreds of AI-staged writes can arrive at once (Journey 1D, ~700-item batches). The Review Queue must triage with filter + spot-check + bulk-accept in ~90 minutes, not 10 hours (FR45–53, NFR7).
3. **Capture must beat classification.** A 84-photo trip dump must land *before* the user names anything (FR18, FR25). The Inbox is the single most important capture surface and must be the lowest-friction surface in the product.
4. **No interruption stream.** FR70 forbids hint-farming. The Rootline UI Kit's reference "matches" / "discover" pattern is therefore *out of scope*; the Review Queue replaces it as the only place AI proposals surface.
5. **Personal-first.** Through v1.0: single-user, localhost, no login chrome. From v1.5 (ADR-P4): login chrome appears **only when auth mode is on**; local no-auth mode looks and behaves exactly as before, with no user menu, no login and no extra clicks. Everyone with an account sees everything; roles only remove edit controls (a viewer sees no edit, approve or upload actions). Every entity page stays share-link-ready (semantic landmarks, no mouse-only interactions); in the share view, living people render as a `<LivingPlaceholder>`.
6. **MUI + Rootline reconciliation.** Architecture mandates `@mui/material@^9.0.0` (React 19) for component primitives; Rootline ships as raw CSS tokens. The UX bridges this with a `rootlineTheme = createTheme(...)` that maps Rootline tokens to MUI palette / typography / shape / component overrides — MUI components, Rootline appearance.

### 1.4 Design Opportunities

- **The Review Queue is the signature surface.** No competitor has one. It is where Rootline's calm archival voice meets the product's most novel mechanic. The defining experience of the product lives here.
- **The Tree Canvas is the welcome moment.** The Rootline UI Kit already nails a calm, focusable pedigree visualization — keep it as the on-ramp from `/` for read-mode usage, even though most *work* happens in detail pages.
- **Surety as a first-class visual primitive.** A `<SuretyBadge>` reused everywhere (entity facts, Evidence claims, regions on scans) makes uncertainty visible without making the UI noisy.
- **Provenance attribution as a calm signal.** A small `<ProvenanceBadge>` (human / agent + model id) on every claim is the visual articulation of the "AI as peer" positioning.

---

## 2. Core User Experience

### 2.1 Core User Action

The single user action the product orbits is: **read or change a fact about a person, source, place, artifact, or event, with its evidence and provenance visible inline.** Every other action — capture, import, search, review, export, backup — feeds into or out of this central action.

### 2.2 Platform Strategy

- **Primary platform:** desktop web app, served by Fastify on `localhost:3000`, opened in the user's existing browser. macOS Chrome / Safari / Firefox first-class; Linux Chromium close behind; Windows best-effort (per PRD).
- **Secondary platforms (capture-only, not viewing):** iOS via Shortcut writing to a watched folder (FR28); email-to-inbox (FR28). These do not have UIs the user opens — they push to the canonical inbox.
- **Phones and tablets (Rootline 2.0, 2026-12-30):** the same web app works on phones and tablets for browsing and editing, by responsive layout (§12.1), not a separate app. The Rootline mobile UI Kit (`design/ui_kits/mobile/`) is a reference for phone patterns. *(Until 2.0 this line said mobile viewing was not a platform.)*
- **Not a platform:** native desktop wrapper. No Electron, no Tauri. The browser is the surface.

### 2.3 Effortless Interactions

These are the interactions that *must feel free* — the user should not stop to think before taking them. They are the candidates for aggressive optimization and keyboard-first design.

- **Open a person.** Click in the tree → drawer slides in (240 ms, `--ease-standard`). `<200 ms` p95 to first paint (NFR2). Detail page navigation by `cmd/ctrl-click` opens the full route, no modal.
- **Drop into the Inbox.** Drag a folder onto any page → drop zone appears anywhere → files ingest. Toast confirms `S-…` IDs assigned. No required-field modal blocks the drop.
- **Tag in bulk.** Inbox → shift-click range → press `t` → tag combobox → enter. Single git commit summarizes the batch.
- **Open the Review Queue.** Top-bar count badge → click → queue. Keyboard: `j`/`k` to walk items, `a` to approve, `r` to reject (modal for reason), `space` to expand diff.
- **Search anything.** `cmd/ctrl-k` from any surface → FTS5 full-text → results within 500 ms (NFR3) → enter to open.
- **Cite a source inline.** In any reasoning-note editor, `[[s` → autocomplete by Source title or ID → resolves to `[[source:S-…]]` on commit.
- **Promote Evidence to Conclusion.** On any Evidence card, "Promote to Conclusion" button → reasoning-note required → single click commits. (AI-originated Evidence cannot self-promote — that button stages a write for human review.)

### 2.4 Critical Success Moments

Moments where the UX must *feel* deliberately good — failure here makes the product feel like a database, not a craft tool.

| Moment | UX target |
|---|---|
| **First open after `pnpm start`** | Cold start to first interactive page ≤ 5 s (NFR1). Skeleton shows on load. The dashboard opens to recent edits — *the user resumes, doesn't restart*. |
| **First GEDCOM import lands** | Progress is honest. When import completes, the fidelity report opens as a first-class artifact (not a notification). The user sees "1,847 people landed, 2 sources stripped at the Ancestry boundary, 23 photos URL-only" — calm, archival, specific. |
| **Reviewing 700 AI-staged writes** | Filter to a sensible subset in ≤ 5 s. Spot-check sample of 30 in ≤ 90 minutes total triage. Bulk accept commits as ≤ 10 git commits, batch metadata preserved. |
| **Drawing a region on a Kurrent letter** | Annotorious mode enters instantly. Region snaps with the cursor. Saving the region without a transcription is a normal, unremarked action. |
| **Conflicting evidence appears** | Both statements are visible. Neither feels like an error. The preferred one is bolder; the rejected ones are equally present. Editing the reasoning note stages a write — never silently overwrites. |

### 2.5 Experience Principles

Five principles that govern every micro-decision in the UI. These are the tie-breakers when two patterns both feel reasonable.

1. **Surface uncertainty, never hide it.** Surety badges are everywhere. Conflicting evidence is shown, not collapsed. A Source with no transcription is *not* a warning state — it is a valid state.
2. **AI peers are visible, attributed, and reversible.** Every AI-originated claim wears a `<ProvenanceBadge by="agent">`. Every AI write lands in the Review Queue first. Nothing the AI does enters the canonical record silently.
3. **Capture before classify.** The Inbox accepts mess. No required field at capture. Classification is a later, optional, rewarding action — never a gate.
4. **The archive is a working document, not a database.** Dates show approximations openly (`c. 1894`, `bef. 1900`, `Cork → New York`). Voice is "we" and "your" — never "I", never "the user", never "the system says". No exclamation marks, even on success.
5. **One canonical action across surfaces.** Whether the user invokes an operation via the web UI or an AI peer invokes it via MCP, the underlying `core/withTransaction()` call, the validation, the staging behavior, and the audit-trail commit are identical. The UI never bypasses operations the MCP server uses.

---

## 3. Desired Emotional Response

### 3.1 Primary Emotional Goals

The product is for someone who wants to *do genealogy properly*, with the emotional weight of working on a family heirloom rather than playing an ancestry-as-entertainment game. The emotional palette is narrow and deliberate.

| Goal | Why it matters |
|---|---|
| **Quiet competence** | The user is a serious researcher; the UI must not patronize, gamify, or over-celebrate. Saving a fact says "Saved." — no exclamation, no animation flourish. |
| **Confident permanence** | Every commit feels like the act of a careful keeper. Git history is a feature, not plumbing. The user can see "this is mine, this will outlive the tool." |
| **Generous attribution** | Both human and AI contributions are visibly named — never anonymous. The user feels surrounded by *named contributors*, not by a mysterious system. |
| **Calm density** | A lot of structured information per page (evidence + provenance + backlinks + reasoning), but nothing strident. Warm neutrals, hairline borders, plenty of whitespace. |
| **Earned trust in AI** | The user can lower their guard around AI proposals over time *because the architecture proves itself* — every claim is sourced, every promotion is human-approved, every change is reversible. The UI must make this trust *feel structural*, not aspirational. |

### 3.2 Emotional Journey Mapping

| Journey moment | Desired emotion | UI mechanism |
|---|---|---|
| Open app for the first time | Hospitable, oriented | Recent-edits panel + tree canvas snapshot; no setup wizard, no empty-state lecture. *(Local mode. A fresh **server** install (Docker, ADR-P5) is the one exception: it opens a short first-run setup, see "v1.5 server setup".)* |
| Drop 84 trip photos into Inbox | Relieved (the photos are off the phone) | Instant batch confirmation; no required-field gates; `trip-2026-04-cologne` bulk tag auto-suggested from date |
| Find a conflicting fact in two sources | Curious, not stressed | Both statements visible; reasoning note inline; preference is a calm editorial act |
| Reviewing a batch of AI proposals | In control, not overwhelmed | Filter + spot-check + bulk-accept; provenance always visible; reject-with-reason is one keystroke |
| Promote AI Evidence to a Conclusion | Deliberate, accountable | Reasoning-note field is required; commit message preview shown; "this is your call" framing |
| Push to GitHub backup | Reassured | "Last successful push: 4 minutes ago" lives in the dashboard footer; not celebrated, just present |
| GEDCOM round-trip fidelity report | Honest reckoning | Report opens as a full document, not a banner; specific losses are named; no "everything imported successfully" optimism |

### 3.3 Micro-Emotions

- **Hover on a person node:** subtle warm-gray fill (`--neutral-94`), card lifts one elevation step. Quiet recognition.
- **Selected branch in tree:** primary green `--primary-40` selection state; *focused* person has the amber `--secondary-60` halo. Two visual registers, never confused.
- **Surety badge:** color is the signal. Certain/high lean green, medium neutral, low/negligible amber-leaning. No words read at the badge level; words appear in the tooltip.
- **AI provenance badge:** smaller and quieter than human-provenance — a `<Chip variant="outlined">` with the agent's model id and date. Not boastful, not apologetic.
- **Successful save:** `Saved` toast, bottom-left, 2 s, no icon. Material 3 standard motion.
- **Schema validation error:** Problem-Details rendered inline with `title` user-facing, `detail` collapsed behind "show technical details". Tone: precise, not blaming.

### 3.4 Design Implications

These emotions cascade into concrete design rules:

- **No exclamation marks anywhere in the product.** Buttons, toasts, success states, all sentence-case, period-or-none.
- **No emoji anywhere.** Material Symbols Rounded only.
- **No celebratory animations.** No confetti, no checkmark bounces, no progress-bar fanfare. The completed action *is* the celebration.
- **No gamification.** No streaks, no badges-for-completion, no "Tree Builder Level 4". The work is its own reward.
- **No hint-farming.** AI proposals only appear in the Review Queue. Notifications panel is the inbox-triage queue + recent edits, full stop.
- **Card-based, not list-dense.** Each entity-page section is a card on warm paper (`--neutral-99` over `--neutral-96`), with hairline border + `--elev-1`. Information is grouped, not flattened.

### 3.5 Emotional Design Principles

1. Sentence case. No exclamation marks. Voice is "we / your". Never "I", never "the user".
2. Density over decoration. The page can carry a lot of structured information if every element earns its place.
3. Warm neutrals as the resting state; amber appears only on the *currently focused* person, the *selected* item in a multi-select, and as a highlight color in a few status moments. Never on a primary button.
4. Every state has at least a calm fallback. Empty Source. Untriaged Inbox photo. Conclusion with no Evidence. None of these are errors; all of them are valid states with calm presentations.
5. Provenance is always visible. The badge is small, but it is *always* there.

---

## 4. UX Pattern Analysis & Inspiration

### 4.1 Inspiring Products Analysis

Drawn from the brief's "Patterns to Borrow" research synthesis and adapted to ancestry-manager's actual scope. Each pattern is mapped to a concrete UI surface, not held as abstract inspiration.

| Source product | Pattern borrowed | Where it lives in ancestry-manager |
|---|---|---|
| **Tropy** | Photo-of-source as primary unit; region annotation; bulk-import tagging | Source detail page + Inbox bulk-tag flow |
| **Zotero** | Source-as-first-class entity (separate from people); browser extension as one-click capture (post-MVP) | Source routes (`/sources`, `/sources/:id`) |
| **DEVONthink / Obsidian / Logseq** | Universal inbox; Smart Groups as saved-search folders; replicants (one item, multiple categories) | `/inbox`; left-sidebar Smart Groups list (Epic 8); cross-cutting Categories |
| **Wikipedia / Wikidata** | Inline citations as first-class; talk pages (post-MVP); disambiguation pages | `[[source:S-…]]` syntax + autocomplete in any markdown body; `/disambiguation/…` route (FR24) |
| **GitHub PR review** | Diff + approve/comment/reject in a queue; batch context; reviewer identity always visible | Review Queue single-item view (Story 7.4) |
| **GitHub Actions / Vercel deployments dashboards** | Batch identity surfaces explicitly; progress is honest; "what failed and why" is one click away | Review Queue batch headers; GEDCOM fidelity report viewer |
| **Material Design 3** | Surface elevation as semantic; tonal palettes; motion easings; component shapes | Foundation of the entire visual layer via Rootline tokens |
| **Linear** | Keyboard-first navigation; calm density; no superfluous chrome | Inbox + Review Queue keybindings (j/k/a/r/space); cmd-k command palette |

### 4.2 Transferable UX Patterns

These are the *patterns* — not the visual style — pulled forward into ancestry-manager:

- **Inbox-with-deferred-classification (DEVONthink).** Drop anything, classify later, never block on missing fields.
- **Region-with-deferred-transcription (Tropy).** Draw a region on a scan, attach a transcription later (or never).
- **First-class citations (Wikipedia).** Inline `[[source:S-…]]` everywhere claims appear, with display-label override (`[[source:S-…|the 1900 census]]`).
- **Diff-review-queue (GitHub PR).** Every staged change shows its proposed diff against the current state, with provenance and reasoning. Approve / edit-then-approve / reject-with-reason.
- **Batch identity (CI/CD dashboards).** Hundreds of related changes share a batch ID, can be filtered to, can be bulk-accepted, retain batch identity in every commit message.
- **Saved-search-as-folder (Smart Groups, DEVONthink).** A persistent left-sidebar entry that runs against the live corpus.
- **Bidirectional backlinks (Obsidian).** Every entity shows what references it. Tag-match backlinks are visually distinct from explicit `[[…]]` backlinks.
- **Command palette (Linear, VS Code).** `cmd-k` summons full-text search + navigation + frequently-used actions.

### 4.3 Anti-Patterns to Avoid

Patterns the *industry* uses for genealogy or knowledge work that this product *deliberately rejects*. Calling them out explicitly is part of the spec.

| Anti-pattern | Where it shows up | Why we reject it |
|---|---|---|
| **Hint stream / "new matches!" interruption** | Ancestry, MyHeritage, FamilySearch | FR70: AI proposals only in the Review Queue, never as an interruption. |
| **Auto-merge of AI-generated narratives into the canonical record** | Ancestry AI Story, MyHeritage AI Biographer | FR44, FR46: every AI write stages; promotion to Conclusion requires explicit human action. |
| **Gamification (streaks, badges, "tree completion %")** | Ancestry, MyHeritage | "Quiet competence" — the work is its own reward. No completion %. |
| **Hiding non-preferred evidence** | Most family-tree apps collapse conflicts to a single value | FR10: conflicting evidence is preserved, both statements visible with reasoning. |
| **Forcing fields at capture** | Most photo-management apps | FR18, FR25: Source with only an ID and a tag is fully valid. |
| **Single-statement-per-fact** | GEDCOM 5.5.1 collapses to one preferred value | FR12: multi-statement-with-rank, all statements retained. |
| **Vendor-locked image hosting** | Ancestry sources held in their cloud | (B) hybrid + (A') selective-local-pull strategy; user can always pull-local. |
| **Subscription gating on data integrity** | Ancestry charges for export, sources, etc. | FR69: data integrity features (export, backup, raw access, history) are never gated. |
| **Mouse-only interactions** | Most tree visualizers | Even though WCAG isn't an MVP gate, every primary flow is keyboard-navigable. |
| **Silent autocorrect** | Most "smart" UIs | FR60: any normalization that changes data stages a write the user reviews. |
| **Toast-as-only-error-feedback** | Common SPA pattern | Problem-Details rendered inline with `title` + collapsed `detail` — user-readable + technical. |

### 4.4 Design Inspiration Strategy

The inspiration combines visually into:

- **Material Design 3 shape and motion**, **archival warmth in color**, **Tropy/Zotero discipline about sources**, **GitHub-PR clarity about diffs and approvals**, **Linear-grade keyboard navigation in dense surfaces**, and **Wikipedia-grade respect for citations**. None of those are individually surprising; the combination — and applying it to *family genealogy* — is.

---

## 5. Design System Foundation

### 5.1 Design System Choice

**Decision: Rootline (the locked design system in `design/`) as the brand layer, atop MUI v9 as the component primitive layer, bridged by a `rootlineTheme` MUI theme.**

This is non-negotiable because:

- `design/` ships a complete, opinionated Material Design 3–inspired token system (`design/colors_and_type.css`), a logo and brand voice, an icon vocabulary (Material Symbols Rounded), and reference UI Kits for web and mobile. The product brief and PRD assume MUI for the component layer. The two are compatible by design — Rootline is *MD3-inspired* and MUI is *MD3-implementing*.
- Re-deriving a design system here would discard work the user has already approved and committed.
- The architecture mandates `@mui/material@^9.0.0` (project-context.md, `language_rules`). MUI provides accessible primitives, theming, and a known-stable interaction model.

### 5.2 Rationale for Selection

- **Rootline is the source of truth for *appearance and voice*.** Colors, type, motion, iconography, voice rules, spacing, elevation, radii, components-as-paper. The CSS tokens in `design/colors_and_type.css` are the canonical token set.
- **MUI is the source of truth for *interaction primitives*.** `Button`, `TextField`, `Drawer`, `Dialog`, `Snackbar`, `Skeleton`, `IconButton`, `Chip`, `Menu`, `Tabs`, etc. — all from `@mui/material@^9.x` with `@emotion/react` styling.
- **The bridge is a single MUI `createTheme()` configuration** (`packages/web/src/theme/rootlineTheme.ts`) that imports Rootline tokens and produces a MUI theme: palette mapped from Rootline color roles, typography from Rootline font scales, shape from Rootline radii, motion from Rootline durations and easings, component overrides where Rootline patterns disagree with MUI defaults (pill buttons, hairline-border cards, no caps on labels).

### 5.3 Implementation Approach

```ts
// packages/web/src/theme/rootlineTheme.ts (sketch)
import { createTheme } from '@mui/material/styles';
import '../../../../design/colors_and_type.css'; // mounts CSS custom properties

export const rootlineTheme = createTheme({
  palette: {
    mode: 'light',
    primary:   { main: 'var(--primary-40)', light: 'var(--primary-60)', dark: 'var(--primary-30)' },
    secondary: { main: 'var(--secondary-60)', light: 'var(--secondary-80)', dark: 'var(--secondary-40)' },
    error:     { main: 'var(--error)' },
    warning:   { main: 'var(--warning)' },
    info:      { main: 'var(--info)' },
    success:   { main: 'var(--success)' },
    background: { default: 'var(--bg)', paper: 'var(--surface)' },
    text:      { primary: 'var(--fg-1)', secondary: 'var(--fg-2)', disabled: 'var(--fg-4)' },
    divider:   'var(--border-1)',
  },
  typography: {
    fontFamily: 'var(--font-sans)',
    h1: { fontFamily: 'var(--font-display)', fontSize: 'var(--text-display)', lineHeight: 1.08 },
    h2: { fontFamily: 'var(--font-display)', fontSize: 'var(--text-display-sm)', lineHeight: 1.12 },
    h3: { fontSize: 'var(--text-headline)', fontWeight: 600 },
    h4: { fontSize: 'var(--text-title-lg)', fontWeight: 600 },
    h5: { fontSize: 'var(--text-title)', fontWeight: 600 },
    h6: { fontSize: 'var(--text-title-sm)', fontWeight: 600 },
    body1: { fontSize: 'var(--text-body-lg)', lineHeight: 1.55 },
    body2: { fontSize: 'var(--text-body)', lineHeight: 1.5 },
    button: { textTransform: 'none', fontWeight: 600 },     // sentence case, never caps
  },
  shape: { borderRadius: 12 },
  transitions: {
    duration: { shortest: 150, short: 240, standard: 240, complex: 400, enteringScreen: 240, leavingScreen: 240 },
    easing:   { easeInOut: 'cubic-bezier(0.2, 0, 0, 1)' /* var(--ease-standard) */ },
  },
  components: {
    MuiButton:     { styleOverrides: { root: { borderRadius: 999, paddingInline: 18 } } }, // pill
    MuiCard:       { styleOverrides: { root: { borderRadius: 12, border: '1px solid var(--border-1)', boxShadow: 'var(--elev-1)' } } },
    MuiTextField:  { defaultProps: { variant: 'outlined' }, styleOverrides: { root: { '& .MuiOutlinedInput-root': { borderRadius: 10 } } } },
    MuiDialog:     { styleOverrides: { paper: { borderRadius: 24, boxShadow: 'var(--elev-4)' } } },
    MuiDrawer:     { styleOverrides: { paper: { boxShadow: 'var(--elev-5)' } } },
    MuiChip:       { styleOverrides: { root: { borderRadius: 999, fontWeight: 500 } } },
    MuiTooltip:    { styleOverrides: { tooltip: { background: 'var(--neutral-10)', fontSize: 'var(--text-label)' } } },
  },
});
```

- **Material Symbols Rounded** are loaded via the Google Fonts CDN link from Rootline (`design/README.md` quick-start). Imported once in `index.html`. Outlined by default; filled variant only for active nav items.
- **Dark mode** is supported by Rootline (`.dark` class on `<html>`) but is **opt-in only in MVP**; user toggle in the top-bar settings menu, persisted to `localStorage`. Default light per design system.

### 5.4 Customization Strategy

- Custom components (SuretyBadge, ProvenanceBadge, EvidenceCard, etc. — see Section 9) are built on top of MUI primitives + Rootline tokens. They are *not* a parallel design system; they are project-specific compositions.
- Rootline CSS tokens are the *source of truth* for color and type — components reference `var(--…)` rather than re-encoding hex values. Token-changes propagate automatically.
- Where Rootline and MUI defaults conflict, Rootline wins (pill buttons, hairline cards, sentence-case button labels, no all-caps tabs).
- Where Rootline provides reference UI Kit components (`design/ui_kits/web/*.jsx`) that don't fit MVP scope (e.g., the "discover matches" pattern, multi-collaborator chips), those references are *visual inspiration only* — they are not imported into `packages/web`.

---

## 6. Defining Experience

### 6.1 The Defining Experience

**The defining experience of ancestry-manager is reviewing a batch of AI-peer-staged writes in the Review Queue.** This is the surface no other genealogy tool has, the surface where the product's "AI as peer, not as feature" stance becomes physical, and the surface that completes the magic-moment loop: *Mark asked Claude to extract something → Claude proposed it with full provenance → Mark reads, edits, approves → it commits to git with both his and Claude's reasoning preserved.*

Everything else in the product supports this surface. The Inbox makes it cheap to feed the archive. The entity pages make it readable. The tree canvas makes it browsable. The Review Queue is where the user lives during migration and during ongoing research with an AI peer.

### 6.2 User Mental Model

The user thinks in terms of:

- **Entities.** People, sources, places, artifacts, events. Each has its own page.
- **Claims about entities.** With surety. With provenance. With reasoning.
- **Sources behind claims.** Documents, photos, transcriptions.
- **Custody of objects.** Who has the bible now. Who had it before.
- **Proposed changes.** Either the user's drafts or an AI peer's proposals, all routed through the same review-and-commit flow.
- **The repo.** A git repository the user can `git log` outside the app if they want to.

The UI must surface these objects-and-relationships *as-they-are*, not flatten them into a single "edit a profile" pane.

### 6.3 Success Criteria for the Core Experience

The Review Queue is "succeeding" when:

- A 500-item batch loads in ≤ 2 s (NFR7).
- Filtering by `batch_id` + `surety` + `proposed_by` returns in ≤ 200 ms.
- Single-item review (open diff, read provenance, type a reasoning note, approve) takes ≤ 30 s for a typical claim.
- A 700-item batch can be triaged in ≤ 90 minutes (Journey 1D).
- Spot-check sampling pulls 30 random items in ≤ 200 ms.
- After approval, the canonical record updates within 1 s of the click; the queue auto-refreshes within 1 s of an AI peer adding a new staged write (Story 7.6).
- The user can always see, on every staged write, the model + version + date + prompt-template that proposed it. *Provenance is never one click away — it is on the row.*

### 6.4 Novel vs Established UX Patterns

| Pattern | Status |
|---|---|
| Tree canvas with pan/zoom + drawer | Established (Rootline UI Kit) |
| Universal Inbox with bulk drag-drop | Established (DEVONthink, Tropy) |
| Region annotation on scans | Established (Annotorious) |
| Smart Groups, backlinks, command palette | Established (Obsidian, Linear) |
| **Three-layer evidence display (Source → Evidence → Conclusion expandable on a single fact line)** | **Novel-to-genealogy** — borrowed from archival/library science but with no consumer-genealogy precedent |
| **AI-provenance badge on every claim** | **Novel-to-genealogy** — explicit attribution-of-AI-claims with model+version+date |
| **Bulk review queue with batch identity preserved through git commits** | **Novel-to-genealogy** — pulled forward from CI/CD dashboards |
| **Conflict-preservation UI (both statements visible, ranked, reasoning inline)** | **Novel-to-consumer-genealogy** — collapsing conflict is the industry default |
| **Region-without-transcription as a fully valid state** | **Novel-to-consumer-genealogy** — most tools warn or nag on "incomplete" sources |
| Two-path migration flow (GEDCOM round-trip + AI-peer extraction proof) | Novel — a v0.1 acceptance UX rather than a product feature, but it ships as a visible report (FR30) |

### 6.5 Experience Mechanics

Concrete mechanics that compose the defining experience:

- **The Review Queue surface (`/review-queue`).** Filter bar (top), list rows (left ~40 % of width), proposed-change diff (right ~60 %). Keyboard-first. Auto-refreshing via SSE. Batch headers separate runs.
- **The Evidence fan-out.** Every fact on every entity page is *click-to-expand*. Collapsed: a single line with surety badge and the Conclusion text. Expanded: the Evidence claims, each with their cited Source via `<EntityLink>` and a reasoning note. Visually distinct layers (Conclusion = primary text; Evidence = `body2` indented; Source = `<EntityLink>` chip).
- **The provenance trail.** A small `<ProvenanceBadge>` is *always* visible on Evidence cards. Hover reveals the full commit hash + commit message + reasoning. Click takes the user to the git-log-rendered view of that commit (Epic 10 polish; placeholder in earlier epics).
- **The conflict pair.** When two statements disagree on the same fact, both render. The preferred one is bolder. The non-preferred one is full-opacity, not dimmed. Below: a reasoning-note editor explaining why one is preferred. Editing stages a write — never silently overwrites.
- **The capture path.** A folder of photos drops anywhere in the app. Drop zone overlay appears across the viewport. Drop → batch of `S-<ULID>` stubs created → toast confirms `84 sources imported`. The user can immediately bulk-tag from a keyboard shortcut without leaving the Inbox.
- **The keyboard layer.** Inbox and Review Queue both share `j`/`k` navigation, `a`/`r` for approve/reject, `t` for tag, `space` to expand. `cmd-k` opens the command palette anywhere.

---

## 7. Visual Design Foundation

### 7.1 Color System

The complete token set is defined in `design/colors_and_type.css`. Summary of the *roles* this product uses:

#### Tonal families

- **Primary — Forest / Heritage Green.** `--primary-10` … `--primary-99`. Brand color: `--primary-40` (`#1f6b4a`). Used for primary actions, focused tree branches, link color, focus rings (`--ring`).
- **Secondary — Amber / Patina.** `--secondary-10` … `--secondary-95`. Accent: `--secondary-60` (`#c89858`). Used *only* as a highlight — the currently focused person, the selected item in multi-select, the surety "approximate" indicator. Never on a primary button.
- **Tertiary — Slate Blue.** `--tertiary-10` … `--tertiary-90`. Accent for info / secondary highlights / informational chips.
- **Neutral — Warm Cream.** `--neutral-0` … `--neutral-100`. App background `--neutral-96`; raised surface `--neutral-99`; subdued surface `--neutral-94`.

#### Semantic roles (used by components, not tonal values directly)

| Role | Light token | Use |
|---|---|---|
| `--bg` | `--neutral-96` | App background |
| `--surface` | `--neutral-99` | Cards, paper |
| `--surface-variant` | `--neutral-94` | Hover backgrounds, subdued surface |
| `--surface-raised` | `--neutral-100` | Modals, drawers |
| `--surface-sunken` | `--neutral-94` | Inset zones |
| `--fg-1` | `--neutral-10` | Primary text |
| `--fg-2` | `--neutral-40` | Secondary text |
| `--fg-3` | `--neutral-50` | Tertiary / hints |
| `--fg-4` | `--neutral-70` | Disabled |
| `--border-1` | rgba black 8 % | Hairline border |
| `--border-2` | rgba black 14 % | Card / input outline |
| `--accent` | `--primary-40` | Primary actions, links |
| `--ring` | rgba primary-40 28 % | Focus ring |

#### Surety palette (defined by this product, derived from semantic roles)

Surety is a five-step enum; each step gets a consistent color across the product. The `<SuretyBadge>` component is the canonical renderer.

| Surety | Background token | Foreground token | Visual cue |
|---|---|---|---|
| `certain` | `--success-container` (`--primary-90`) | `--primary-20` | Filled, solid |
| `high` | `--primary-95` | `--primary-30` | Filled, lighter |
| `medium` | `--neutral-94` | `--neutral-30` | Filled, neutral |
| `low` | `--secondary-90` | `--secondary-30` | Filled, amber-leaning |
| `negligible` | `--surface` | `--fg-3` | Outlined, dotted border |

#### Provenance palette

| Provenance | Visual treatment |
|---|---|
| `human` | Filled `<Chip>` in `--neutral-94` with `--fg-1` text. Initial avatar (when multi-user post-MVP). |
| `agent` (AI peer) | Outlined `<Chip>` with `--accent` text + model id (`claude-sonnet-4-7`) and date. Hover reveals prompt-template id and full provenance string. |

### 7.2 Typography System

Fonts loaded from Google Fonts CDN per `design/colors_and_type.css`. Bound to MUI via the `rootlineTheme` typography block.

| Token | Family | Use |
|---|---|---|
| `--font-display` | Instrument Serif | Page titles in detail views, person-name detail headers, dashboard heading, GEDCOM-import report titles |
| `--font-sans` | DM Sans | Everything else — buttons, labels, body, lists, tooltips |
| `--font-mono` | JetBrains Mono | Stable IDs (`P-01HX…`), GEDCOM tags, dates in raw form, region coordinates |

#### Type scale (matched to Rootline)

| Token | Size | Where it lives |
|---|---|---|
| `--text-display-lg` | 56 px | Empty-state hero (rare) |
| `--text-display` | 44 px | Detail page hero — Person name, Source title |
| `--text-display-sm` | 36 px | Section heroes (e.g., "Review Queue", "Universal Inbox" page titles) |
| `--text-headline` | 28 px | H1 in markdown bodies |
| `--text-title-lg` | 22 px | Card heads, drawer titles |
| `--text-title` | 18 px | Section headings within a page |
| `--text-title-sm` | 16 px | Subsection labels |
| `--text-body-lg` | 16 px | Default body, primary text |
| `--text-body` | 14 px | Dense lists, cards |
| `--text-body-sm` | 13 px | Captions, secondary metadata |
| `--text-label` | 12 px | Form labels, chip text |
| `--text-overline` | 11 px tracked +0.12em | Section overlines (e.g., "EVIDENCE") |

**Substitution policy** is per `design/README.md`: Instrument Serif + DM Sans + JetBrains Mono are loaded from Google Fonts; swap for brand-licensed fonts if/when they exist. The license placeholder (MIT vs Apache 2.0) does not affect typography.

### 7.3 Spacing & Layout Foundation

4-px base scale, tokens `--space-1` … `--space-12`. Three layout densities, each tied to a class of surface:

| Density | Spacing token usage | Where |
|---|---|---|
| **Spacious** (`--space-7` / `--space-8` between major blocks) | Dashboard, entity detail hero areas, GEDCOM report viewer | Surfaces meant for reading or contemplation |
| **Comfortable** (default — `--space-5` / `--space-6` between blocks, `--space-4` within blocks) | Most entity pages, Source pages, Place pages | Default body density |
| **Dense** (`--space-3` between rows, `--space-2` within rows) | Inbox grid, Review Queue list, Search results, People list | High-information surfaces with keyboard navigation |

#### Page grid

- **Topbar:** fixed, 56 px tall, full width. Logo (mark only on narrow widths) + global search (`cmd-k`) + Review Queue count + dashboard link + settings menu.
- **Left rail (sidebar):** fixed, 240 px wide (collapsible to 56 px), full height under topbar. Sections: Tree, People, Sources, Places, Artifacts, Inbox, Review Queue, Smart Groups (Epic 8), Settings.
- **Main content area:** scrolls, fluid width, max content width 1080 px for read-mode pages (Person, Source, Place, Artifact), full-width for two-pane surfaces (Inbox, Review Queue).
- **Right drawer (optional, per page):** 420 px, slides in from right with `--dur-long` (400 ms) animation. Used on tree canvas for person detail; never required (the route-based detail page is canonical).
- **FAB (optional, per page):** bottom-right floating action button for context-specific primary action. *Not* used as the only path to an action — also surfaced in the topbar / detail page.

#### Card-paper pattern (from `design/README.md`)

> Cards: warm-white paper (`--neutral-99`) on `--neutral-96` background, 1 px hairline border, `--elev-1` shadow, 12–16 px radius.

This is the dominant visual unit. Every section of an entity page is a card. Cards do not nest more than one level deep (a card-in-a-card is forbidden — split into two adjacent cards instead).

### 7.4 Accessibility Considerations

Per PRD: WCAG compliance is **not** an MVP gate (the user is the developer; he's the only human user). However, the architecture must not *preclude* post-MVP family-share-link accessibility. Implementation rules:

- **Semantic HTML.** `<button>` not `<div onclick>`; `<nav>` for navigation; `<main>` for the main content area; headings in order (`<h1>` per page, `<h2>` per section).
- **Keyboard navigability is a hard rule for two surfaces:** Inbox and Review Queue. Tab through items; `j`/`k` to move; `space` to expand; `a`/`r` to act; `cmd-k` for command palette. Tree canvas keyboard navigation is best-effort.
- **Focus states are always visible.** `--ring` (`0 0 0 3px rgba(31,107,74,0.28)`) wraps any focused interactive element. Never hidden.
- **Color is never the sole signal.** Surety has a label (`SuretyBadge` shows "high" text by default, color is a redundant cue). Provenance shows a textual model id, color is supportive.
- **Contrast.** `--fg-1` on `--surface` and `--fg-1` on `--bg` are ≥ 7:1 (verified against Rootline tokens). `--fg-2` on `--surface` is ≥ 4.5:1.
- **Skeleton loading, never blank pages, never full-page spinners** (project-context.md rule).
- **Alt text on attached scans is captured at attachment time if the user provides a description.** Empty alt is acceptable when the image is purely illustrative; the scan filename is the fallback `aria-label`.

---

## 8. Design Direction Decision

### 8.1 Design Directions Explored

Because the Rootline design system is a *locked foundation*, the design directions worth exploring at this stage are not about color/type/voice (those are decided) but about **information architecture and the navigation/density posture of the application**. Three directions were considered:

#### Direction A — **Canvas-First (Tree-centric)**

Tree canvas is the home page; every entity is reached *through the tree*. Universal Inbox, Sources, Review Queue are secondary tabs. The Rootline UI Kit's `App.jsx` reference (tree + drawer) is the dominant pattern; the rest of the product fits around it.

- **Pros:** Closest to the Rootline UI Kit reference. Most familiar to genealogy users coming from Ancestry/MyHeritage. Beautiful, "warm map of the family" hero experience.
- **Cons:** Underweights the Review Queue and Inbox, which are the actual *workhorses* of the v0.5 magic moment. Discourages capture-first workflows. Doesn't fit the AI-peer-collaboration framing.

#### Direction B — **Workspace (Dashboard-first, dense)**

Dashboard is the home page, with triage queue + recent edits + Review Queue counts + recent batches. The tree is one of several navigable views. Inbox and Review Queue are primary surfaces, not secondary tabs.

- **Pros:** Reflects how the product actually works in v0.5/v1.0 — the user spends most time in capture, review, evidence editing. Matches the "personal-research workstation" framing more than the "family-tree-art" framing.
- **Cons:** Less immediately delightful on first open. Risk of feeling like Jira if not held with Rootline's archival warmth.

#### Direction C — **Hybrid (Dashboard home, Tree as featured surface, Workshop posture)** ★ chosen

Home page (`/`) is a calm, archival dashboard: recent edits + inbox triage count + Review Queue count + a compact tree snippet ("Mark's current focus" — the tree fragment centered on the most-recently-edited Person) + a "Continue where you left off" prompt. Every other surface is one click away in the left rail. The Tree canvas is its own first-class route (`/tree`), entered when the user wants the full pedigree visualization.

- **Pros:** Honest about how the product is *used* (Direction B) while still preserving the tree as a hero experience that anchors the brand (Direction A). Matches the PRD's "light dashboard — triage queue size + recent edits panel" requirement (FR67) plus the eventual full dashboard (Epic 9).
- **Cons:** More to design and build than either pure direction.

### 8.2 Chosen Direction

**Direction C — Hybrid.** The application is a *workshop with a beautiful map on the wall*: the user enters the workshop (the dashboard), works at the bench (Inbox / entity pages / Review Queue), and looks at the map (Tree canvas) when they want to. The Rootline UI Kit's tree pattern carries through; the Inbox and Review Queue carry the v0.5 workhorses; the dashboard ties the two together.

### 8.3 Design Rationale

- Honors the PRD's actual capability mix (FR25–28 capture; FR45–53 review queue; FR67 dashboard; FR64 SPA).
- Preserves the Rootline UI Kit's tree-canvas pattern as a deliberate, beautiful surface — but doesn't make it the only entry point.
- Maps cleanly to the routes mandated by Story 2.1: `/`, `/people`, `/people/:id`, `/sources`, `/sources/:id`, `/places/:id`, `/artifacts/:id`, `/review-queue`, `/inbox`. We add `/tree` as a dedicated tree canvas route plus `/import` for GEDCOM-import surface and `/import/reports/:id` for fidelity-report rendering.
- Fits the brief's "research workstation" framing.

### 8.4 Implementation Approach

Information architecture (full route map):

```
/                       Dashboard — recent edits, inbox count, queue count, tree snippet, last-push timestamp
/tree                   Full tree canvas (pan/zoom, focused person, family branches)
/people                 People list (paginated, sortable)
/people/:id             Person detail (facts, evidence, backlinks, attached sources, custody links)
/sources                Sources list
/sources/:id            Source detail (image + region annotations + transcriptions + claims + metadata)
/artifacts              Artifacts list
/artifacts/:id          Artifact detail (description, current custodian, custody chain timeline, acquisition records, photos)
/places                 Places list
/places/:id             Place detail (temporal name history, place hierarchy, references)
/events/:id             Event detail (post-v0.5, optional)
/inbox                  Universal inbox (drag-drop, bulk tag, untriaged stubs)
/review-queue           AI-peer staged writes — list + filter + diff + approve/reject
/review-queue/:reqId    Single staged-write detail (full diff, provenance, reasoning, history)
/smart-groups           List of saved Smart Groups (v1.0)
/smart-groups/:id       Smart Group results (v1.0)
/categories/:tag        Category browse (v1.0)
/import                 GEDCOM 5.5.1 import — file picker, in-progress, fidelity report link
/import/reports/:date   Rendered fidelity report
/disambiguation/:slug   Disambiguation page for shared names (FR24)
/backup                 Backup status + push + encrypted snapshot + restore (v1.0)
/settings               Theme, data repo path, MCP transport config, debug flags
```

**v1.5 identity routes** (ADR-P4, Epic 27; present only in auth mode, except `/s/:token`, which is for share links):

```
/login                  <LoginForm>: username + password; returns to the page that asked for login
/setup                  First-owner setup: one-time setup code, then username + password (only until an owner exists)
/settings/users         <UsersTable>: add, change role, disable, reset password, unlock (owner)
/settings/tokens        <TokenManager>: own tokens with name, scopes, expiry; shown once on creation (all users)
/shares                 Share-link manager: list, create (<ShareLinkDialog>), revoke (owner)
/s/:token               Share-link view: read-only, scoped, living people as placeholders; plain page when expired (account holders see everyone)
```

**v1.5 identity components:**
- `<UserMenu>`: header, right side, **only in auth mode**: display name, role, tokens, log out, log out everywhere.
- `<LivingPlaceholder>`: in the share view only, a living person shown as "Living" in muted text with no dates, photo, facts or links to evidence. Relations stay so the tree keeps its shape. Tree node, person-page header and relation-list variants.
- `<ShareLinkDialog>`: scope (this person / this family line with ancestor and descendant generation steppers / a saved view), label, expiry (required, default 30 days), and a copy-link field after creation.
- A plain "You don't have access to this" state for 403, and the login screen for 401.

**Accessibility:** the share-link view (`/s/:token`) must pass WCAG 2.2 AA from v1.5, since its users are relatives on unknown devices.

**v1.5 server setup** (ADR-P5, Epic 28; **server mode only**, never in local mode):

```
/setup                  Step 1–2 (existing): setup code, then the owner account
/setup/server           Steps 3–6 of the first-run setup (owner only, until the server is configured)
/settings/server        Settings → Server: repo, binaries, basics, sync status (owner only, after setup)
```

- **First-run setup flow.** It appears only when a server-mode install has no data repo yet. One column, with a step indicator ("Step 3 of 6"), Back and Next, and the current step's errors shown inline next to the field.
  1. **Setup code** (existing `/setup`).
  2. **Owner account** (existing `/setup`).
  3. **Data repo.** Three choices as radio cards:
     - *Clone from GitHub*: a remote URL field (`git@github.com:you/repo.git`), then **Create deploy key**. The public key is shown in a monospace box with a Copy button and the instruction "Add this key to the repository on GitHub → Settings → Deploy keys, and tick *Allow write access*". Then **Test access**, with results per check (read ✓, write ✓ / ✗ with a plain reason such as "the key was added without write access").
     - *Use the existing folder*: shows the folder's remote URL to confirm.
     - *Start an empty archive*.
  4. **Binaries.** Three choices:
     - *Cloudflare R2 / S3*: endpoint, bucket, region, access key id, secret key, then **Test connection**, with results per step (put, read, delete).
     - *A folder on the server*.
     - *None for now*.
  5. **Basics.** The server's commit name and email (prefilled from the owner's account), and how often to push to GitHub (minutes, default 15).
  6. **Finish.** A summary, then **Finish setup**. Progress shows in steps (cloning with a count of objects, building the index with entities done of total, starting), then "Your archive is ready" and a button to open it.
- **Locked fields.** A field set by the environment or the config file is read-only, with a lock icon and a caption: "Set by the environment (`ANCESTRY_S3_BUCKET`)" or "Set in the config file".
- **Secrets** are never shown again after saving. The field reads "Saved" with a **Replace** button, which opens an empty field.
- **Failure states,** each with a plain sentence and a retry:
  - the key wasn't added or has no write access;
  - the host key doesn't match;
  - the network can't be reached;
  - the R2 keys are wrong or the bucket is missing;
  - the clone failed (the server stays in setup, and nothing is half-configured).
- **Settings → Server** (owner only): the same fields as steps 3–5. The repo is read-only once set; binaries and basics can be edited.
  - It adds a **Sync** panel: state (in sync, ahead or behind by N commits, offline with the next retry time, stopped by a conflict), the last successful push, **Sync now**, and **Resume** after a conflict.
  - A conflict also shows a banner to the owner on every page: "Pushing to GitHub is paused: GitHub has changes that conflict with this server. Nothing is lost. Resolve it, then press Resume in Settings → Server."
- The Settings page shows a **"Server"** link card for the owner in server mode.
- The MCP panel shows the server's LAN address instead of `127.0.0.1`.

Left-rail order (top to bottom): Dashboard → Tree → People → Sources → Places → Artifacts → Inbox → Review Queue → Smart Groups → Settings.

Routing uses React Router v7. All routes are SPA-client-side. Browser back/forward works at every level.

---

## 9. User Journey Flows

Each journey below derives from a PRD persona+journey pair. The PRD provides the *narrative*; this section provides the *flow through UI surfaces and their UX mechanics*. Component names in **bold** are defined in Section 10.

### 9.1 Journey 1A — "I asked my archive a question and it answered"

Mark opens Claude Desktop and asks for "all Reppots born in Cologne before 1850 with surety levels and Source attachment status." Claude returns the results in prose; Mark wants to dig into the two unsupported ones in the web UI.

```
Claude Desktop (external)                       Web UI
─────────────────────────                       ─────
                                                Mark opens http://localhost:3000/
                                                  → Dashboard renders within 5s (NFR1)
                                                  → "Recent edits" panel shows nothing new

Claude returns prose answer with                Mark sees Review Queue badge in topbar: "2 staged writes"
   3 person IDs:                                  → clicks badge → /review-queue
   P-01HX... (high, baptismal)                    → list shows 2 rows from Claude's run
   P-01HY... (medium, inference-only)             → both proposing surety changes to P-01HY and P-01HZ
   P-01HZ... (medium, inference-only)             → first row selected by default; diff visible on right

Claude proposes surety changes:                 Mark presses 'space' to expand diff
   surety: medium → low                           → ProposedDiff renders the change
   reasoning: "no underlying Evidence found"      → ProvenanceBadge shows agent + model + date
                                                  → Reasoning note shown
                                                Mark edits the reasoning note ("Looked at
                                                  archive — confirm no Evidence")
                                                  → presses 'a' → ApproveDialog opens
                                                  → confirms reasoning → enter to commit
                                                  → green Saved toast (2 s)
                                                  → row dimming for 240 ms before removing
                                                Mark does the same for second row
                                                  → after both: queue is empty
                                                  → "Push to backup" prompt in dashboard footer
                                                  → Mark clicks → git push runs → "Last push: 4 s ago"
```

**Surfaces touched:** `/` (dashboard) → `/review-queue` → SingleStagedWriteDetail → ApproveDialog → toast → backup push.

**Failure modes the UI must handle:** AI provenance fields missing on the staged write (server fails closed — Mark sees Problem-Details inline, can investigate via commit log); reasoning-note unsaved-changes warning if Mark navigates away mid-edit; git push auth failure (Problem-Details panel on dashboard, never silent).

### 9.2 Journey 1B — "I just got back from a research trip"

Mark has 84 phone photos. He wants them off the phone, into the archive, with a single trip tag — no naming, no classification, no person assignment.

```
Mark opens http://localhost:3000/inbox
  → Dashboard count says "0 untriaged"; Inbox is empty grid
  → Drop zone is the full Inbox grid by default
  
Mark drags folder from Finder onto the browser
  → InboxDropZone activates (full-viewport overlay with --primary-95 tint, dashed border)
  → "Drop 84 files to add to inbox" message
  → Drop
  → Toast: "Importing 84 sources..." with progress
  → After ≤30 s (NFR target for Story 6.1): 84 cards in inbox grid
  → Each card: thumbnail, S-<ULID> in JetBrains Mono, file size, "no tags" chip
  
Mark selects-all (cmd-a) → 84 cards highlighted with --secondary-60 focus ring
  → Presses 't' → BulkTagDialog opens
  → Types "trip-2026-04-cologne-archives" → autocomplete suggests new tag → enter
  → Confirm → dialog closes → toast: "84 sources tagged"
  → Cards now show the tag chip
  
Mark selects 3 specific cards (Kurrent letter photos)
  → Presses 't' → adds tag "letter, kurrent"
  → No transcription, no Person assignment
  
Mark closes the laptop. Sources are valid, in git, queryable by tag.
```

**Surfaces touched:** `/inbox` → `InboxDropZone` → `BulkTagDialog` → toast.

**Latent surface (months later):** Mark opens P-01HX… (Heinrich Reppot). The Person detail's `<BacklinksPanel>` surfaces a tag-match backlink to one of the April photos (tag `place:cologne` on the photo matches Heinrich's birthplace). Mark clicks → Source detail → draws a region with Annotorious → attaches a transcription → an Evidence claim → cites Heinrich → commits.

### 9.3 Journey 1C — Path A + Path B v0.1 acceptance

This is a *v0.1 deliverable*, not a typical user flow, but it surfaces in the UI as the GEDCOM import + fidelity report.

```
Mark opens /import (only available in v0.5+ with a real UI; in v0.1 it is a CLI/MCP)
  → File picker: select Ancestry GEDCOM 5.5.1 file
  → Progress: "Importing 5,000 entities..." (≤ 5 min, NFR5)
  → Complete: notification "1,847 people, 3,210 sources, 84 places, 23 events imported.
                            View fidelity report."
  → Click "View fidelity report"
  → /import/reports/2026-05-12 renders the structured report:
      - Records landed (by type)
      - Fields dropped (with original @id@ refs)
      - Photos URL-only vs embedded
      - Sources stripped at Ancestry export boundary
      - Each row links to the imported entity
  → Bottom of report: "Material loss: 14%. Threshold for rescoping: 30%. Continue to v0.5 work."
```

**Path B in the v0.1 surface:** Path B is exercised entirely through Claude Desktop + MCP; the staged extractions surface in `/review-queue` exactly like Journey 1A's surety changes.

### 9.4 Journey 1D — Claude moves my Ancestry tree batch-by-batch

The scaled migration. Mark instructs Claude to extract source-list-and-detail for 140 Reppots that the GEDCOM import landed bare. Claude works for 3 hours; produces ~520 staged Sources + ~190 staged Evidence claims under `batch-2026-09-15-reppots-source-recovery`.

```
While Claude is working:
  → Mark watches the Review Queue with SSE auto-refresh
  → Topbar count climbs: 50 → 200 → 500 → 710
  → BatchHeader appears: "batch-2026-09-15-reppots-source-recovery — 710 staged"

Mark filters by batch_id (filter pill in top bar)
  → ReviewQueueList shows only this batch
  → Filters by type=Source → 520 rows
  → Selects all → BulkActionBar appears at bottom:
       [Approve all (520)] [Reject all... ] [Spot-check 30]
  → Clicks "Spot-check 30" → 30 random rows surface in a modal
  → Walks them with j/k/space; reviews 4 closely; closes modal
  → Clicks "Approve all (520)"
  → Confirm dialog: "Approve 520 staged Sources under batch
                     batch-2026-09-15-reppots-source-recovery? Reasoning (optional):"
  → Mark types "Reviewed sample; spot-checked 30; all from same batch with consistent provenance."
  → Confirms → Operation runs (≤ 90s for 500, per AC 7.5)
  → Progress bar; toast on each chunked commit
  → Done → 520 Sources committed, batch ID preserved in every commit message

Mark filters by type=Evidence → 190 rows
  → Filters by surety=high → 80 rows
  → Bulk-accept (with reasoning)
  → Filters by surety=medium → 70 rows
  → Walks each (~1 min each)
  → Filters by surety=low → 40 rows
  → Bulk-reject-with-reason "low-surety AI inferences; will redo with more context"
  
After 90 minutes total: queue empty, batch closed, git history has ~50 chunked commits with batch metadata preserved.
```

**Surfaces touched:** `/review-queue` with batch filter → `BatchHeader` → `ReviewQueueList` → `BulkActionBar` → `SpotCheckModal` → `BulkConfirmDialog` → toast → dashboard "Last commit: 2 min ago".

### 9.5 Journey 2 — AI peer proposes a newspaper obituary

Claude (instructed by Mark) finds a probable Otto Reppot obituary in the *Kölnische Zeitung* of 1908-04-12. It calls MCP `create_source` + `create_evidence`, both staged.

```
While Mark is away from keyboard:
  → Claude calls create_source → S-<ULID> staged
  → Claude calls create_evidence → E-<ULID> staged, cites the new Source, surety=medium
  → No Conclusion created (AI cannot self-promote)

Mark returns. Dashboard shows "Review queue: 2 staged (1 batch, model: claude-sonnet-4-7)"
  → /review-queue
  → Opens first row (the Source proposal)
    → ProposedDiff: new Source page
    → ProvenanceBadge: agent + model + date + prompt-template-id
    → "Cited in: E-<ULID>" link (the dependent Evidence)
  → Approves with no edit
  → Opens second row (the Evidence proposal)
    → ProposedDiff: new Evidence on P-0241 (Otto Reppot)
    → Cites S-<ULID> (the just-approved Source) via EntityLink
    → Reasoning note: "Found obituary 1908-04-12, p.7, Kölnische Zeitung"
  → Mark edits the Evidence claim text:
      from: "died on or near 1908-04-10"
      to:   "died between 1908-04-08 and 1908-04-12"
    → Editor uses DateInput component with Between mode
  → Clicks "Edit then approve" → reasoning note required: "narrowed range pending search of marriage records"
  → Commit. Audit trail records both Claude's proposal and Mark's edit + reasoning.

Mark opens P-0241 (Otto Reppot) detail page
  → New Evidence row appears under "Death"
  → Mark clicks "Promote to Conclusion"
    → PromoteToConclusionDialog: reasoning note required
    → Mark fills it in → commits
  → New Conclusion appears, citing the Evidence, which cites the Source. All visible at once.
```

**Surfaces touched:** `/review-queue` → SingleStagedWriteDetail → `EditApproveDialog` (with `DateInput`) → `/people/P-0241` → `PromoteToConclusionDialog` → commit.

### 9.6 Journey Patterns

Patterns shared across the journeys above. Each is a re-usable interaction shape the UX should not vary.

| Pattern | Mechanism |
|---|---|
| **Stage → review → commit** | Every write that isn't a trivial typed-field edit goes through `<ReviewQueueRow>` → `<ApproveDialog>`/`<EditApproveDialog>` → toast → commit. |
| **Batch identity is sticky** | Filter pills in the Review Queue header carry the batch id through filter changes; the URL query string mirrors them (`/review-queue?batch=…&surety=high`). |
| **Provenance is on the row** | `<ProvenanceBadge>` is the *first* metadata chip on every staged-write row and every Evidence card. Never one click away. |
| **Reasoning is calm** | Reasoning notes are markdown editors with no spell-check warnings, no character-count, no AI-write-this button. They are the user's voice. |
| **Auto-refresh, never auto-act** | Review Queue auto-refreshes (SSE) when new staged writes arrive. The user's selection state is preserved; new rows appear above or below per `proposed_at` ordering. |
| **Spot-check before bulk** | Any bulk action ≥ 50 items offers a `SpotCheck` option (random sample of 30). The bulk-confirm dialog reminds the user of this choice. |
| **Drop-anywhere capture** | The Inbox drop zone is the *default* — the user can drop on `/inbox`, but also on any other route, and the drop is handled identically. |

### 9.7 Flow Optimization Principles

- **Keyboard is faster than mouse on the workhorses.** Inbox and Review Queue are keyboard-first; mouse is fallback.
- **Saved filters preserve recovery.** Review Queue filter state is in the URL — a refresh restores the exact list. Smart Groups, later, are saved-filter-as-folder.
- **Confirmation only when reversal is non-trivial.** Approving a staged write needs no confirmation (it's reversible via `git revert`); a bulk-reject with reason confirms once because reasoning is required; an entity merge confirms once because the reasoning is required.
- **Optimistic updates only for surety changes and approve/reject decisions** (per project-context.md). Entity creation/update never optimistic — server may stage, edit, or validate-reject.
- **Skeleton during load, never blank.** All routes show MUI Skeleton on initial mount; first paint is the skeleton, then the data.

---

## 10. Component Strategy

### 10.1 Design System Components (from MUI v9, themed via `rootlineTheme`)

These come from `@mui/material` with the Rootline theme applied. No custom version is required — the theme overrides handle visual reconciliation.

| MUI component | Usage in ancestry-manager |
|---|---|
| `Button` | All buttons. Pill shape via theme override. Sentence case via `textTransform: none`. |
| `IconButton` | Toolbar actions, table-row actions, drawer close. |
| `TextField` | All single-line + multiline inputs except markdown editors. Outlined variant default. |
| `Autocomplete` | Tag input, EntityLink autocomplete (`[[s` triggers), filter pills in Review Queue. |
| `Chip` | Tags, surety badges (wrapped), provenance badges (wrapped), filter pills. |
| `Drawer` | Right-side person detail drawer in tree canvas. |
| `Dialog` | Add Person, Approve, Edit-Approve, Promote-to-Conclusion, Bulk-Confirm, Restore-from-Backup. |
| `Menu` | Settings dropdown, row action menus. |
| `Snackbar` (+ MUI v9 `Alert`) | Toasts (success / info / warning / error). |
| `Skeleton` | Loading state on every route — never a blank page. |
| `Tabs` | Limited use. Source detail has tabs for Image / Metadata / Transcriptions. |
| `Tooltip` | Hover surfaces for provenance details, stable IDs in debug view, keyboard shortcut hints. |
| `Card` (+ `CardContent`) | The dominant unit. Wrapping `<section>` blocks across entity pages. |
| `LinearProgress` | Indeterminate progress for GEDCOM import, bulk operations. |
| `CircularProgress` | Inline progress in buttons during async actions (avoid full-page spinners). |
| `Divider` | Section separation when a full card doesn't fit. |
| `Breadcrumbs` | Top of detail pages (Home › People › Otto Reppot). |
| `Pagination` | People list, Sources list. |

### 10.2 Custom Components (project-specific compositions)

> **Component naming.** The names in this section are aspirational. Some shipped components (Stories 1.1–3.2) use names that differ slightly — e.g., `<EvidenceClaim>` ↔ this spec's `<EvidenceCard>`, `<RegionAnnotator>` ↔ this spec's `<SourceImageViewer>`. For the authoritative mapping from spec names to shipped file paths, see `docs/ui/component-naming.md`. Shipped names win; new components (Epic 4+) follow this spec's naming directly.


These are the components that compose MUI primitives + Rootline tokens + product semantics. Listed in implementation-priority order, with epic mapping.

#### Foundational primitives (Epic 2)

##### `<SuretyBadge surety="high" />`

Renders a surety level as a colored chip. Five states (negligible / low / medium / high / certain). Uses the surety palette from §7.1. Always shows the surety word (color is redundant signal). Width and height fixed for consistent row alignment.

```
Props: { surety: 'negligible'|'low'|'medium'|'high'|'certain', size?: 'sm'|'md' }
States: rest, hover (darken one step), focus (ring)
A11y: aria-label "Surety: high"
```

##### `<ProvenanceBadge by="agent" model="claude-sonnet-4-7" date="2026-04-30" />`

Renders provenance as a chip — outlined for AI, filled for human. Hover tooltip reveals full provenance string (model + version + prompt-template-id + date). Click opens the underlying git commit in a future v1.0 commit-viewer surface.

```
Props: { by: 'human'|'agent', model?: string, version?: string, promptTemplateId?: string, date?: string, requestId?: string }
States: rest, hover (tooltip), focus (ring)
A11y: aria-label "Proposed by Claude Sonnet 4.7 on 30 April 2026"
```

##### `<EntityLink id="P-01HX…" />`

Renders a stable-ID reference as a link with the entity's display name. Resolves the display name from the TanStack Query cache; falls back to ID in mono font if the entity is missing. Long-press / right-click reveals the full ID and a "copy ID" action. Disambiguates when display names collide.

```
Props: { id: BrandedId, variant?: 'inline'|'chip'|'card' }
States: rest, hover (underline), focus (ring), not-found (renders muted, italic, with warning icon)
A11y: aria-label "Otto Reppot, born 1857, died 1908"
```

##### `<ProblemDetailsDisplay error={…} />`

Renders an RFC 9457 Problem-Details error. `title` is user-facing; `detail` collapsed behind "show technical details"; `type` link surfaces only in dev mode. Includes the `request_id` for traceability.

```
Props: { error: ProblemDetails }
States: collapsed (default), expanded
A11y: role="alert" on validation errors; aria-live="polite"
```

##### `<ErrorBoundary>`

React error boundary. Catches uncaught component errors. Renders a recovery card with "Reload page" + "Copy error details for debugging" actions. Logs the error via the structured Pino logger on the server side.

#### Evidence-model components (Epic 2, used everywhere)

##### `<EvidenceCard>`

A card that renders one Conclusion + its underlying Evidence claim(s) + the cited Source(s). Collapsed shows the Conclusion line with `<SuretyBadge>` and a "view evidence" chevron. Expanded shows each Evidence claim with provenance badge, surety badge, statement-level provenance fields, reasoning note, and the cited Source via `<EntityLink>`.

```
Props: { conclusionId: ConclusionId, defaultExpanded?: boolean }
Sub-components: EvidenceRow, SourceCitation
```

##### `<ConflictPair>`

Renders two (or more) competing statements about the same fact. The preferred statement is bolder + listed first; non-preferred are listed below in equal visual weight (not dimmed). A reasoning-note editor at the bottom explains preference; editing stages a write.

```
Props: { factId, statements: Statement[], preferredId: StatementId }
States: read-only (default), editing-reasoning, saving
```

##### `<DateInput>`

Date input supporting Exact / Circa / Before / After / Between modes with surety attribution. Display normalizes:

- Exact: "15 January 1850" or "1850-01-15"
- Circa: "circa 1850"
- Before: "before 1857"
- After: "after 1850"
- Between: "between 1855 and 1860"

```
Props: { value: PreciseDate, onChange: (d: PreciseDate) => void, surety?: Surety }
States: empty, exact, circa, before, after, between
A11y: composite — each mode exposes its own input fields with proper labels
```

#### Tree + person components (Epic 2, leveraging Rootline UI Kit)

##### `<TreeCanvas>`

Adapted from `design/ui_kits/web/TreeCanvas.jsx`. Pan/zoom pedigree visualization. Renders `<PersonNode>` instances at computed coordinates from the index. The focused person has the amber halo (`--secondary-60`); the selected branch has the primary-green selection state.

##### `<PersonNode>`

Single tree node card. Adapted from Rootline UI Kit `PersonNode.jsx`. Variants: living, deceased, focused, selected, untraced (when in the tree but with no facts attached). No "matches available" badge (FR70 — no hint farming).

##### `<PersonDrawer>`

Right-side drawer that appears on tree-canvas selection. Adapted from Rootline UI Kit `PersonDrawer.jsx`. Variants:

- In-tree-canvas (overlay, 420 px)
- In-detail-page (inline, full content area)

Both surface the same content: vitals, primary facts (as `<EvidenceCard>` instances), attached sources, backlinks. The detail page is the canonical full view; the drawer is the quick view.

##### `<AddPersonDialog>`

Adapted from Rootline UI Kit `AddPersonDialog.jsx`. Relationship selector + name fields + birth/death date (with `<DateInput>`). Stages a Person creation that commits immediately (typed-user-input default per FR14 — `type: conclusion` with a stub Source if cited).

#### Source + region annotation (Epic 3)

##### `<SourceImageViewer>`

Wraps `@annotorious/react@^3.x` over the Source image. Modes: read (regions visible, no edit), annotate (rectangle/polygon drawing), measure (coordinates readout for verification). Keyboard support: Tab moves between regions, Esc exits annotate mode.

##### `<RegionList>`

List of all regions on a Source with the attached transcription / claim / note. Selectable; selecting a region highlights it in the viewer and scrolls the viewer to it.

##### `<TranscriptionEditor>`

Markdown editor for region transcriptions. Plain text by default; supports `[[type:id]]` inline citations with autocomplete via TanStack Query–backed search.

#### Artifact components (Epic 4)

##### `<CustodyChainTimeline>`

Vertical timeline rendering an Artifact's provenance chain (made-by → owned-by → inherited-by → currently-held-by). Each link shows: relationship type, Person link via `<EntityLink>`, date (or date range via `<DateInput>`), Evidence citation, attached photo. The *currently-held-by* link is visually emphasized.

##### `<AcquisitionRecordCard>`

Card for an acquisition record (when, how, from whom, backstory). Markdown backstory with inline citations.

#### Place + disambiguation (Epic 5)

##### `<PlaceNameHistory>`

Renders a Place's temporal name history. Each name entry shows date range, contemporaneous name, evidence citation. References to this place resolve to the contemporaneous name based on the event date.

##### `<PlaceHierarchy>`

Editable nested hierarchy (Cologne → Rhine Province → German Empire) with temporal validity per link.

##### `<DisambiguationList>`

Auto-generated list at `/disambiguation/:slug` of entities sharing a display name. Each row: distinguishing attributes (lifespan, birthplace, parents). Actions: "mark as explicitly different people" / "mark as candidate same person."

#### Capture + Inbox (Epic 6)

##### `<InboxDropZone>`

Full-viewport overlay on drag-enter on any route. Visual: `--primary-95` tint, dashed border, message "drop to add to inbox". Handles drop globally; consumes the drop on any route.

##### `<InboxGrid>`

Grid of Source stubs. Each card: thumbnail (image), `S-<ULID>` in mono, file size, EXIF date if present, tag chips. Selection model: click, shift-click range, cmd/ctrl-click multi, cmd-a select-all.

##### `<BulkTagDialog>`

Triggered by `t` keystroke or toolbar action. Tag autocomplete; supports multiple tags per dialog. On confirm: single git commit with batch summary.

#### Review Queue (Epic 7 — the signature surface)

##### `<ReviewQueueList>`

Virtualized list of staged writes. Each row: `<ProvenanceBadge>`, operation name (e.g., "propose source"), target entity via `<EntityLink>`, `<SuretyBadge>` (if applicable), batch chip, `proposed_at` relative time, status pill.

##### `<ReviewQueueFilters>`

Filter pills at top: batch id, surety, proposed-by (model id), entity type, status. Each pill is a `<Chip>` with delete action. URL query string mirrors filter state.

##### `<BatchHeader>`

When filtered to a single batch, a sticky header at the top of the queue shows: batch id, description, started-by, started-at, total writes, current accept/reject counts, progress bar. Has a "view batch metadata" expander.

##### `<ProposedDiff>`

Renders the proposed change as a side-by-side or unified diff: left = current entity state, right = proposed change. Markdown body diffs use a line-level diff; frontmatter diffs use a field-level diff. Cited entities resolve via `<EntityLink>`.

##### `<ApproveDialog>` / `<EditApproveDialog>` / `<RejectDialog>`

Modal dialogs for the three primary actions. Reasoning note is optional on Approve, optional on Edit-Approve (auto-filled with "edited then approved" if the user leaves it blank), required on Reject. Each commits via the same `withTransaction()` path.

##### `<BulkActionBar>`

Floating bottom bar visible when ≥ 1 row is selected. Shows count + actions: Approve all, Reject all with reason, Spot-check 30. Hidden when no rows selected.

##### `<SpotCheckModal>`

Random sample of 30 rows from current filter. Walks with j/k; user can mark each as ✓ or ✗; closes without acting in bulk (the spot-check is *informational*, the bulk action follows in the parent).

#### Dashboard (Epic 9)

##### `<TriageQueueCard>`

Dashboard card showing inbox triage queue count + link to `/inbox`.

##### `<RecentEditsCard>`

Dashboard card listing last 20 recently-modified entities (Story 2.7 minimum version; expands in Story 9.1).

##### `<TreeSnippet>`

Compact pedigree fragment centered on most-recently-edited Person. Click → `/tree` focused on that Person.

##### `<LastPushBadge>`

Footer badge "Last successful push: 4 minutes ago" with a "Push now" action.

#### Backup + audit (Epic 10)

##### `<BackupStatusPanel>`

`/backup` page panel showing last-push status, encrypted-snapshot status, restore-tested flag.

##### `<RestoreFromBackupDialog>`

Dialog for AES-256-GCM restore with passphrase input + target directory picker.

##### `<MergeEntitiesDialog>`

Audit-trail-protected merge UI. Two-entity selector, winning-ID picker, reasoning-note (required), preview of merged frontmatter + body, "merge" button. Posts a single atomic commit.

#### Search (Epic 8) + global

##### `<CommandPalette>` (`cmd-k`)

Global command palette. Categories: navigate (any entity), search (FTS5 query), actions (recent actions), settings.

##### `<GlobalSearchBar>`

Top-bar search input (also opens command palette via `cmd-k`).

##### `<SmartGroupSidebarItem>` / `<SmartGroupResultsView>` (v1.0)

Left-rail saved-search list + results view.

##### `<EmbeddedQuery>` (v1.0)

In-page embed of a Smart Group result. Markdown directive `{{smart-group: living-reppots}}` renders via this component.

#### GEDCOM (Epic 1 surfaces in v0.5 UI)

##### `<ImportWizard>`

`/import` page: file picker + progress + completion banner with link to fidelity report.

##### `<FidelityReportView>`

Renders the structured fidelity report as a readable document. Sections: summary, by-type counts, fields dropped, photos URL-only vs embedded, sources stripped, original-`@id@` cross-references.

### 10.3 Component Implementation Strategy

- **Co-locate.** Each custom component lives in `packages/web/src/<feature>/<ComponentName>/` with `<ComponentName>.tsx`, `<ComponentName>.test.tsx`, and optional `<ComponentName>.css.ts` (Emotion CSS-in-JS, MUI default).
- **Composition over prop explosions.** A `<EvidenceCard>` is *composed* of `<SuretyBadge>` + `<ProvenanceBadge>` + `<EntityLink>` + an MUI `<Card>` — not a 30-prop monolith.
- **Storybook is out of scope for MVP.** Per project-context.md, no Storybook. Component tests via Vitest + React Testing Library.
- **TanStack Query backed.** All server-data-touching components use TanStack Query hooks (`useEntity(id)`, `useStagedWrites(filter)`, `useBacklinks(id)`). Never `fetch` directly.
- **No deep import paths.** Each `packages/web/src/<feature>/` directory exports its public surface through an `index.ts`; consumers import from there.

### 10.4 Implementation Roadmap

Mapped to the epic + story sequence from `epics.md`.

| Epic | Stories | New custom components |
|---|---|---|
| 1 (v0.1) | 1.1–1.10 | None (no UI in v0.1) |
| 2 (v0.5) | 2.1–2.7 | `<SuretyBadge>`, `<ProvenanceBadge>`, `<EntityLink>`, `<ProblemDetailsDisplay>`, `<ErrorBoundary>`, `<EvidenceCard>`, `<ConflictPair>`, `<DateInput>` (partial — finalized in 5.2), basic `<TreeCanvas>`, `<PersonNode>`, `<PersonDrawer>`, `<AddPersonDialog>`, `<RecentEditsCard>` |
| 3 (v0.5) | 3.1–3.4 | `<SourceImageViewer>`, `<RegionList>`, `<TranscriptionEditor>` |
| 4 (v0.5) | 4.1–4.3 | `<CustodyChainTimeline>`, `<AcquisitionRecordCard>` |
| 5 (v0.5) | 5.1–5.3 | `<PlaceNameHistory>`, `<PlaceHierarchy>`, `<DateInput>` (final), `<DisambiguationList>` |
| 6 (v0.5) | 6.1–6.4 | `<InboxDropZone>`, `<InboxGrid>`, `<BulkTagDialog>`, `<BacklinksPanel>` (tag-match-aware) |
| 7 (v0.5) | 7.1–7.7 | `<ReviewQueueList>`, `<ReviewQueueFilters>`, `<BatchHeader>`, `<ProposedDiff>`, `<ApproveDialog>`, `<EditApproveDialog>`, `<RejectDialog>`, `<BulkActionBar>`, `<SpotCheckModal>`, `<BulkConfirmDialog>` |
| 8 (v1.0) | 8.1–8.5 | `<CommandPalette>`, `<GlobalSearchBar>`, `<SmartGroupSidebarItem>`, `<SmartGroupResultsView>`, `<EmbeddedQuery>` |
| 9 (v1.0) | 9.1–9.3 | `<TriageQueueCard>`, `<DashboardLayout>`, `<TreeSnippet>`, `<LastPushBadge>` |
| 10 (v1.0) | 10.1–10.4 | `<BackupStatusPanel>`, `<RestoreFromBackupDialog>`, `<MergeEntitiesDialog>` |
| 11 (v1.0) | 11.1–11.5 | None new — docs + Docker + license |

---

## 11. UX Consistency Patterns

### 11.1 Button Hierarchy

| Level | MUI variant | Color | Use |
|---|---|---|---|
| **Primary** | `contained` | `primary` (`--primary-40`) | The single primary action on a page or dialog (Approve, Save, Import, Push to Backup). At most one per visible surface. |
| **Secondary** | `outlined` | `primary` | Major alternates (Edit then approve, Cancel-with-changes, View report). |
| **Tertiary** | `text` | `primary` | Quiet actions (Show details, Copy ID, View commit). |
| **Destructive** | `contained` | `error` (`--error`) | Reject, Delete entity, Discard changes. Always confirmed if irreversible. |
| **Icon-only** | `IconButton` | `default` | Toolbar actions in dense surfaces. Always paired with `aria-label` and tooltip. |

**Button label rules:** sentence case ("Approve" not "APPROVE"). Verb-leading ("Push to backup" not "Backup"). No exclamation marks. No emoji.

**Pill shape.** All buttons are pill-shaped (`border-radius: 999px`) via theme override. Icon buttons remain circular.

**Loading state.** Async buttons show `<CircularProgress size={16}>` inline next to the label; the label remains so the user can read what they triggered. The button is disabled (but not hidden).

### 11.2 Feedback Patterns

| Feedback | Mechanism | Tone |
|---|---|---|
| **Success** | `<Snackbar>` bottom-left, 2 s auto-dismiss, no icon, no exclamation. Examples: "Saved", "84 sources imported", "Pushed to backup". | Calm |
| **Validation error** | `<ProblemDetailsDisplay>` inline at the field or top of the form. `title` is user-facing; `detail` collapsed. | Precise, not blaming |
| **Server error** | `<ProblemDetailsDisplay>` at top of route or in a `<Dialog>` if the action was modal. | Sober |
| **Long-running operation** | `<LinearProgress>` for batches + GEDCOM import. Inline `<CircularProgress>` for single-row operations. | Honest |
| **Saving in background** | "Saving…" pill in top-right corner during multi-step transactions. Disappears on commit. | Quiet |
| **Stale data warning** | When TanStack Query revalidates and detects upstream change, a subtle "refresh" banner appears at the top of the surface with a "Reload" button. | Non-blocking |

Forbidden: confetti, bouncing checkmarks, toast spam, modal alerts for non-blocking events.

### 11.3 Form Patterns

- **React Hook Form + Zod schemas derived from JSON Schema** via `json-schema-to-zod` (per project-context.md). Forms re-validate on the server against the same JSON Schema.
- **Field error display.** Inline below the field. Red `--error` text, error icon, `aria-describedby` linking field to message.
- **Required-field discipline.** *Only* mark fields required if they are required *at this layer*. Many entity fields are optional at the schema level — the form does not redundantly mark them required.
- **Date inputs use `<DateInput>`** with precision selector (Exact / Circa / Before / After / Between). Never a plain text date.
- **Citation autocomplete.** Any markdown editor accepts `[[type:` → autocomplete by entity display name + ID. Inserts `[[type:ID]]` on selection; supports display-alias syntax `[[type:ID|label]]`.
- **Reasoning-note fields.** Markdown editors. Plain rendering. No AI-write-this button. No spell-check distractions.
- **Save semantics.** Two modes:
  - **Explicit save** — most forms. Save button (primary). Cancel reverts. Unsaved-changes warning on navigation.
  - **Stage on type** — only for inline reasoning-note edits on `<ConflictPair>` and surety adjustments. Debounced auto-stage with "Saved" pill. Never silent on conflict.

### 11.4 Navigation Patterns

*Rewritten 2026-12-30 (Rootline 2.0, sprint-change-proposal-2026-12-30). The earlier left rail and breadcrumbs were never built; the shipped shell follows `docs/design/rootline-app/APP_SHELL.md`. Enforced digest: `docs/ui/ui-rules.md`.*

- **One header, no app-wide sidebar.** A 60 px header: logo, branch switcher, section tabs (Tree, Sources, Albums, Quality; Places returns as a tab once its overview page exists — place detail pages stay reachable through links), search (`⌘K`), review bell with count, avatar menu. A screen may have its own left column and 52 px toolbar; the app does not.
- **One menu per destination.** Every page is reachable from exactly one place: a section tab, a section's sub-navigation, a header action, or the avatar menu. The avatar menu holds what has no other home: account, data (export, storage maintenance), app (settings, users), dark mode, About. Nothing is listed twice.
- **The header never overflows.** No header item may push another off screen or overlap it. Items that don't fit collapse, in this order: tab icons, the search box (becomes an icon that opens the `⌘K` dialog), then the tabs and actions (move into the menu drawer).
- **Menu drawer below `md` (900 px).** A menu button at the left opens a drawer with the sections, each section's sub-navigation, and the header actions that no longer fit. The header keeps: menu button, logo mark, search icon, review bell, avatar.
- **Branch switcher.** The slot after the logo shows the data repo branch in use and switches branches from a small menu (local mode). Creating and resetting branches stays in Settings. In server mode it is hidden. When the branch isn't `main`, the switcher is tinted amber; the banner on content pages stays. *From Story 29.4 (ADR-P6):* the switcher chooses the branch this browser views (the `branch` URL parameter) instead of switching the checkout, and it appears in server mode too; see §11.10.
- **Back button.** Browser Back returns to the previous person, tab, view, collection or photo set, per §11.9. Scroll position is preserved where the browser does it.
- **Tabs.** Section sub-navigation and the person page tabs are links (each tab has a URL). Tabs scroll sideways when they don't fit; they never wrap or clip.
- **Drawers** are *transient*: they slide in, are dismissed, and never serve as the canonical view for a primary entity.

### 11.5 Empty States

Every empty state is a deliberate design artifact, never a default.

| Surface | Empty state |
|---|---|
| `/inbox` | Drop zone + microcopy: "Drop a folder of scans or photos to start". No CTA. |
| `/review-queue` | "No staged writes. The Review Queue is where AI peer proposals appear before they enter your archive." Calm; not a brag. |
| `/people` (no data) | "No people imported yet. Use Import to add an Ancestry GEDCOM, or create a person from the tree canvas." Two-link CTA. |
| Source with no transcription | No empty state — the Source is valid. Region-annotation hint sits below the image as a soft prompt: "Draw a region on the image to add a transcription". |
| Conflict pair with one statement | Not an empty state — single statements are the default. The "add competing statement" action is in the card's overflow menu. |
| Backlinks panel with no backlinks | "No other entries reference this one yet." No urgent tone. |

### 11.6 Loading States

- **Initial route load:** MUI `<Skeleton>` matching the eventual layout shape. Never full-page spinner.
- **In-page revalidation:** TanStack Query background revalidation; no UI; result swaps in.
- **Mutation in progress:** Inline `<CircularProgress>` on the action button. Form remains interactive only if the mutation does not lock state.
- **Long operations (GEDCOM import, bulk approve):** `<LinearProgress>` with text progress ("420 of 520 staged writes processed").

### 11.7 Additional Patterns

#### Modal vs route

- **Use a route** when the action has its own page-worth of state and complexity (person detail, source detail, fidelity report, single staged-write detail).
- **Use a dialog** when the action is brief and modal in intent (Approve, Reject, Edit-Approve, Add Person, Bulk-Confirm).
- **Use a drawer** when the action is a *peek* (person detail from tree canvas).

#### Confirmation discipline

- **Confirm** when the action requires a reasoning note (Reject, Promote to Conclusion, Merge).
- **Confirm** when the action is bulk-destructive (Bulk Reject).
- **Do not confirm** ordinary edits — git is the undo. Show a `Saved` toast instead.
- **Do not confirm** Approve — it's reversible via `git revert`.

#### URL query state

Superseded by §11.9 (2026-12-30).

#### Toast etiquette

- Bottom-left. 2 s. No icon (except for error toasts: `<Alert severity="error">`). One toast at a time — new toasts stack.
- Toast text is one sentence. Sentence case. Period optional. No exclamation.

#### Markdown rendering

- Markdown bodies use a minimal renderer that supports: headings, paragraphs, bold, italic, inline code, code blocks (mono), bulleted/numbered lists, links, blockquotes, horizontal rules, `[[type:ID]]` citations rendering as `<EntityLink>`.
- No raw HTML allowed in markdown bodies (sanitized).
- No image embeds in MVP markdown bodies (sources have their own attachment surface; embedding inline arrives post-MVP).

### 11.8 Identifiers

*Added 2026-12-30 (Rootline 2.0).* Every record has a stable ID (`P-01…`, `S-01…`, `AT-…`, staged request ids, batch ids). The owner uses IDs to point Claude at records over MCP, so they must always be at hand, but they are not names.

- **Names first.** The visible label of a record is its name or title (`display_name`). An ID is never the main text of a link, row, heading, chip, dialog title or toast.
- **Always reachable.** Wherever a record is the subject of a page, row or card, an `IdCopy` control sits next to the name: a small `tag` icon; hover/focus shows the ID in a tooltip; one click (or Enter) copies it and shows "Copied". On touch, tap copies. It is a 40 px target on phones.
- **Never alone.** If no name is known (deleted record, index not caught up), show a type label (`Unknown person`, `Unknown source`, `Unknown attachment`) plus `IdCopy`. Don't print the bare ID instead.
- **Resolve on the server where possible.** Lists and details that reference other records return their names (as todos already do with `subject_name`). The web app batches any remaining lookups (`resolve_names`) instead of one request per ID.
- **Operations in plain words.** Staged-write operations show a label from one map (`update_person_metadata` → "Change person details", `create_source` → "New source"); the technical name is available in the detail view's provenance panel.
- **Where the bare ID is fine:** inside `IdCopy`'s tooltip, the provenance panel's technical details, error details (`ProblemDetailsDisplay`), and pickers' secondary line next to a name.

### 11.9 URL state

*Added 2026-12-30 (Rootline 2.0).* The address bar is the user's memory: Back, reload, a bookmark or a link sent to Claude must bring back the same view.

- **In the URL:** the page and the record (route params); the selected item when a page has a list-and-detail layout; tabs; views; filters and sorting; paging; the tree's focus person or saved view.
- **Not in the URL:** dialogs, menus, hover and expansion state, multi-selection, unsaved form input, zoom level. Exception: a "dialog" that is really a page (staged-write detail) is a route.
- **Push or replace.**
  - **Push** (a new history entry) when the user moves to a *different thing*: another person, record, tab, view, collection, Quality view, or the tree re-centres on someone else.
  - **Replace** for *refinements of the same thing*: typing in a filter or search box, correcting an invalid page number, redirects (`/` → `/tree`), and stepping through photos in the photo viewer (Back leaves the viewer rather than walking every photo).
  - After an action that ends a page (approve/reject on a staged-write detail), navigate to the list with **push**, so Back returns to the detail.
- **One way to do it.** Components read and write URL state only through `useUrlState` (typed parameter, default, `push | replace`), never `useSearchParams` directly. Defaults are omitted from the URL so links stay short.
- **Section tabs** return to the last URL visited in that section (as today); that is a push.

---

### 11.10 Branches, snapshots and merges (ADR-P6, Epic 29)

Words: "branch", "main", "snapshot", "Merge into main", "Discard branch", "Update from main". A family branch in the tree or a share link is a "family line". An agent's branch is labelled by its principal ("Claude's branch: Smith import"). Screens are designed in their stories, mockups first.

- **Viewing a branch:** the switcher sets `branch` in the URL (omitted for main, `useUrlState`, push). Internal links keep it. Every content page shows the amber `BranchBanner` with the branch title and, on a snapshot, "Read only: snapshot of <date>". Writes on a snapshot are not offered (no dead controls).
- **Branches list** (Settings → Branches, and the switcher's "All branches"): title, kind, who opened it, ahead of main, review requested. Actions: Open, Request review, Discard branch (reasoning required).
- **Snapshots list** (`SnapshotList`): title, date, who, reasoning; Open (read only), Compare with main. Delete is owner-only and confirmed.
- **Entity diff** (`EntityDiff`, generalised from `ProposedDiff`): two columns by field (before, after), names first with `IdCopy`, body as hunks; wide content scrolls inside its frame; on phones the columns stack.
- **Review queue:** branches waiting for review appear next to proposals (`BranchReviewItem`): title, counts by type, then entities with approve or reject and conflicts inline (`MergeConflictField`: pick main, branch or edit). Same keys (j/k, a/r) and reasoning dialog. "Merge into main" applies the approved entities as one commit. *As built (29.7):* a section "Branches waiting for review" above the proposals; the item is its own route (`/review-queue/branch?name=`), records stacked with the focused one open (diff, then conflicts), edit offered for text only, `Shift+A` approves all (opens the merge dialog); see git-refs-spec §11 "As built (29.7)".

- **Hypotheses** *(as built, 29.8)*: History's panel has a *Hypotheses* group (`lightbulb` tiles; open ones, then abandoned ones in `--fg-3`) with *New hypothesis* ("What do you want to try?", "What would show it?"). The hypothesis page: the statement as the lead paragraph, *Promote into main…* (the merge dialog: "Why does it hold?", *Keep the hypothesis open* off), *Abandon hypothesis…* (reason required), *Compare a person* (a person picker opening the two-column compare, *Main* / *Hypothesis*), what it changed. An abandoned hypothesis has its own page (`?abandoned=`): why it was ruled out, when, by whom, compare a person against its last state. The banner names a branch by its title and offers *Compare with main* on record pages of every branch.
- **Workspaces** *(as built, 29.9)*: the owner turns a workspace on per editor (*Users and activity*, a *Workspace* switch with a helper line). That editor then views *Your workspace* by default (switcher: `person` icon, "where your changes go"; main "read only for you"); the banner says "Viewing your workspace. Your changes stay here until they are reviewed and merged into main.", and on main "Main is read only for you; your changes go to your workspace." with *Go to your workspace*. History lists workspaces in their own *Workspaces* group (`person` tiles, shown only when one exists); the owner merges one like any branch, its own user sees no merge.

## 12. Responsive Design & Accessibility

### 12.1 Responsive Strategy

*Rewritten 2026-12-30 (Rootline 2.0, decision D2): phones are supported for browsing **and** editing. This replaces "mobile viewing is not supported in MVP".* The app runs on the owner's Mac or home server and is opened from desktop browsers, tablets and phones on the LAN (current Safari on iOS, Chrome on Android). Email-to-inbox / iOS Shortcut capture stays as an extra path.

#### Layout posture

- **≥ 1200 px (`lg`):** full layout: header with tabs and search box, screen-level left columns, two-pane review queue.
- **900–1199 px (`md`):** tab icons hidden; search box narrows; screen left columns stay; review queue single pane with detail as its route.
- **600–899 px (`sm`):** menu drawer replaces tabs and header actions; search becomes an icon; screen left columns become sheets or stack above content.
- **360–599 px (`xs`):** as `sm`, plus tables become lists of rows, two-column cards stack, dialogs go full screen, fixed bottom bars span the width with safe-area padding.
- **Every page works from 360 px wide** with no sideways scrolling of the page itself (wide content such as the tree canvas or a diff scrolls inside its own frame).

#### Surface-specific behaviour

- **Tree (`/tree`).** The canvas stays (touch pan and pinch zoom). Below `md` the 280 px side column becomes a bottom sheet with a handle (peek / half / full); the quick view is full width. A vertical list fallback is used only if the canvas proves unusable at 360 px.
- **Review queue.** Two panes at ≥ `lg`; below that the list and `/review-queue/:id` are separate routes. The bulk action bar spans the width at the bottom; the failure drawer is full width.
- **Person page.** Single column; tabs scroll sideways; the tab bar sticks to the top of the scrolling page (offset 0, not the header height); the identity header stacks.
- **Source, artifact, place pages.** Viewer above, details below (already the case below `md`); the PDF toolbar wraps.
- **Lists (sources, artifacts, people, staged writes).** Tables at ≥ `sm`; below that each row becomes a two-line list item (name first, secondary facts second, `IdCopy` at the end).
- **Albums, collections.** The tree of albums/collections becomes a sheet or a select above the grid below `md`.
- **Photo viewer.** Height `100dvh` minus the header; info panel below the image under `lg`.
- **Inbox.** Card grid columns step down to one.
- **Touch.** Every interactive target is at least 40 × 40 px below `md`; hover-only affordances (tooltips, hover menus) always have a tap or focus equivalent.

### 12.2 Breakpoint Strategy

MUI's default theme breakpoints, unchanged:

| Token | Width | Use |
|---|---|---|
| `xs` | 0+ | Phones. Lists instead of tables, full-screen dialogs. |
| `sm` | 600+ | Large phones / small tablets. Menu drawer still in use. |
| `md` | 900+ | Tablets landscape, small laptops. Tabs back in the header; screen left columns inline. |
| `lg` | 1200+ | Laptops. Full layout; two-pane review queue. |
| `xl` | 1536+ | Desktops. More columns in grids only. |

Use `theme.breakpoints` (in `sx` objects or `useMediaQuery(theme.breakpoints.down('md'))`); plain CSS files use the same pixel values (`599.98px`, `899.98px`, `1199.98px`). No other breakpoints.

### 12.3 Accessibility Strategy

**MVP gate: do not preclude, do not block.** WCAG AA conformance is not an MVP gate (per PRD: single-user, the user is the developer). However, the architecture must support post-MVP share-link recipients with a range of needs. The following are *enforced now*:

#### Hard rules (enforced in MVP)

- **Semantic HTML.** `<button>` not `<div onclick>`. `<nav>` for navigation. `<main>` for content. Headings in document order (`<h1>` per page, `<h2>` per section).
- **Visible focus states.** `--ring` token wraps any focused interactive element. Never `outline: none` without replacement.
- **Keyboard navigability is required on Inbox and Review Queue.** Tab + j/k/a/r/space/cmd-k flow works without a mouse. Other surfaces are best-effort keyboard-navigable.
- **No mouse-only interactions.** Tree canvas pan/zoom has keyboard equivalents (arrow keys to pan, +/− to zoom, Enter to focus).
- **Color is never the sole signal.** Surety has label text; provenance shows model id; error states have icons; status changes have text + visual change.
- **Sufficient contrast.** Verified ratios: `--fg-1` on `--bg` ≥ 7:1; `--fg-1` on `--surface` ≥ 7:1; `--fg-2` on `--surface` ≥ 4.5:1.
- **ARIA on custom widgets.** SuretyBadge, ProvenanceBadge, EntityLink, and all dialogs use proper `aria-label` / `aria-describedby` / `aria-live` annotations. MUI primitives already carry baseline ARIA.

#### Soft rules (encouraged, not enforced)

- **Screen-reader user flows are tested by the developer manually before any post-MVP share-link rollout** — not a v1.0 gate.
- **Alt text on user-attached scans.** A field exists; the user can fill it in. Empty alt is acceptable in MVP since scans are typically pictures of text the user is annotating, not standalone informative images.
- **Reduced-motion support.** Honor `prefers-reduced-motion`. Disable nontrivial animations (drawer slides, list-row dimming on dismiss) for users with the preference set. This is cheap and respectful.
- **Dark mode** (light-mode default, `.dark` class on `<html>` for dark per Rootline). User toggle in settings.

#### Explicitly out of MVP

- **WCAG AA / AAA formal conformance audit.** Not a v1.0 gate.
- **Screen-reader specific UI variants.**
- **High-contrast theme** beyond Rootline's standard tokens.
- **Internationalization / RTL layouts.** English only in MVP.

### 12.4 Testing Strategy

- **Unit + component tests** via Vitest + React Testing Library (per project-context.md). Accessibility-friendly tests via Testing Library's `getByRole`/`getByLabelText` queries — this enforces semantic HTML by construction.
- **Manual keyboard walkthrough** on Inbox and Review Queue before each milestone (v0.5 and v1.0). Documented in `docs/operating/keyboard-walkthrough-checklist.md`.
- **Cross-browser sanity** on latest stable Chrome, Firefox, Safari before v0.5 and v1.0 release.
- **No automated a11y audit gate** in MVP (no CI per project-context.md). Add `axe-core` checks when CI lands post-MVP.
- **Viewport checks (Rootline 2.0, D4).** Playwright opens every route at 390, 768 and 1280 px against a scratch data repo with invented names, in CI: the page never scrolls sideways (`scrollWidth ≤ innerWidth`), every menu destination is reachable (drawer below `md`), and Back returns to the previous state after a tab change, a tree move and a collection change.
- **Phone walkthrough** on a real phone over the LAN before each release.

### 12.5 Implementation Guidelines

- **`packages/web/src/theme/`** — single source of truth: `rootlineTheme.ts` + a thin `index.css` that imports Rootline's `colors_and_type.css`.
- **`packages/web/src/components/`** — primitive custom components shared across features.
- **`packages/web/src/features/<feature>/`** — feature-scoped components, hooks, types, and tests, organized per project-context.md.
- **No global mega-store.** One Zustand store per cross-cutting client concern: `useReviewQueueFilterStore`, `useInboxSelectionStore`, `useThemeStore`, `useUnsavedChangesStore`.
- **Page shells** use the shipped shell (`shell/RootlineShell.tsx`: header, optional sub-navigation, screen). There is no app-wide left rail (see §11.4).
- **Material Symbols Rounded** loaded once in `index.html`. Icon names are referenced as text content of `<span class="material-symbols-rounded">`; no component wrapper required (MUI doesn't ship with these — use the CDN font directly per Rootline).
- **Fonts** loaded once in `index.html` per Rootline's CDN link. No FOUT mitigation needed in MVP (localhost-only).

---

## 13. Open Questions & Future Considerations

These are explicitly *not decided* by this UX spec and should be revisited at the noted points:

1. **Tree canvas at large pedigrees.** The Rootline UI Kit's `TreeCanvas.jsx` is a reference, not a known-scalable solution. At 5,000-entity corpus, the canvas may need virtualization or progressive disclosure. Revisit during Epic 2 implementation; if it fails performance targets (NFR2 person-page-open ≤ 200 ms p95), descope tree-canvas to list-fallback as the primary `/tree` view and treat the canvas as a "focus mode" surface.
2. **Markdown editor choice.** This spec does not pin a markdown editor library. Candidates: ProseMirror (rich), TipTap (ProseMirror+React), Lexical (Meta's; React-friendly), or a minimal textarea + preview. Choose during Epic 2 by evaluating: inline citation autocomplete fit, bundle size, Vitest testability, accessibility. Default fallback: textarea + preview.
3. **Diff renderer choice.** `<ProposedDiff>` needs a diff component. Candidates: `diff` (algorithm) + custom renderer; `react-diff-viewer-continued`. Decide during Epic 7.
4. **EXIF parser.** Story 6.2 defers the parser choice. Candidates: `exifr`, `exif-js`. Decide during Epic 6.
5. **Tree canvas pan/zoom library.** Candidates: `react-zoom-pan-pinch`, custom SVG, `react-flow` (overpowered). Decide during Epic 2.
6. **Notification surface for SSE events.** Beyond Review Queue auto-refresh, do we surface "AI peer is currently working" globally? MVP: no global indicator beyond the queue count badge climbing. Revisit if user feedback wants ambient awareness.
7. **Dark mode polish.** Rootline ships dark tokens; MUI dark theme variant. Validate the full surface in dark mode before v1.0; currently treated as light-mode-primary.
8. **Share-link UX (post-MVP year 1).** The visibility classification is in the data model; the *UI for managing* visibility and the share-link recipient experience are out of scope here. To be designed when share-links are scoped.
9. **Multi-user editing UX (post-MVP year 1–2).** Talk pages, watchlists, presence indicators — all post-MVP. The data model supports them but the UX is undesigned.
10. **Plugin / extension UX (post-MVP year 2–3).** Out of scope for this spec.

---

## 14. Summary

The ancestry-manager UX is built on:

- **Rootline as the brand and visual foundation** — locked, not re-derived. Light mode default, warm archival palette, Instrument Serif + DM Sans + JetBrains Mono, Material Symbols Rounded, sentence case, no emoji, no exclamation marks.
- **MUI v9 as the component primitive layer**, themed via `rootlineTheme` to honor Rootline tokens and shape (pill buttons, hairline cards, sentence-case labels).
- **A hybrid information architecture** — dashboard home, tree as a featured route, Inbox + Review Queue as primary workhorses. Routes per Story 2.1 plus `/tree`, `/import`, `/backup`, `/disambiguation/:slug`.
- **Three signature custom components**: `<EvidenceCard>` (three-layer evidence display), `<ConflictPair>` (multi-statement preservation), and the Review Queue suite (`<ReviewQueueList>`, `<ProposedDiff>`, `<ApproveDialog>`, `<BulkActionBar>`).
- **Five experience principles**: surface uncertainty, attribute AI peers visibly, capture before classify, treat the archive as a working document, one canonical action across surfaces.
- **A keyboard-first posture on the workhorses** (Inbox, Review Queue) plus a `cmd-k` command palette globally. Accessibility-not-precluded for post-MVP share-link recipients.
- **Responsive from 360 px** (Rootline 2.0): phones and tablets are supported for browsing and editing (§12.1); iOS Shortcut / email-to-inbox capture stays as an extra path.

This spec, with `prd.md` and `architecture.md`, is sufficient to implement Epics 2–11. Epic 1 has no UI by mandate.

---

*End of UX Design Specification — ancestry-manager.*


