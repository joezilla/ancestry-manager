---
title: Sprint Change Proposal: Rootline 2.0 opens with Epic 32 "UI consistency" (navigation, deep links, IDs, phones)
date: 2026-12-30
author: Mreppot (owner), drafted with the Developer agent (bmad-correct-course)
supersedes: PRD "Browser Matrix" (mobile not targeted) and UX spec §12.1 "Mobile viewing is not supported"; UX spec §11.4 left rail / breadcrumbs (already superseded in practice by docs/design/rootline-app/APP_SHELL.md)
status: approved (owner, 2026-12-30)
scope: moderate (a new release line and epic; UX spec rewritten in places; no architecture change)
mode: batch (the owner approved the plan and every recommended decision in chat on 2026-12-30)
---

# Sprint Change Proposal: Rootline 2.0, UI consistency

## 1. Issue summary

**Trigger.** The owner tested the v1.5 builds (Story 31.1 collections and Story 31.2 working branch) on desktop and on a phone. They found UI problems that keep coming back:

> "I want to make a number of UI cleanups and increase UI consistency and refinement … ensure that future development adheres to these rules."

Each problem comes from a **missing shared rule**, not from a single bug. A code audit on 2026-12-30 found the following.

| Area | What the owner saw | What the code does |
|---|---|---|
| Navigation | A "Family research" dropdown "that does nothing"; the avatar ("me") menu and the nav overlap | The `.sh-tree` button in `shell/RootlineShell.tsx:165-170` has no handler. It was planned as a tree switcher, and the planning docs called it "display-only". The header can't shrink: the brand, a search box with `min-width: 200px` and 4–5 fixed 40px actions are all fixed. Only two breakpoints exist (1180px and 860px), and nothing happens below that. People, Sources, Inbox and Review can each be reached from two menus. |
| Deep links and Back | Back behaves strangely; the new Sources sub-pages lack deep links | React Router 7, with no shared URL-state helper. The tree replaces its URL on every move (`TreeExplorer.tsx` `syncUrl`), so Back leaves the tree. Person tabs replace their entry; Quality pushes a new one. Review dialogs replace the detail entry. Photo prev/next pushes one entry per photo. Collection dialogs, Documents-tab filters, to-do filters and the tree's selected person live only in component state. |
| IDs | IDs are used inconsistently; the review queue shows only IDs | `EntityLink` shows `displayName \|\| id`. `list_staged_writes` and `get_staged_write` return IDs only, so the whole review queue shows bare `P-01…`/`S-01…`. About 23 components show an ID alone or as the main text, and about 11 more fall back to one. Copying an ID, which the owner needs to talk to Claude over MCP, exists only in the batch header. |
| Phones | "Overlaps, unreachable menu items" | There is no `useMediaQuery` and no drawer. The tree has a fixed 280px column, and the review queue a fixed 360px drawer and fixed bulk bar. `TabBarV2` sticks at `top: 64` inside a scrolling page. The UX spec (§12.1) and the PRD browser matrix say phones are unsupported. |

**Owner decisions (2026-12-30), all as recommended:**

| # | Decision |
|---|---|
| D1 | This work is **Rootline 2.0**. Version 2.0.0, tag `v2.0.0`, image `:2.0.0`. Epic 32 is the first 2.0 epic. |
| D2 | **Phones fully supported:** every page and menu item works on a phone, for browsing and editing. The tree gets a phone layout. |
| D3 | **Mockups first.** Private Claude design artifacts for the header and drawer, the ID control, the review queue with names, and the tree at phone width. The owner approves them before Stories 32.2–32.5 start. |
| D4 | **Playwright** is added as a dev dependency for real-browser checks at 390px, 768px and 1280px, run in CI. |
| D5 | **The "Family research" button becomes a branch switcher.** It depends on Story 31.2. The separate branch badge goes away. |
| D7 | **Places leaves the menus** until its overview page is built (owner, after approving the mockups). Place detail pages stay reachable through links. |
| D6 | **The rules live in one file**, `docs/ui/ui-rules.md`. They are loaded into BMAD runs through `_bmad/custom` persistent facts and `project-context.md`, linked from `CLAUDE.md`, and enforced by lint and tests. |

## 2. Change analysis checklist

