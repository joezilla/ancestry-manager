# Story 3.5.1: Wire Rootline Tokens, Fonts, and Material Symbols Into SPA Bootstrap

Status: done

## Story

**As** the developer-user,
**I want** `design/colors_and_type.css`, the Rootline-mandated Google Fonts, and Material Symbols Rounded loaded once at SPA boot,
**So that** every subsequent component renders against Rootline tokens rather than MUI defaults.

## Acceptance Criteria

**AC1 — Rootline CSS is imported globally.** `packages/web/src/main.tsx` imports `design/colors_and_type.css` exactly once, before any component imports run. The import path resolves via a Vite alias (`@rootline/css`) configured in `packages/web/vite.config.ts` — single source of truth, no copy of the CSS file under `packages/web`.

**AC2 — The Rootline custom properties are available globally.** After the SPA boots, `getComputedStyle(document.documentElement).getPropertyValue('--primary-40')` returns `#1f6b4a` (or the verbatim value declared in `design/colors_and_type.css`). Verified by a smoke test in `main.tsx`'s sibling test file (e.g., `packages/web/src/theme/rootline-tokens.test.ts`).

**AC3 — Google Fonts CDN tags are present in `index.html`.** `packages/web/index.html` has a single `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=DM+Sans:opsz,wght@9..40,300..700&family=JetBrains+Mono:wght@400;500&display=swap" />` tag, matching the Rootline import in `design/colors_and_type.css` exactly. Preconnect tags to `fonts.googleapis.com` and `fonts.gstatic.com` are added per Web Vitals best practice.

**AC4 — Material Symbols Rounded CDN tag is present in `index.html`.** A second `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,300..700,0..1,-25..200" />` tag is added per `design/SKILL.md` quick-start.

**AC5 — `<body>` renders the Rootline base styles.** Opening the SPA in a browser shows: DM Sans body text (NOT system default), warm-cream `--neutral-96` background (not MUI default), text color `--fg-1`. A Vitest DOM test asserts `document.body` has `fontFamily` resolving to DM Sans and `background-color` resolving to the value declared at `--neutral-96`.

**AC6 — At least one Material Symbols icon renders.** Update `AppShell.tsx`'s drawer toggle (currently a Lucide icon or MUI icon) to a `<span class="material-symbols-rounded">menu</span>`. Smoke test confirms the icon appears in the DOM.

**AC7 — No regression in existing tests.** `pnpm -r test` passes. No existing snapshot test relies on MUI default neutrals as a stable visual baseline.

**AC8 — All work is documented.** A one-paragraph entry is added to the Dev Agent Record's Completion Notes confirming the file paths touched and the verification commands run.

## Tasks/Subtasks

- [ ] **Task 1 — Configure the Vite alias for Rootline CSS** (AC1)
  - [ ] Add to `packages/web/vite.config.ts`:
    ```ts
    resolve: { alias: { '@rootline/css': path.resolve(__dirname, '../../design/colors_and_type.css') } }
    ```
  - [ ] Verify Vite dev server resolves it (run `pnpm --filter @ancestry-manager/web dev` and confirm no 404 on the CSS import).

- [ ] **Task 2 — Import the CSS in `main.tsx`** (AC1, AC2)
  - [ ] Add `import '@rootline/css';` at the top of `packages/web/src/main.tsx`, before any other CSS or component imports.
  - [ ] Add a smoke test at `packages/web/src/theme/rootline-tokens.test.ts` (NEW directory) verifying that `getComputedStyle(document.documentElement).getPropertyValue('--primary-40')` is non-empty when the SPA root is mounted in jsdom.

- [ ] **Task 3 — Add font + symbol CDN tags to `index.html`** (AC3, AC4)
  - [ ] Add the three `<link>` tags (Google Fonts CSS, Material Symbols CSS) plus preconnects to `<head>`.
  - [ ] Keep the existing `<title>` and viewport tags untouched.

- [ ] **Task 4 — Apply Rootline base styles to `<body>`** (AC5)
  - [ ] The Rootline `colors_and_type.css` already styles `html, body` — verify they cascade in the browser. If a MUI baseline (`CssBaseline`) is overriding, either remove `CssBaseline` or scope it to not reset `body { background, color, font-family }`.
  - [ ] Co-located test: `AppShell.test.tsx` asserts `document.body.style.fontFamily` includes "DM Sans" (or via `getComputedStyle`).

