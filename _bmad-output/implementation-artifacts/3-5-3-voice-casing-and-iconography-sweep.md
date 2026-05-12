# Story 3.5.3: Voice, Casing, and Iconography Sweep

Status: done

## Story

**As** the developer-user,
**I want** every user-facing string and every icon usage in the SPA to comply with the Rootline voice rules (sentence case; no emoji; no exclamation marks; Material Symbols Rounded only),
**So that** the product reads in one consistent voice from the first commit.

## Acceptance Criteria

**AC1 — No `textTransform: 'uppercase'` or `'lowercase'` anywhere in `packages/web/src/`.** `grep -rE "textTransform: '(uppercase|lowercase)'" packages/web/src/` returns zero matches (excluding `__snapshots__` and `dist`). Known offenders today: `SourceMetadata.tsx:textTransform: 'uppercase'`, `SourcesListView.tsx:textTransform: 'lowercase'`, `RecentEdits.tsx:textTransform: 'lowercase'`. All three are removed (defaulting to sentence case via the Story 3.5.2 theme override) OR replaced with `textTransform: 'none'` if a different `sx` prop already touched `textTransform`.

**AC2 — No exclamation marks in user-facing string literals.** A grep over `.tsx`/`.ts` files in `packages/web/src/` finds no exclamation marks in:
- JSX text content
- `<Typography>`, `<Alert>`, `<Snackbar>`, `<Tooltip>` `title=` / `message=` strings
- React component prop string literals like `placeholder=`, `helperText=`, `label=`, `aria-label=`
- String constants exported as user-facing copy (e.g., `messages.ts` if any exists)

Exceptions OK: `!important` CSS, `!variable` type-negation, `!isLoading` boolean coercion, comments, JSDoc, regex patterns, test assertions, error messages from external libraries.

**AC3 — No Unicode emoji in committed source files.** Search the source tree for emoji using a Unicode-range grep (`grep -P "[\x{1F300}-\x{1FAFF}]|[\x{2600}-\x{27BF}]"` or equivalent), check JSX content and string literals. Story 3.3's draft includes 📝🔬📌 placeholders in AC text — if 3.3 hasn't shipped, that's in `_bmad-output/`, not in committed `packages/web/src/`; leave alone. The check applies only to `packages/`.

**AC4 — All icons rendered via Material Symbols Rounded.** No `import` lines from `@mui/icons-material` in `packages/web/src/`. No `lucide-react`, `react-icons`, or other icon-set imports. All icon renders use `<span className="material-symbols-rounded">{name}</span>`.

**AC5 — A small wrapper exists for keyboard-shortcut icons.** New file `packages/web/src/ui/Icon.tsx` exports a `<Icon name="menu" />` (or similar) that renders the `<span class="material-symbols-rounded">…</span>` with proper `aria-hidden` for purely decorative icons. Call sites use `<Icon name="…" />` for consistency. Tests verify it renders the correct symbol text content.

**AC6 — Voice + iconography rules are documented.** New file `docs/ui/voice-and-iconography.md` (under 100 lines) captures:
- Sentence case, no exclamation, no emoji
- "we / your" voice
- Material Symbols Rounded only
- Reference to `design/README.md` and UX spec §3.4 / §11.1 for the authoritative source