| Item | Status | Note |
|---|---|---|
| 1.1 Triggering story identified | [x] | Owner testing after 31.1 and 31.2; no single story is at fault |
| 1.2 Core problem defined | [x] | No shared rules for navigation, URL state, identifiers or phone layout |
| 1.3 Evidence gathered | [x] | Code audit, table in §1 |
| 2.1 Current epic can absorb it? | [x] No | Epic 31 is about data features. This is cross-cutting UI work, so it gets a new epic. |
| 2.2 Epic-level changes | [x] | New Epic 32 under a new "Rootline 2.0" section |
| 2.3 Future epics affected | [x] | Epic 29 (merge back), Epic 30 (cloud) and later UI stories must follow `ui-rules.md` |
| 2.4 Epics invalidated | [N/A] | None |
| 2.5 Order / priority | [x] | Lands after Story 31.2 (D5 needs its branch API). Before Epic 29. |
| 3.1 PRD conflict | [!] | "Browser Matrix" rules out mobile browsers. Amended (§4.2). |
| 3.2 Architecture conflict | [N/A] | No architecture change. One read route (`resolve_names`) and extra fields on two staged-write responses, both additive. |
| 3.3 UX spec conflict | [!] | §11.4 (left rail, breadcrumbs) and §12 (phones unsupported) are out of date. New §11.8 (identifiers) and §11.9 (URL state). Sally rewrites them (§4.3). |
| 3.4 Other artifacts | [!] | `docs/ui/component-naming.md` (AppShell is gone), `project-context.md`, `CLAUDE.md`, ESLint config, CI workflow, `package.json` versions, new `CHANGELOG.md` |
| 4.1 Direct adjustment viable | [x] | Yes, a new epic. Nothing is rolled back. |
| 4.2 Rollback | [N/A] | |
| 4.3 MVP review | [N/A] | The MVP is long shipped. This starts a release line. |
| 5 Proposal components | [x] | §§3–5 |

## 3. Recommended approach

**Direct adjustment: a new release line "Rootline 2.0" with Epic 32.** Work happens on a `v2` branch cut from `dev` once Story 31.2 is committed. It merges into `dev`, then `main`, and is tagged `v2.0.0`.

**How the tools are used:**
1. **This proposal** records the scope change.
2. **Sally** (`bmad-agent-ux-designer`, using the "create UX design" capability in edit mode) rewrites UX spec §11.4 and §12 and adds §11.8 and §11.9. She then turns those sections into the short rule file `docs/ui/ui-rules.md`.
3. **Claude design artifacts** (private) give the owner something visual to approve before any layout code (D3). Approved by the owner on 2026-12-30: https://claude.ai/artifact/DsbTi4srUoXzCEg7xgxrbZ
4. **`bmad-create-story`** writes stories 32.1–32.6.
5. **`bmad-dev-story`** builds them, and **`bmad-code-review`** reviews them, plus the `web-design-guidelines` skill on UI stories.

**Effort.** About six stories, similar to Epic 31. The largest are 32.4 (IDs, about 34 components) and 32.5 (phones, page by page).

**Risk.**
- **Main risk: the phone tree layout.** The canvas needs touch pan and zoom and a bottom sheet. The mockup in D3 reduces the risk.
- **Lint-rule churn.** Rules start as warnings and become errors in 32.6.
- **CI time.** Playwright adds about 1–2 minutes.

## 4. Detailed change proposals

### 4.1 Epics (`epics.md`). Applied 2026-12-30 on branch `v2`, after Story 31.2 was committed.

Add after Epic 31:

```
## Rootline 2.0

## Epic 32: UI consistency: navigation, deep links, IDs, phones (owner request 2026-12-30)

Rules: docs/ui/ui-rules.md. Proposal: sprint-change-proposal-2026-12-30.md. Mockups approved before 32.2–32.5.

### Story 32.1: UI rules and guard rails
ui-rules.md; BMAD persistent_facts overrides (ux-designer, create-story, dev-story, code-review)
plus a code-review checklist line; project-context.md UI section; CLAUDE.md link; ESLint rules
(EntityLink needs displayName; URL state only through useUrlState; no @mui/icons-material).
They start as warnings.

### Story 32.2: Shell and navigation
"Family research" becomes BranchSwitcher (local mode; hidden or read-only `main` in server mode);
BranchBadge removed. One menu per destination: avatar menu = account, data, app, dark mode,
About. Below md: menu drawer with sections, sub-nav and actions; search becomes an icon that
opens ⌘K. The header never overflows. Dead Share button removed. Places tab removed
until its overview page exists (D7); /places/:id detail pages stay.

### Story 32.3: Deep links and Back
ui/useUrlState (typed param, default, push|replace). Push when moving to a different thing
(tree focus, person tab, Quality view, collection); replace for refinements (filters as you
type, page fix-up, zoom). Documents-tab and to-do filters in the URL. Photo prev/next replaces.
Review dialogs keep the detail entry. Back tests for each case.

### Story 32.4: IDs behind a copy control, names first
Server: target_name on list/get_staged_write, a names map for IDs inside the payload,
POST /api/resolve_names (at most 200 IDs, read permission). Web: IdCopy (tag icon, tooltip, copies with
copyText); EntityLink shows a type label instead of a bare ID; useEntityNames batches lookups;
the ~34 components found by the audit fixed; plain labels for operation names.

### Story 32.5: Phones, page by page
Tree (side column becomes a bottom sheet; touch pan/zoom; quick view full width), review queue
(single pane below lg; bulk bar full width with safe area), person page (TabBarV2 sticky fix;
tabs scroll), source/artifact/place, list tables become row lists below sm, albums,
collections, photo viewer (100dvh), settings, inbox, search, Quality.

### Story 32.6: Phone checks, close-out, release 2.0.0
Playwright in packages/web/e2e against a scratch data repo (invented names) at 390/768/1280:
no sideways overflow, every menu destination reachable, Back cases. CI job. Lint warnings become
errors. web-design-guidelines audit. component-naming.md updated. Version 2.0.0,
CHANGELOG, merge, tag v2.0.0 after the owner has tested.
```

