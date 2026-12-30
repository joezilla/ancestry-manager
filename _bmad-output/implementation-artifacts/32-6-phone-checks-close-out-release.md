# Story 32.6: Phone checks, close-out, release 2.0.0

Status: done

<!-- Rootline 2.0, Epic 32. Released 2026-12-30: PR #3 merged into dev (3e7ef74), main fast-forwarded, tag v2.0.0. -->

## Story

As the owner,
I want the UI rules checked automatically from now on and Rootline 2.0 released,
so that phones and the rules stay working without anyone remembering to check.

## Acceptance Criteria

1. **Playwright** (`@playwright/test`, a dev dependency of the web package; approved D4) in `packages/web/e2e/`:
   - it runs against the real app on a scratch archive with invented records (`serve.mjs`, `global-setup.ts`), never the owner's data;
   - widths: 390, 640, 768 and 1280px.
2. **Checks:**
   - every listed route has no sideways scroll;
   - every section and sub-page can be reached (drawer below `md`, tabs above);
   - Back returns to the previous person tab;
   - a record's ID is behind the copy control, not printed;
   - the person header's name and buttons never overlap and stay on screen.
3. **CI:** the test job installs Chromium and runs the checks after vitest.
4. **Lint errors:** the three UI rules are errors. The 35 `@mui/icons-material` imports are replaced by `<Icon>` and the package is removed.
5. **Guidelines:** the `web-design-guidelines` review of the new UI pieces; real findings fixed.
6. **Version 2.0.0:** all `package.json` files, `CORE_VERSION`, `SERVER_VERSION`, the MCP server version and the GEDCOM `VERS`; `CHANGELOG.md`. The app shows the version from `git describe`, so the `v2.0.0` tag names it.
7. **After the owner's test:** commit, merge into `dev` then `main`, tag `v2.0.0`, push, and watch CI and the image.

## Tasks / Subtasks

- [x] T1. Icons: 21 files → `<Icon>`; `@mui/icons-material` removed from the web package.
- [x] T2. Lint rules → errors; `ui-rules.md`, `CLAUDE.md` and `voice-and-iconography.md` updated; the rules test expects severity 2.
- [x] T3. Playwright config, server, seed, checks; CI steps; gitignore; tsconfig.
- [x] T4. Guidelines review and fixes.
- [x] T5. Version 2.0.0 and `CHANGELOG.md`.
- [x] T6. Owner test-round fixes (2026-12-30): the person header at 600–1199px, the document transcription on the source page, the age font, tag matches removed (owner decision), collections column and heading styled like albums, Sources sub-navigation order Collections · Sources · Artifacts, collection filters wrapping.
- [x] T7. Owner tested; PR #3 (CI green) merged into dev; main fast-forwarded; tagged v2.0.0.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- **Playwright:** 28 checks × 4 widths = 112, all passing locally (about 2 minutes).
  - The first run caught a real fault my manual sweep missed: a single album's buttons ran off the screen at 390px. They now wrap.
  - The menu check covers every sub-page in the drawer.
  - The 640px width and the header overlap check were added after the owner's screenshot. With the old header layout the check fails at 640px; with the fix it passes.
- **Guidelines review** (Vercel Web Interface Guidelines):
  - `IdCopy` lacked a visible keyboard focus and an announcement of the result; it now has a `:focus-visible` ring, a hover state and a polite live region ("Copied").
  - IDs in its tooltip are `translate="no"`.
  - The drawer and the tree's bottom sheets use `overscroll-behavior: contain`.
  - Not adopted: the guidelines' Title Case rule, because the project's voice rules require sentence case.
- **Test round:**
  - **Person header** (owner's screenshot, 600–899px): the actions block didn't shrink, so it squeezed and overlapped the name. Now the actions take their own line below `lg`, the name column keeps 260px, and the large name and portrait start at `md`.
  - **Source page transcription:** a document's transcription (the attachment's body, e.g. the German text of a letter) was never shown on the source page; only the photo viewer dialog had `TranscriptionPane`. The page now shows it under the main document, with its translations; people who can edit see it empty, to add one. Checked on the owner's source read-only: the section appears.
  - **Age:** "age N" (living) and "· age N" (after death) now use the dates' type (monospaced, small) instead of the larger body text.
- **Tag matches removed** (owner, 2026-12-30). On one person the answer had 4 direct links and 2,197 tag matches.
  - `getBacklinks` and `getBacklinksWithDisplayNames` return direct links only; the response shape is unchanged (`link_kind` always 'explicit', tag arrays empty).
  - The web drops the "Shares the tag" group and the Evidence tab's tag-match list and "not wired" callout.
  - `PromoteToEvidenceDialog`, which only served tag matches, was deleted.
  - The disabled "delete arrives in a future story" buttons were removed, and a bare person ID in an Evidence caption fixed.
  - Tests that pinned tag matching now confirm a shared tag links nothing.
- **Collections:** the left column and the collection heading now use the album layout and styling. Collection filters wrap; at 618px the page was 709px wide.
- **Second check width:** 600px (the narrowest sm width) instead of 640px.
- **Checks:** typecheck 0; lint 0 errors; full suite passed (3,744 tests); Playwright 112 passed.
- **Flaky test:** `core/src/staging/concurrency.test.ts` "busy error part-way through a bulk approval" failed once under full-suite load and passed on 3 separate runs. It's timing-sensitive and unrelated to this change.

### File List

- **New:**
  - `packages/web/playwright.config.ts`
  - `packages/web/e2e/serve.mjs`
  - `packages/web/e2e/global-setup.ts`
  - `packages/web/e2e/screens.spec.ts`
  - `packages/web/src/ui/id-copy.css`
  - `CHANGELOG.md`
- **Build and config:**
  - `packages/web/package.json` (e2e script, `@playwright/test`, `@mui/icons-material` removed)
  - `pnpm-lock.yaml`
  - `packages/web/tsconfig.node.json`
  - `.gitignore`
  - `.github/workflows/ci.yml`
  - `eslint.config.js`
- **Docs:** `docs/ui/ui-rules.md`, `docs/ui/voice-and-iconography.md`, `CLAUDE.md`
- **Tests:** `scripts/repo/ui-rules.test.ts`
- **Version 2.0.0:**
  - all `package.json` files
  - `packages/core/src/index.ts`
  - `packages/core/src/gedcom/emitter-7.ts`
  - `packages/server/src/mcp.ts`
  - `packages/server/src/index.ts`
- **Icons:** 21 files under `packages/web/src`, among them `ui/ProvenanceBadge.tsx`, `ui/ProblemDetailsDisplay.tsx`, and files in `features/artifact`, `attachments`, `inbox`, `smart-groups`, `categories`, `person`, `search`, `server` and `backlinks`.
- **Other UI changes:**
  - `packages/web/src/ui/IdCopy.tsx`
  - `packages/web/src/shell/shell-app.css`
  - `packages/web/src/features/tree/tree-phone.css`
  - `packages/web/src/features/albums/AlbumsPage.tsx`
  - `packages/web/src/features/person/EnrichedIdentityHeader.tsx`
  - `packages/web/src/features/source/SourceView.tsx`

## Change Log

- 2026-12-30: Released as 2.0.0 (PR #3, tag v2.0.0); status done.
- 2026-12-30: Story created and implemented; owner test-round fixes added; status review (release steps wait for the owner's test).
