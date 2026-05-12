# Rootline — Web UI Kit

The primary product: a desktop-first family tree management application. Material Design 3 inspired.

## Files

- `index.html` — interactive prototype showing the main app shell with tree canvas, sidebar, person detail drawer, search, and a working "add person" flow.
- `App.jsx` — root component with screen state (tree view, person detail, search)
- `Topbar.jsx` — global top navigation (logo, search, account)
- `Sidebar.jsx` — left rail with views (Tree, Timeline, Places, Sources, Collaborators)
- `TreeCanvas.jsx` — the pedigree tree visualization with pan/zoom-ish layout
- `PersonNode.jsx` — single tree node card
- `PersonDrawer.jsx` — right-side panel with vitals, sources, relationships
- `AddPersonDialog.jsx` — modal for adding a new relative
- `Primitives.jsx` — `<Button>`, `<IconButton>`, `<Chip>`, `<Avatar>`, `<TextField>`, `<Switch>`, `<Badge>` — pulled from the design tokens

## Interactions
- Click a person → opens the detail drawer
- Click "Add person" FAB → opens add-person dialog with relationship selector
- Submit add-person → new node appears in tree, success toast
- Sidebar items switch the main view label (decorative beyond the tree)

## Design vocabulary
- Surfaces: warm cream (`--neutral-96`) app bg, raised paper (`--neutral-99`) for tree canvas and drawers, with `--elev-1`/`--elev-2` shadows
- Type: Instrument Serif for headline display moments, DM Sans for everything else
- Color: forest green `--primary-40` for primary actions and selected branches; amber `--secondary-60` for the focused/highlighted person; warm grays for everything else
- No emoji. Icons are Material Symbols Rounded.
