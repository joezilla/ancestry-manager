# Voice & Iconography

The Rootline design system (`design/`) sets the visual voice for ancestry-manager. This page captures the rules every UI contributor must follow.

## Voice

- **Sentence case** everywhere — buttons, labels, headings, toasts. No `textTransform: 'uppercase'` or `'lowercase'` overrides in component code. The one exception is the MUI `overline` variant, which Rootline intentionally renders tracked-caps; use `<Typography variant="overline">` and let the theme handle it.
- **No exclamation marks** in user-facing copy. "Saved" not "Saved!".
- **No emoji**. The icon vocabulary is Material Symbols Rounded.
- **Person**: "we" (the product) and "your" (the user). Never "I". Never "the user". Never "the system says".
- **Tone**: warm, precise, archival. Treat genealogy as a craft, not entertainment.

See also: `design/README.md` and `_bmad-output/planning-artifacts/ux-design-specification.md` §3.4 (emotional design principles) and §11.1 (button hierarchy).

## Iconography

- **Material Symbols Rounded** is the only icon vocabulary. Loaded once via the CDN link in `packages/web/index.html` (Story 3.5.1).
- **Render via `<Icon name="…" />`** from `packages/web/src/ui/Icon.tsx`. Do NOT import from `@mui/icons-material`, `lucide-react`, or any other icon library.
- **`<Icon>` defaults to `aria-hidden`**. When an icon needs to be announced, pass an `aria-label`.
- **`filled` prop reserved for active/selected states** (e.g., the active nav-rail item). Outlined is the default per Rootline.
- **Snake_case glyph names** (e.g., `auto_awesome`, `check_circle`, `expand_more`). Look up names at <https://fonts.google.com/icons>.

## Enforcement

- A grep over `packages/web/src/` for `textTransform: '(uppercase|lowercase)'` should match zero non-comment lines.
- A grep over `packages/web/src/` for `from '@mui/icons-material` should match zero non-comment lines.
- The icon rule is an ESLint error (`no-restricted-imports` in `eslint.config.js`, Rootline 2.0). The text-transform grep is still run by hand. See `docs/ui/ui-rules.md` for the full rule set.

## Sources

- Rootline design system: `design/README.md`
- UX design spec: `_bmad-output/planning-artifacts/ux-design-specification.md` §3, §11
- Stories that operationalize this doc: 3.5.1 (CSS + CDN wiring), 3.5.2 (theme), 3.5.3 (this sweep + `<Icon>` wrapper)
