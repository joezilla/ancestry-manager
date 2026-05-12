# Story 3.5.2: Replace Stub MUI Theme with `rootlineTheme`

Status: done

## Story

**As** the developer-user,
**I want** `packages/web/src/theme.ts` replaced with a `rootlineTheme = createTheme({...})` that maps Rootline tokens to MUI palette, typography, shape, motion, and component overrides per UX spec §5.3,
**So that** every shipped MUI component renders in Rootline appearance with zero component-code changes.

## Acceptance Criteria

**AC1 — `rootlineTheme.ts` exists with a complete palette mapping.** `packages/web/src/theme/rootlineTheme.ts` exports a MUI v9 theme whose palette maps:
- `primary.main → var(--primary-40)`, `primary.light → var(--primary-60)`, `primary.dark → var(--primary-30)`, `primary.contrastText → var(--neutral-100)`
- `secondary.main → var(--secondary-60)`, `secondary.light → var(--secondary-80)`, `secondary.dark → var(--secondary-40)`
- `error.main → var(--error)`, `warning.main → var(--warning)`, `info.main → var(--info)`, `success.main → var(--success)`
- `background.default → var(--bg)`, `background.paper → var(--surface)`
- `text.primary → var(--fg-1)`, `text.secondary → var(--fg-2)`, `text.disabled → var(--fg-4)`
- `divider → var(--border-1)`

**AC2 — Typography maps to Rootline scales.** `h1`/`h2` use `var(--font-display)` (Instrument Serif); all other variants use `var(--font-sans)` (DM Sans). Font sizes follow the Rootline type scale (`h1: 'var(--text-display)'`, `h2: 'var(--text-display-sm)'`, `h3: 'var(--text-headline)'`, `h4: 'var(--text-title-lg)'`, `h5: 'var(--text-title)'`, `h6: 'var(--text-title-sm)'`, `body1: 'var(--text-body-lg)'`, `body2: 'var(--text-body)'`, `caption: 'var(--text-body-sm)'`, `overline: 'var(--text-overline)'`, `button: 'var(--text-body)'`). Line-heights match Rootline (h1: 1.08, h2: 1.12, h3: 1.2, etc.).

**AC3 — Shape and motion match Rootline.** `shape.borderRadius: 12` (Rootline `--radius-md`). `transitions.duration` provides `{ shortest: 150, short: 240, standard: 240, complex: 400, enteringScreen: 240, leavingScreen: 240 }` matching Rootline `--dur-short/medium/long`. `transitions.easing.easeInOut: 'cubic-bezier(0.2, 0, 0, 1)'` matching Rootline `--ease-standard`.

**AC4 — Component overrides honor Rootline conventions.** The theme's `components` block sets:
- `MuiButton.styleOverrides.root`: `borderRadius: 999`, `textTransform: 'none'`, `paddingInline: 18`, `fontWeight: 600`
- `MuiCard.styleOverrides.root`: `borderRadius: 12`, `border: '1px solid var(--border-1)'`, `boxShadow: 'var(--elev-1)'`, `backgroundColor: 'var(--surface)'`
- `MuiDialog.styleOverrides.paper`: `borderRadius: 24`, `boxShadow: 'var(--elev-4)'`
- `MuiDrawer.styleOverrides.paper`: `boxShadow: 'var(--elev-5)'`
- `MuiTextField.defaultProps`: `{ variant: 'outlined' }`. Override: `borderRadius: 10` on `.MuiOutlinedInput-root`
- `MuiChip.styleOverrides.root`: `borderRadius: 999`, `fontWeight: 500`
- `MuiIconButton.styleOverrides.root`: `borderRadius: 999`
- `MuiTooltip.styleOverrides.tooltip`: `backgroundColor: 'var(--neutral-10)'`, `fontSize: 'var(--text-label)'`

**AC5 — The old `packages/web/src/theme.ts` is removed or re-exports `rootlineTheme`.** Decision: re-export from the old path for one story so no caller breaks immediately; flag `theme.ts` for removal in a follow-up.

**AC6 — Vitest tests assert the theme shape.** A new test file `packages/web/src/theme/rootlineTheme.test.ts` verifies:
- `rootlineTheme.palette.primary.main` equals the literal `var(--primary-40)` string
- `rootlineTheme.shape.borderRadius` equals `12`
- `rootlineTheme.components?.MuiButton?.styleOverrides?.root` has `borderRadius: 999` and `textTransform: 'none'`
- `rootlineTheme.typography.h1.fontFamily` includes `var(--font-display)`

**AC7 — No existing test regressed.** `pnpm -r test` passes. If any test was asserting on a MUI default color (e.g., `#1976d2`), update the test to use a Rootline-equivalent assertion (e.g., `var(--primary-40)`) — not by changing the theme.

**AC8 — Production build size has not bloated.** `pnpm -r build` succeeds and the `packages/web/dist/assets/index-*.js` bundle does not grow by more than 5 KB (theme is data, not logic — should be negligible).

## Tasks/Subtasks

- [ ] **Task 1 — Create `rootlineTheme.ts`** (AC1-AC4)
  - [ ] New file `packages/web/src/theme/rootlineTheme.ts`.
  - [ ] Build the theme object using `createTheme()` from `@mui/material/styles`.
  - [ ] All color values are the literal CSS-var strings (`'var(--primary-40)'`) — MUI v9 accepts this. Do NOT use `getComputedStyle()` at theme-construction time (the CSS may not be loaded yet).

