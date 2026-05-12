# Rootline Design System

**Rootline** is a clean, Material Design 3‑inspired family‑tree management application. The system favors *warm archival neutrals*, a *forest‑green primary*, and a *quiet amber accent* — modern and sleek, but with the emotional weight of a family heirloom.

> **Status:** Initial pass generated without source assets. Brand, naming, palette and product surfaces are all proposed by the agent and ready for the user to iterate on.

## Sources & context
- **No assets, codebase, or Figma were attached.** The system below is a synthetic starting point. Re‑run with brand assets to anchor more faithfully.
- Product premise: a desktop‑first family tree management app with an iOS companion. Users build pedigree trees, attach sources, accept record matches, and collaborate.

---

## Index

| File | What it is |
| --- | --- |
| `colors_and_type.css` | All design tokens (CSS vars): tonal color palettes, semantic roles, type scale, spacing, radii, elevation, motion |
| `assets/logo.svg`, `assets/logo-mark.svg` | Wordmark + standalone mark (branching pedigree with one amber node) |
| `preview/*.html` | Individual design‑system cards rendered in the Design System tab |
| `ui_kits/web/` | High‑fidelity web app — tree canvas, drawer, add‑person dialog |
| `ui_kits/mobile/` | High‑fidelity iOS companion — pedigree list, matches, person sheet |
| `SKILL.md` | Skill front matter so this folder can be installed as an Agent Skill |

---

## Content fundamentals

**Voice.** Warm, precise, archival. Rootline talks like a thoughtful keeper, not a database.

- **Person:** "we" (the product) and "your" (the user). Never "I". Never lecture.
- **Casing:** Sentence case for everything — buttons, headers, section labels.
- **Vibe:** Confident, gentle, never sentimental. Treats genealogy as a craft.
- **No emoji.** Iconography only.
- **No exclamation marks.** Even on success — "Saved" not "Saved!".

**Specific phrasings.**

| Use | Avoid |
| --- | --- |
| "Add a person" | "Add new person" / "Create record" |
| "Tend your tree" | "Manage your tree" |
| "We found 3 record matches" | "🎉 3 new matches found!" |
| "Conflict — census says 1893, record says 1894" | "Error: Date mismatch" |
| "Living person — protect from public view" | "Privacy: ON" |
| "Sources & documents" | "Files" |

**On dates & places.** Show approximations openly: `c. 1894`, `bef. 1900`, `Cork → New York`. The tree is a working document, not a database.

---

## Visual foundations

**Colors.** Five tonal families — primary (forest green), secondary (amber patina), tertiary (slate blue, for info), neutral (warm cream/paper), and semantic. Light mode by default; tokens include a `.dark` override.

- Primary `--primary-40` `#1f6b4a` is the brand color and primary action.
- Secondary `--secondary-60` `#c89858` is the *highlight* color — only used to mark the focused person, the selected branch, and accent moments (never on a primary button).
- Neutrals are warm‑leaning, not pure gray. The app background `--neutral-96` `#f3f1ea` reads like paper.

**Type.** Serif for emotional moments, sans for everything else.
- **Display:** *Instrument Serif* — display, hero text, page titles, person names in detail headers.
- **Body / UI:** *DM Sans* — all interface text. Substitution flag: DM Sans is from Google Fonts; swap if you have a brand‑owned sans.
- **Mono:** *JetBrains Mono* — dates, GEDCOM IDs, source references.

**Spacing.** 4 px base, 1 → 12 steps. Layout breathes — desktop content uses 24–32 px gutters, cards 14–22 px padding.

**Backgrounds.** Solid warm neutrals, never gradients on app chrome. The tree canvas uses a subtle dotted texture (`radial-gradient` pattern with `--primary-40` at ~10% opacity) — paper with a faint warp.

**Animation.** Material 3 standard easings. Short = 150 ms (hovers), medium = 240 ms (state changes), long = 400 ms (sheet/drawer). No bounces. No spring overshoot. Easings: `cubic-bezier(0.2, 0, 0, 1)`.

**Hover.** Subtle warm-gray fill (`--neutral-94`) on icon buttons and list rows. Tonal/filled buttons darken one step. Cards lift one elevation step (`--elev-1` → `--elev-2`).

**Press.** Filled buttons go to `--primary-30`. No scale transform.

**Borders.** Hairlines at 1 px, derived from black-at-low-alpha (`rgba(26,26,23,0.08)` for `--border-1`). Never colored borders except on selection/focus.

**Shadows.** Soft, slightly warm, two-layer (close + diffuse). Five elevation levels (`--elev-1`…`--elev-5`). Cards stay at elev-1 or 2; dialogs at 4; drawers at 5.

**Radii.** 4 → 32 px scale plus pill. Cards 12–16 px. Buttons are pill (`999px`). Dialogs 24 px. Inputs 10 px.

**Cards.** Warm-white paper (`--neutral-99`), 1 px hairline border, `--elev-1` shadow, 12–16 px radius. The selected/focused card adds a 2 px amber outline plus a 4 px amber halo.

**Blur / transparency.** Used sparingly — only on the dialog scrim (2 px blur, dark warm tint).

**Imagery.** When present, use warm-toned, slightly desaturated photography. Media tiles in the drawer use tonal placeholder gradients (primary, amber, slate) — never gray rectangles.

**Fixed elements.** Topbar, sidebar, drawer, and FAB are fixed. Body scrolls.

---

## Iconography

Rootline uses **Material Symbols Rounded** from Google Fonts CDN.

- Style: rounded, weight 400, grade 0, optical size 24.
- Outlined by default; **filled** variant for active/selected nav items only.
- Loaded once from CDN; no local icon font shipped.
- No emoji anywhere in the product.
- No PNG icons — everything is the variable font.

**Common icons used across the app**

| Concept | Glyph |
| --- | --- |
| Tree / overview | `park` (filled when active) |
| Family unit | `family_restroom` |
| Person, add | `person_add` |
| Birth | `cake` |
| Marriage | `favorite` |
| Baptism / church event | `church` |
| Death | `history_edu` |
| Place / migration | `map`, `location_on` |
| Sources / documents | `collections_bookmark` |
| Timeline | `timeline` |
| Collaborators | `groups` |
| Matches / discovery | `auto_awesome` |
| Activity | `notifications` |

The logo's mark also uses iconographic vocabulary: a four-node pedigree with one amber node — the *living branch*.

---

## Substitutions to confirm

- **Fonts:** Instrument Serif + DM Sans + JetBrains Mono are loaded from Google Fonts. Replace with brand‑licensed fonts if you have them.
- **Logo:** the mark and wordmark were drawn by the agent — replace with an official logo when available.
- **Imagery:** no real photography included. Drawer media uses tonal gradient placeholders.

---

## Quick start

```html
<link rel="stylesheet" href="colors_and_type.css"/>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,300..700,0..1,-25..200"/>
```

Then use the tokens directly:

```css
.my-card {
  background: var(--surface);
  border: 1px solid var(--border-1);
  border-radius: var(--radius-md);
  box-shadow: var(--elev-1);
  padding: var(--space-5);
}
```
