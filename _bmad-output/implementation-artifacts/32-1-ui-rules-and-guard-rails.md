# Story 32.1: UI rules and guard rails

Status: review

<!-- Rootline 2.0, Epic 32. Branch v2 (from feature/working-branch at 83c5038). Owner rule: nothing pushed until the owner has tested locally. -->

## Story

As the owner,
I want the UI rules (`docs/ui/ui-rules.md`) loaded into every BMAD story, dev and review run and into plain Claude Code sessions, and checked by lint where a machine can check them,
so that all future work keeps to the same navigation, URL-state, identifier and phone rules without me having to repeat them.

## Acceptance Criteria

1. **BMAD runs load the rules.** `python3 _bmad/scripts/resolve_customization.py --skill .claude/skills/<skill> --key workflow` (or `--key agent` for the UX designer) lists `file:{project-root}/docs/ui/ui-rules.md` in `persistent_facts` for `bmad-agent-ux-designer`, `bmad-create-story`, `bmad-dev-story` and `bmad-code-review`. The existing `project-context.md` fact stays.
2. **Code review checks the rules.** `bmad-code-review` resolves an `activation_steps_append` entry that tells the reviewer to check any change under `packages/web/` against `docs/ui/ui-rules.md` and report each broken rule as a finding (rule number + file:line).
3. **Project context.** `_bmad-output/project-context.md` → "React + MUI (web)" gains a short "UI rules" block pointing to `docs/ui/ui-rules.md`: names first with `IdCopy`, URL state through `useUrlState`, one menu per destination, works from 360 px.
4. **CLAUDE.md.** "How changes are made" gains a **UI** bullet linking `docs/ui/ui-rules.md` (the rules, enforcement by lint and Playwright).
5. **component-naming.md.** The stale `<AppShell>` row (`src/AppShell.tsx`, gone) is replaced by the shipped shell (`shell/RootlineShell.tsx`). New rows are added for the names Epic 32 introduces (`IdCopy`, `BranchSwitcher`, `useUrlState`), marked "Epic 32, planned".
6. **Lint rules (warnings), for `packages/web/src/**/*.{ts,tsx}`:**
   - (a) `<EntityLink>` without a `displayName` attribute is a warning: "EntityLink needs displayName (docs/ui/ui-rules.md §3.4)".
   - (b) Importing `useSearchParams` from `react-router` is a warning, except in `packages/web/src/ui/useUrlState.ts` (§2.6).
   - (c) Importing from `@mui/icons-material` (any subpath) is a warning (§5, voice-and-iconography.md).
   - Test files are exempt from (a) and (b) (fixtures render raw links and set URLs).
   - `pnpm lint` still exits 0. No existing code is changed to satisfy the rules; that is Stories 32.3–32.4 and 32.6, where they become errors.
7. **Tests.**
   - A test resolves the four BMAD customizations and asserts AC 1–2.
   - A test lints small sample snippets through the repo's ESLint config and asserts each rule fires on a bad snippet and stays silent on a good one. It also checks that `useUrlState.ts` is exempt.
8. **voice-and-iconography.md** "Enforcement" says the icon rule is now an ESLint warning (error from Story 32.6), not a manual grep.

## Tasks / Subtasks

- [x] T1. BMAD overrides (AC 1, 2): create `_bmad/custom/bmad-agent-ux-designer.toml` (`[agent] persistent_facts`), `bmad-create-story.toml`, `bmad-dev-story.toml`, `bmad-code-review.toml` (`[workflow] persistent_facts`, plus `activation_steps_append` for code review). Arrays append, so list only the new entry.
- [x] T2. Docs (AC 3, 4, 5, 8): project-context.md, CLAUDE.md, component-naming.md, voice-and-iconography.md.
- [x] T3. ESLint (AC 6) in `eslint.config.js`: a block for `packages/web/src/**/*.{ts,tsx}` with `no-restricted-syntax` (warn) for (a) and (b) and `no-restricted-imports` (warn, `patterns: ['@mui/icons-material', '@mui/icons-material/*']`) for (c). Then an override block for `packages/web/src/ui/useUrlState.ts` and test files that drops the (b) selector, and the (a) selector for tests.
- [x] T4. Tests (AC 7) in `scripts/repo/ui-rules.test.ts` (the `scripts` vitest project, node env). Run the BMAD resolver with `execFileSync('python3', …)` from the repo root. Run ESLint with `execFileSync('npx', ['eslint', '--stdin', '--stdin-filename', <path>, '--format', 'json'])` from the repo root, so the scripts package needs no ESLint dependency. Skip the BMAD part (with a clear message) only if `python3` is missing.
- [x] T5. Checks: build, typecheck (exit code), `pnpm lint` exits 0 (report the new warning counts), full vitest suite.

## Dev Notes

### Current state (read before changing)

