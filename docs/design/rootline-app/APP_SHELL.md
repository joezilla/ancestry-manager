# App shell: header and navigation

Reference implementation: `ui_kits/web/app.html` with `AppShell.jsx` and `shell.css`. It hosts the tree
explorer (`TREE_VIEW_V4_SPEC.md`) and the source library (`SOURCES_SPEC.md`) as screens.

## Layout

- **One header, 60 px**, on every screen:
  - the Rootline logo, then the current tree ("Family research", a switcher for researchers with
    several trees);
  - the section tabs: Tree, Sources, Timeline, Places, Collaborators;
  - global search;
  - share, notifications and the user.
- **No app-wide sidebar.** The left column belongs to the screen: saved views on Tree, the library on Sources.
  Quick filters and recent people from the old kit sidebar move into the screens where they apply.
- **A screen toolbar, 52 px,** sits under the header for that screen's own actions: the saved-view title,
  "Update view" and "Save as new" on Tree; the active search, spelling variants and the scans folder on Sources.

## Navigation

- Sections are tabs with plain hash routes (`#tree`, `#sources`, `#timeline`, `#places`, `#collaborators`),
  so they can be bookmarked and sent.
- Screens stay mounted once visited, so switching tabs keeps your place: the tree's view and scroll, the open
  scan, a search in progress.
- Keyboard: ← and → move between tabs when a tab has focus. ⌘K or Ctrl+K focuses search.

## Global search

One box for the whole app. Up to five people match by name, maiden name, birth year or place, and picking
one opens Tree centered on them. A last option, "Search source readings for …", opens Sources with that
search, spelling variants included. Arrow keys move through the options, and Enter picks.

The screens take these requests as props (`jumpRequest` and `searchRequest`, each with a changing `n`),
so the shell doesn't reach into their state.

## Screens inside the shell

Both screens accept `embedded`: they drop their own logo and search, keep their toolbar, and fill the
shell's body instead of the window. Opened on their own (`tree-v4.html`, `sources.html`), they behave as before.