**AC7 — Existing tests pass.** `pnpm -r test` succeeds. Any test that asserted on uppercase text (e.g., `"BUTTONLABEL"` after MUI's caps transform) must be updated to assert the sentence-case version.

**AC8 — Lint rule (optional but recommended).** Add an ESLint rule blocking `textTransform: 'uppercase'` / `'lowercase'` in `sx` props at the project's root `.eslintrc.cjs` if one exists, OR add a brief CONTRIBUTING.md note. Soft requirement; prefer the lint rule if straightforward.

## Tasks/Subtasks

- [ ] **Task 1 — Inventory the offenders** (AC1-AC4)
  - [ ] Run the four greps and produce a short list. Add the list to the Dev Agent Record's Debug Log References.
  - [ ] Likely matches (per 2026-05-12 spot check): 3 textTransform offenders, ~0 exclamation marks, 0 emoji in `packages/`, possibly some `@mui/icons-material` imports (verify).

- [ ] **Task 2 — Remove textTransform overrides** (AC1)
  - [ ] `SourceMetadata.tsx` line ~21: `textTransform: 'uppercase', letterSpacing: 0.5` → drop both. The label is `<Typography variant="caption">`; let the theme decide case.
  - [ ] `SourcesListView.tsx` ~line: `textTransform: 'lowercase'` → drop.
  - [ ] `RecentEdits.tsx` ~line: `textTransform: 'lowercase'` → drop.
  - [ ] If dropping `letterSpacing` causes visual issue, that's fine — let it be.

- [ ] **Task 3 — Sweep exclamation marks** (AC2)
  - [ ] Manual review of any matches. Replace per UX spec §3.4 ("Saved" not "Saved!", etc.).

- [ ] **Task 4 — Sweep emoji** (AC3)
  - [ ] Likely no-op for `packages/`. Verify via grep.

- [ ] **Task 5 — Replace icon imports with Material Symbols** (AC4-AC5)
  - [ ] Identify any `@mui/icons-material` imports. Replace with `<Icon name="…" />` from the new wrapper.
  - [ ] For each replacement: the icon name in Material Symbols Rounded namespace (e.g., MUI's `MenuIcon` → `<Icon name="menu" />`; `CloseIcon` → `<Icon name="close" />`; `ChevronRight` → `<Icon name="chevron_right" />`).
  - [ ] Create `packages/web/src/ui/Icon.tsx`:
    ```tsx
    export interface IconProps {
      name: string;
      'aria-hidden'?: boolean;
      'aria-label'?: string;
      className?: string;
      filled?: boolean;
    }
    export function Icon({ name, filled = false, ...rest }: IconProps) {
      const className = `material-symbols-rounded ${rest.className ?? ''} ${filled ? 'filled' : ''}`.trim();
      return <span className={className} aria-hidden={rest['aria-hidden'] ?? !rest['aria-label']}>{name}</span>;
    }
    ```
  - [ ] CSS for filled variant: add to `packages/web/src/main.css` (or theme): `.material-symbols-rounded.filled { font-variation-settings: 'FILL' 1; }`.
  - [ ] Co-locate `Icon.test.tsx` with assertions for `aria-hidden` toggling and class composition.

- [ ] **Task 6 — Document the rules** (AC6)
  - [ ] Author `docs/ui/voice-and-iconography.md`.
  - [ ] Reference the canonical sources: `design/README.md`, UX spec §3.4 + §11.1.

- [ ] **Task 7 — Optional lint rule** (AC8)
  - [ ] If the root has `.eslintrc.cjs`, add a `no-restricted-syntax` rule blocking `Property[key.name='textTransform'][value.value=/^(uppercase|lowercase)$/]`. Otherwise note the convention in CONTRIBUTING.md.

- [ ] **Task 8 — Run all gates** (AC7)
  - [ ] `pnpm -r typecheck` — clean.
  - [ ] `pnpm -r build` — succeeds.
  - [ ] `pnpm -r test` — passes. Update any test asserting on UPPERCASE text.
  - [ ] Manual smoke: buttons render sentence case; no emoji visible; icons render via Material Symbols.

## Dev Notes

### What this story is, exactly

A hygiene sweep. Stories 3.5.1 and 3.5.2 wire up the right defaults; this story fixes the call-sites where someone overrode the right defaults. Small surface area, high signal on consistency.

### Critical patterns to follow

1. **Theme defaults beat call-site overrides.** The right outcome is "remove the override" almost always. If a call-site truly needs uppercase (it shouldn't for v0.5; possibly for a stable accession-ID display?), use `letterSpacing` + bold weight, not `textTransform`.
2. **Material Symbols `<span>` is the canonical rendering.** Not a React component wrapping a class change — just the span with the symbol name as text content.
3. **`aria-hidden="true"` for purely decorative icons.** When the icon's meaning is also conveyed in text (button label, list-row title), the icon is decorative and should be hidden from screen readers. The `Icon` wrapper handles this by toggling `aria-hidden` based on the presence of `aria-label`.

### Files to UPDATE

- `packages/web/src/features/source/SourceMetadata.tsx`
- `packages/web/src/features/source/SourcesListView.tsx`
- `packages/web/src/features/dashboard/RecentEdits.tsx`
- Any other file flagged by Task 1's inventory
- `packages/web/src/AppShell.tsx` if any icon imports remain after Story 3.5.1

### Files to CREATE

- `packages/web/src/ui/Icon.tsx`
- `packages/web/src/ui/Icon.test.tsx`
- `docs/ui/voice-and-iconography.md`

### What this story does NOT touch

- **Does NOT change tone of existing prose.** This is a casing + emoji + icon sweep, not a copywriting rewrite. If Story 2.6's `"Reasoning:"` heading is sentence-case (it is), leave it alone.
- **Does NOT add a global `letterSpacing` standard.** Rootline doesn't specify one beyond per-type-class values.

### Library / framework requirements

- No new dependencies.

### Previous-story intelligence

- **Story 3.5.2 ships a theme-level `MuiButton.styleOverrides.root.textTransform: 'none'`** — call-site `textTransform: 'uppercase'` *overrides* that and is the bug this story fixes.
- **Story 2.4's `SuretyBadge` and `ProvenanceBadge`** already use Material Symbols-style rendering — they're not affected by the icon sweep.

### Open questions for the dev agent

1. **Does the project commit history have any emoji in commit messages?** That's separate from source code and out of scope; mention if found but don't rewrite git history.
2. **Should the lint rule live at the root or be web-package-scoped?** Root if there's a shared config; web-only otherwise.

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