**BMAD customization** (`_bmad/scripts/resolve_customization.py`, merge rules in each skill's `customize.toml`):
- Base → `_bmad/custom/<skill>.toml` (team, committed) → `<skill>.user.toml` (personal).
- Arrays such as `persistent_facts` and `activation_steps_*` **append**, so an override lists only the new entry.
- Today every one of the four skills has only `file:{project-root}/**/project-context.md`. The UX designer keeps it under `[agent]`; the three workflows under `[workflow]`.
- `_bmad/custom/` holds `config.toml` and `config.user.toml`, and no skill overrides yet.
- Only edit under `_bmad/custom/` (CLAUDE.md: everything else in `_bmad/` is regenerated by the installer).

**ESLint** (`eslint.config.js`, flat config, typescript-eslint):
- `_bmad/**`, `_bmad-output/**` and `.claude/**` are ignored.
- The root `lint` script is `eslint .` with no `--max-warnings`, so warnings don't fail CI.
- Today lint shows 4 `no-console` warnings and 0 errors.

**Expected new warnings (measured 2026-12-30):**

| Rule | Count |
|---|---|
| `@mui/icons-material` imports | 35, in about 20 files (e.g. `ui/ProvenanceBadge.tsx`, `ui/ProblemDetailsDisplay.tsx`, `features/artifact/*`) |
| `useSearchParams` | 16 non-test files |
| `EntityLink` without `displayName` | about 30 call sites, per the Epic 32 audit |

- `react-router-dom` is not used anywhere: the app imports from `react-router` v7.
- The ESLint selectors:
  - (a) `JSXOpeningElement[name.name='EntityLink']:not(:has(JSXAttribute[name.name='displayName']))`
  - (b) `ImportDeclaration[source.value='react-router'] ImportSpecifier[imported.name='useSearchParams']`

  A spread (`{...props}`) may carry `displayName`, but none does today, so a warning there is acceptable.

**Docs touched:**
- `_bmad-output/project-context.md:132` has the "React + MUI (web)" section; add the block at its end.
- `CLAUDE.md` "How changes are made" bullets sit next to "Privacy".
- `docs/ui/component-naming.md:31` is the `<AppShell>` row.
- `docs/ui/voice-and-iconography.md` has an "Enforcement" section.

### What must not change
- No app code changes. The rules arrive as warnings; fixing violations belongs to 32.3 (URL state), 32.4 (IDs) and 32.6 (icons, errors).
- Lint must exit 0; CI gates on it.
- The `project-context.md` persistent fact stays in every skill (append, not replace).

### Testing
- Vitest, co-located style; the `scripts` project runs `**/*.test.ts` in node.
- ESLint via the CLI keeps package boundaries (pnpm strict: `scripts` doesn't depend on `eslint`).
- Use `cwd` set to the repo root (`path.resolve(__dirname, '../..')`).
- Mind the time: ESLint on stdin takes a few seconds. Give the test a 60 s timeout and lint the snippets in one process per case (6 cases at most).

### References
- `docs/ui/ui-rules.md` (Enforcement table)
- `_bmad-output/planning-artifacts/sprint-change-proposal-2026-12-30.md` §4.4
- `_bmad-output/planning-artifacts/ux-design-specification.md` §11.8, §11.9
- Plan: `~/.claude/plans/twinkly-seeking-nest-of-7ac9cb70-ec66-454a-a9d8-5cfd35c5a711.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- BMAD: team overrides in `_bmad/custom/` for the UX designer (`[agent]`) and create-story, dev-story and code-review (`[workflow]`). Each appends `file:{project-root}/docs/ui/ui-rules.md`, and code review also gets a UI-rules check step. With the resolver, all four keep `project-context.md` and add the rules file.
- `.claude/` is gitignored (skills are local), so the test checks the committed override files with Python's `tomllib`, which works in CI, and runs the full resolver only where the skills are installed.
- ESLint, as warnings for `packages/web/src`: EntityLink without displayName (19), `useSearchParams` from react-router (14), `@mui/icons-material` imports (35). `useUrlState.ts` is exempt from the URL rule, and test files from both syntax rules. `pnpm lint` exits 0 with 0 errors (72 warnings: 68 new plus the 4 existing `no-console`).
- Docs: CLAUDE.md UI bullet; project-context.md UI rules block; component-naming.md (AppShell replaced by RootlineShell; IdCopy, BranchSwitcher and useUrlState marked as planned); voice-and-iconography.md enforcement updated.
- Checks:
  - typecheck exits 0; lint exits 0;
  - full suite: 421 files and 3,733 tests passed, 34 skipped;
  - build: schema, core and server build. `pnpm build` stops only at the web step, because the owner's running `vite build --watch` holds Vite's lock. The web build was checked separately (`tsc -b` and `vite build --bypass-lock` into a scratch folder) and succeeded.
- No app code changed.

### File List

- `_bmad/custom/bmad-agent-ux-designer.toml` (new)
- `_bmad/custom/bmad-create-story.toml` (new)
- `_bmad/custom/bmad-dev-story.toml` (new)
- `_bmad/custom/bmad-code-review.toml` (new)
- `eslint.config.js`
- `scripts/repo/ui-rules.test.ts` (new)
- `CLAUDE.md`
- `_bmad-output/project-context.md`
- `docs/ui/component-naming.md`
- `docs/ui/voice-and-iconography.md`
- `_bmad-output/implementation-artifacts/32-1-ui-rules-and-guard-rails.md`

## Change Log

- 2026-12-30: Implemented (bmad-dev-story): BMAD overrides, lint rules as warnings, docs, tests. Status review.
- 2026-12-30: Story created (bmad-create-story). Ultimate context engine analysis completed; comprehensive developer guide created.