`sprint-status.yaml` (local, gitignored) gets `epic-32: backlog` and `32-1` … `32-6: backlog`.

### 4.2 PRD (`prd.md`, Browser Matrix, line ~476). Applied 2026-12-30.

OLD:
```
- **Not targeted:** Internet Explorer (any version), pre-Chromium Edge, Safari < 16, mobile browsers as a primary surface (mobile capture is email-to-inbox / iOS Shortcut, not the web UI).
```
NEW:
```
- **Not targeted:** Internet Explorer (any version), pre-Chromium Edge, Safari < 16.
- **Phones (Rootline 2.0, 2026-12-30):** current Safari on iOS and Chrome on Android are supported for browsing and editing from 360px wide (docs/ui/ui-rules.md §Phones). Email-to-inbox / iOS Shortcut capture stays as an extra path.
```
Rationale: decision D2.

### 4.3 UX design specification (Sally)

- **§11.4 Navigation patterns.** Replace the "persistent left rail" and breadcrumbs with the shipped shell (one 60px header, no app-wide sidebar, `APP_SHELL.md`). Add:
  - one menu per destination;
  - the drawer below `md`;
  - the branch switcher;
  - Back behaviour as defined in §11.9.
- **§11.8 Identifiers (new).**
  - IDs are always reachable through `IdCopy` (a tag icon with a tooltip, copied in one click).
  - They are never shown alone or as the main text.
  - Fallback when no name is known: a type label ("Unknown person") plus `IdCopy`.
  - The operation labels map.
- **§11.9 URL state (new).**
  - What goes in the URL.
  - Push vs replace rules.
  - Dialogs stay out of the URL unless they are pages.
  - `useUrlState` is the only way to change it.
- **§12.1–12.2 Responsive.** Replace "Mobile viewing is not supported in MVP" with phone support from 360px. Per-surface behaviour:
  - Tree: bottom sheet, touch pan/zoom, list fallback only if the canvas is unusable.
  - Review queue: single pane below `lg`.
  - Tables: become row lists below `sm`.
  - Fixed bars: use safe-area padding.
  - Touch targets: at least 40px.

  MUI default breakpoints stay.
- **§12.4 Testing.** Playwright viewport checks (D4).

### 4.4 Other artifacts

- **`docs/ui/ui-rules.md` (new):** the short, enforceable version of §11.4, §11.8, §11.9 and §12, plus links to `voice-and-iconography.md` and the tokens-only rule.
- **`docs/ui/component-naming.md`:** remove the stale `<AppShell>` reference; add `IdCopy`, `BranchSwitcher` and `useUrlState`.
- **`_bmad-output/project-context.md`:** a UI rules section that points to `ui-rules.md`.
- **`_bmad/custom/bmad-agent-ux-designer.toml`, `bmad-create-story.toml`, `bmad-dev-story.toml`, `bmad-code-review.toml`:** `persistent_facts += ["file:{project-root}/docs/ui/ui-rules.md"]`.
- **`CLAUDE.md`:** a "UI rules" bullet under "How changes are made".
- **`eslint.config.js`:** the three rules from 32.1.
- **`.github/workflows/ci.yml`:** a Playwright job (32.6).
- **`package.json` (root and packages) and `CHANGELOG.md`:** version 2.0.0 (32.6).

## 5. Implementation handoff

**Scope: moderate.** A new release line and epic, with UX spec sections rewritten. No PM or architect replan is needed.

| Who | Does |
|---|---|
| Developer agent | Applies the §4.1 epics edit once 31.2 is committed; cuts `v2` from `dev`; runs the stories |
| Sally (UX designer agent) | §4.3 spec edits and `ui-rules.md` (step 2) |
| Claude design artifacts | Mockups for D3; the owner approves them |
| Owner | Approves the mockups; tests each story locally before anything is committed; tests on a phone over the LAN |

**Success criteria:**
- At 390px wide, every route has no sideways overflow and every menu destination is reachable (Playwright, in CI).
- Back returns to the previous person, tab, view or collection.
- No raw ID appears as the main text anywhere: lint enforces it on `EntityLink`, and the review queue shows names.
- Every ID can be copied in one click.
- BMAD story, dev and review runs load `ui-rules.md`.
- 2.0.0 is tagged and the image is published.

**Order of work:**
1. Story 31.2 lands (owner test, then commit).
2. Apply the `epics.md` edit and cut `v2`.
3. Sally edits the spec and writes `ui-rules.md`.
4. The owner approves the mockups.
5. Build 32.1, then 32.2, then 32.3 and 32.4 (independent), then 32.5, then 32.6 with the release.
