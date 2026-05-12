---
name: rootline-design
description: Use this skill to generate well-branded interfaces and assets for Rootline, either for production or throwaway prototypes/mocks/etc. Contains essential design guidelines, colors, type, fonts, assets, and UI kit components for prototyping.
user-invocable: true
---

Read the README.md file within this skill, and explore the other available files.

If creating visual artifacts (slides, mocks, throwaway prototypes, etc), copy assets out and create static HTML files for the user to view. If working on production code, you can copy assets and read the rules here to become an expert in designing with this brand.

If the user invokes this skill without any other guidance, ask them what they want to build or design, ask some questions, and act as an expert designer who outputs HTML artifacts _or_ production code, depending on the need.

## Quick map
- `README.md` — brand voice, visual foundations, iconography, content rules
- `colors_and_type.css` — all design tokens (CSS vars). Always link this.
- `assets/` — logo (wordmark + mark)
- `preview/` — small reference cards showing each token / component in isolation
- `ui_kits/web/` — desktop tree-management app components (React/JSX)
- `ui_kits/mobile/` — iOS companion app components (React/JSX)

## Defaults
- Light mode unless asked. Add `class="dark"` on `<html>` for dark.
- Material Symbols Rounded via Google Fonts CDN. No emoji.
- Sentence case. No exclamation marks. Voice: "we / your".
- Cards: `--neutral-99` paper on `--neutral-96` background, hairline border, `--elev-1`, 12–16 px radius.
- Primary green for actions; amber only as accent/highlight.