- [ ] **Task 2 — Update the consumer in `main.tsx`** (AC5)
  - [ ] `main.tsx`'s `<ThemeProvider theme={...}>` now references `rootlineTheme` (imported from `./theme/rootlineTheme`).
  - [ ] The old `theme.ts` re-exports `rootlineTheme` as `theme` for one story, with a `@deprecated` JSDoc comment. Add a TODO to remove in a follow-up.

- [ ] **Task 3 — Co-located test** (AC6)
  - [ ] `packages/web/src/theme/rootlineTheme.test.ts` verifies the assertions in AC6.
  - [ ] No snapshot tests — snapshots would lock in MUI's internal shape and break on minor MUI updates.

- [ ] **Task 4 — Sweep existing snapshot tests for hard-coded MUI colors** (AC7)
  - [ ] `grep -rE "#1976d2|#dc004e|#f44336|#ff9800|#9c27b0" packages/web/src/` (the MUI default palette hexes).
  - [ ] Fix any matches by asserting on the Rootline token's CSS-var-name instead.

- [ ] **Task 5 — Build and verify** (AC8)
  - [ ] `pnpm -r build` — succeeds.
  - [ ] `du -b packages/web/dist/assets/index-*.js` before/after: delta ≤ 5 KB.
  - [ ] Manual smoke: open dev server, verify buttons are pill-shaped, cards have hairline borders + `--elev-1` shadow, h1 renders Instrument Serif.

- [ ] **Task 6 — Document the bridge** (AC5)
  - [ ] Add a short header comment to `rootlineTheme.ts` referencing UX spec §5.3 and `design/colors_and_type.css` as the source of truth.

## Dev Notes

### What this story is, exactly

The MUI ↔ Rootline bridge. Story 3.5.1 loaded the CSS variables; this story tells MUI to use them. Every component already shipped (Button, Card, Dialog, TextField, Chip) starts rendering in Rootline appearance with zero component-code changes — that's the leverage.

### Critical patterns to follow

1. **MUI v9 accepts `var(--…)` strings in palette values.** This is the cleanest bridge — runtime cascade through CSS custom properties means the theme is theme-mode-aware (dark mode toggle in the future flips the tokens, not the theme).
2. **Component overrides use `styleOverrides.root`, not the deprecated `overrides` API.** MUI v9 enforces this.
3. **No `useTheme()` from a component during this story.** The theme is consumed top-level via `<ThemeProvider>`; no component should read theme tokens directly. Components either use Rootline CSS vars (preferred) or MUI's `sx={{ bgcolor: 'background.paper' }}` (works fine post-bridge).
4. **`textTransform: 'none'` on buttons is non-negotiable.** Rootline voice = sentence case. MUI's default is uppercase. The override fixes this globally without changing every Button call site.

### Files to UPDATE

- `packages/web/src/main.tsx` — switch `<ThemeProvider>` to `rootlineTheme`
- `packages/web/src/theme.ts` — replace contents with a re-export of `rootlineTheme` + `@deprecated` JSDoc

### Files to CREATE

- `packages/web/src/theme/rootlineTheme.ts`
- `packages/web/src/theme/rootlineTheme.test.ts`

### What this story does NOT touch

- **Component-level styles are NOT rewritten.** This story changes appearance globally via the theme; component code stays untouched.
- **Does NOT add dark mode toggle.** Rootline ships a `.dark` class on `<html>` for dark mode; toggle UI is post-v0.5.
- **Does NOT sweep `textTransform: 'uppercase'` overrides at the call site.** Those still need fixing in Story 3.5.3 (the button-level override here takes care of most cases; the explicit per-call-site `textTransform: 'uppercase'` in `SourceMetadata.tsx` etc. *overrides the theme* and needs the sweep).

### Library / framework requirements

- `@mui/material@^9.x` already in `package.json` — no version change.
- No new dependencies.

### Previous-story intelligence

- **Story 2.1** created `packages/web/src/theme.ts` as a 13-line stub. The header comment explicitly said: "v0.1 uses defaults; Story 2.1 refines per UX choices made during implementation. Per the accepted UX gap, dev-time decisions use MUI defaults + best judgment; user corrects visually." This story is "user corrects visually" formalized.
- **Story 3.5.1** ships the CSS-var availability. This story depends on 3.5.1 — if 3.5.1 hasn't merged, `var(--primary-40)` resolves to nothing and the appearance falls back to MUI defaults.

### Open questions for the dev agent

1. **Should we set `CssVarsProvider` instead of `ThemeProvider`?** MUI v9 supports a CSS-variables-aware provider. Recommendation: stay with `ThemeProvider` for v0.5 — the `var(--…)` string approach already gives runtime cascade. Revisit if SSR ever lands (it won't in MVP).
2. **Should we set `palette.mode` dynamically based on `.dark` class on `<html>`?** Not in this story. Rootline's `.dark` CSS handles dark mode at the CSS-var layer; MUI's `palette.mode` is for components that switch behavior (not appearance) based on mode. Leave `palette.mode: 'light'` hard-coded; revisit when dark-mode toggle UI ships.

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
