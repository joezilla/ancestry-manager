# Changelog

What changed for the people using Rootline. Technical detail is in the stories under `_bmad-output/implementation-artifacts/` and in git history.

## 2.0.0 (2026-12-30)

Rootline 2.0 is a cleanup of the whole interface: tidier navigation, a Back button that does what you expect, names instead of IDs, and full support for phones. The rules behind it are written down in `docs/ui/ui-rules.md`, and the app now checks them automatically.

### Navigation
- The header has one place for each page. The avatar menu holds only your account, data tools, settings, dark mode and About. People, Sources, Collections, Artifacts and To-dos live under their sections. Inbox and the review queue (the bell) are in the header. Saved searches, categories and full search are in the search box.
- "Family research" became a **branch switcher**. It shows which branch of your archive you're working on (amber when it isn't `main`) and switches with one click.
- Buttons for things that don't exist yet are gone: Share, Print, More actions, Favorite, and the Places tab (until Places has its own page).
- **Working branch** (Settings): work on a branch of your archive, such as `dev`, to try things out, and throw its changes away again (reset to `main`).

### Pages
- **Tag matches are gone.** Person, source, artifact and place pages no longer list every record that merely shares a tag. Broad tags such as a migration tag matched thousands of records, which made pages slow and the lists useless. Direct links stay; browse by tag in Categories.
- **Source pages show a document's transcription** (and its translations) under the PDF.
- **Collections look like albums**: the same left column, with folders, expand and collapse, counts, and "New collection" at the bottom. The same heading and buttons too.
- **Sources' sub-navigation** is now Collections, Sources, Artifacts.
- **Person page:** the age uses the same type as the dates; disabled "coming soon" buttons removed.

### Back button and links
- Everything worth coming back to is in the address: tabs, filters, the tree's focus person, Quality views, and to-do and document filters. Reloading, bookmarking or sending a link keeps your place.
- Back returns to where you were: the previous person in the tree, the previous tab on a person's page, the detail you just approved. Refinements such as typing in a filter or stepping through photos don't fill your history.

### Names first, IDs one click away
- Records always show by name or title. The review queue reads "Change source details · Letter from Karl to Elise", not a technical name and a raw ID.
- A small tag icon next to a record's name shows its ID. One click copies it, ready to give to Claude.
- A record whose name isn't known reads "Unknown person" (or source, place…), never a bare ID.

### Phones
- Every page works from 360px wide, for reading and for editing.
- On narrow screens a menu button opens a drawer with every section, and search opens from an icon.
- The tree uses the whole screen. Saved views and notes open as a sheet from the bottom, and a person's quick view docks at the bottom.
- The review queue shows proposals as cards, with the approve/reject bar across the bottom. Lists show one line per record.

### Under the hood
- Lint enforces the checkable rules: links always carry a name, address-bar state goes through one helper, and icons are Material Symbols only.
- A real-browser check opens every page at phone, tablet and desktop width on each push.
- New `resolve_names` endpoint. Review-queue responses include the names of the records they change (also for AI agents over MCP).