- [ ] **Task 5 — Replace AppShell drawer-toggle icon with Material Symbols** (AC6)
  - [ ] Find the existing drawer toggle in `AppShell.tsx`. Replace it with `<span className="material-symbols-rounded">menu</span>` wrapped in an MUI `<IconButton>`.
  - [ ] Update `AppShell.test.tsx` if it currently asserts on the specific icon component.

- [ ] **Task 6 — Run all gates** (AC7)
  - [ ] `pnpm -r typecheck` — no type errors.
  - [ ] `pnpm -r build` — production build succeeds (the Vite alias must resolve at build time too).
  - [ ] `pnpm -r test` — all tests pass.
  - [ ] Manual smoke: open the dev server, confirm warm-cream background + DM Sans body text + menu icon visible.

- [ ] **Task 7 — Document in Dev Agent Record** (AC8)
  - [ ] Completion note lists the four files touched: `vite.config.ts`, `main.tsx`, `index.html`, `AppShell.tsx`.

## Dev Notes

### What this story is, exactly

The first half of the Rootline retrofit. Epic 2 shipped the SPA before `design/` existed; the boot path uses raw MUI defaults. This story imports the Rootline token CSS, loads its fonts, and brings up the Material Symbols icon set — so when Story 3.5.2 swaps the MUI theme to `rootlineTheme`, every existing component renders in Rootline appearance with zero further changes.

### Critical patterns to follow

1. **Single source of truth for tokens.** Don't copy `design/colors_and_type.css` into `packages/web/` — import it via Vite alias from the repo's `design/` directory. The design system is the canonical home; the SPA is a consumer.
2. **No new dependencies.** This story adds *zero* npm packages. CDN fonts + an alias entry are the only new infrastructure.
3. **Test the wiring, not the visual.** Vitest + jsdom can't render the Rootline appearance, but it can assert that the CSS custom property is resolvable and that the import didn't break. Visual conformance is a manual smoke check.
4. **CDN load policy.** The product is offline-first (NFR15) but the fonts come from Google Fonts CDN per Rootline. This is acceptable for v0.5 (the user is the developer; offline-without-fonts degrades gracefully to system fonts). Post-v0.5 share-link rollout may want self-hosted fonts. Note this as a known trade-off, don't solve it now.

### Files to UPDATE

- `packages/web/vite.config.ts` — add Vite alias
- `packages/web/src/main.tsx` — import the CSS
- `packages/web/index.html` — add CDN links
- `packages/web/src/AppShell.tsx` — replace drawer-toggle icon
- `packages/web/src/AppShell.test.tsx` — adjust if it asserted on the prior icon

### Files to CREATE

- `packages/web/src/theme/rootline-tokens.test.ts` — smoke test for token resolution

### What this story does NOT touch

- **Does NOT change the MUI theme.** That's Story 3.5.2. Until 3.5.2 lands, MUI primitives still render with MUI defaults *layered over* the Rootline `<body>` styles — slightly inconsistent appearance is expected for the duration of this story alone.
- **Does NOT sweep `textTransform: 'uppercase'` / icon usage elsewhere.** That's Story 3.5.3.
- **Does NOT add a `<head>` document-title helper or other meta tags.**

### Library / framework requirements

- Vite latest (already in repo) — supports `resolve.alias`.
- No font self-hosting in MVP.
- `path` module from Node stdlib — already used in `vite.config.ts`.

### Previous-story intelligence

- **Story 2.1** scaffolded the SPA and theme stub. This story replaces the boot path's CSS layer; theme is the next story.
- **Design system commit `61de1a9`** is where `design/colors_and_type.css` was added. That commit's README is the authoritative reference for the CDN URLs.

### Open questions for the dev agent

1. **Self-host fonts vs CDN.** Recommendation: CDN for v0.5 (matches Rootline's `design/colors_and_type.css` `@import` line exactly). Revisit when share-links ship.
2. **`CssBaseline` removal vs scoping.** If MUI's `CssBaseline` resets `body` styles and overrides Rootline, remove it. Most projects don't need it once a global stylesheet sets defaults.
3. **Material Symbols variant.** Rootline says "Rounded, weight 400, grade 0, optical size 24, outlined by default." The CDN URL in AC4 covers this range. Filled variant for active-nav icons is per-icon, not a global setting.

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as part of Epic 3.5 sprint creation. Ready for dev. | bmad-sprint-planning |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
