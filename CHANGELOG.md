# Changelog

What changed for the people using Otlet (called Rootline and ancestry-manager before the rename). Technical detail is in the stories under `_bmad-output/implementation-artifacts/` and in git history.

## Unreleased

### Rootline is now Otlet
- **The app is called Otlet** everywhere: the app, the tab title, About, the MCP server (which now reports the app's real version), GEDCOM exports and the docs. Your archive, backups, tokens and sign-ins don't change, and nobody is signed out.
- **Image and repo:** `ghcr.io/joezilla/otlet` and `github.com/joezilla/otlet`. The image is also published under the old name `ghcr.io/joezilla/ancestry-manager` with this release and the next one; it stops with the release after next, which will say so here.
- **Settings:** environment variables are `OTLET_*` (were `ANCESTRY_*`), the settings file is `.otlet.toml` and the state folder `.otlet-state/`. The old names keep working for one release with a warning in the log, and the state folder is renamed on the first start; an older version started on the same data repo afterwards refuses to start instead of starting empty (going back is described on the moving page). Details and the full list: [moving to Otlet](docs/operating/moving-to-otlet.md).
- **Unraid:** the template is now `docker/unraid/otlet.xml`; the old one points to it.

### Claude plugin
- **One install connects Claude Code to your archive:** `/plugin marketplace add joezilla/otlet`, then `/plugin install otlet@otlet`, and enter your server's address and MCP token (kept in your system keychain). The plugin adds the `otlet-research` skill, so Claude works as a research peer: evidence before conclusions, careful surety, provenance and request ids on every write, batches, to-dos instead of guesses, and approving only when you ask. Setup, tokens and moving over from an MCP server you added by hand: [the plugin guide](docs/operating/claude-plugin.md).

### Big imports stay fast
- **Uploads answer at once** with file storage (R2): a file is stored on the server and usable right away (it opens, gets its thumbnail and can be attached), and is sent to R2 in the background, two at a time by default (`OTLET_BLOB_UPLOAD_CONCURRENCY`). Thumbnails of files still on their way are drawn on the server, so browsing stays fast during an import. The MCP answer says `blob_state: "queued"` until R2 has the file.
- **The header chip** says "Sending N files to storage" while this happens, "N files waiting: storage unreachable" when R2 can't be reached, "N files waiting to retry" while every waiting file is between tries, and "N uploads stuck" when R2 keeps refusing a file; Storage maintenance shows the queue and lists stuck files by name. A file that times out no longer holds up the others.
- **A full disk** is now a clear answer ("This server's disk is full; nothing was stored.") instead of a failed upload; new uploads stop while less than 2 GiB would be left (`OTLET_BLOB_OUTBOX_MIN_FREE_BYTES`).
- **Backups** (`backup:export --with-blobs`) include files still waiting to go to R2, and refuse (instead of leaving them out) when the upload queue folder can't be read: run the export with the server's `OTLET_STATE_DIR`. A setup whose server never ran can add `--allow-missing-queue`.
- **Network and FUSE shares** (Unraid user shares, some SMB, NFS and virtiofs mounts) that can't report their free space no longer refuse every upload as "disk full".

## 2.1.0 (2026-12-31)

### Albums, redesigned
- **A side panel** with your library (all albums, all photos, photos that need a date) and your albums. Albums with albums inside open in the panel, with a way back. Drag an album onto another to move it. Hide the panel with the button beside the title.
- **Album covers** show three photos; **photos** sit in a justified wall in their own shapes.
- **Filter** any view by period (tap the decades or type the years), people, place, and what still needs work. The filter stays on as you move between albums and is part of the link.
- **Phones:** the title opens your albums as a sheet, albums inside show as chips under the title, and New album / Add photos is one round button at the bottom right.

### Sources, redesigned
- **The Sources tab opens Collections.** The sub-menu is now Collections, Artifacts, All Sources.
- **A side panel** like the albums one: all collections, all sources, sources that need a transcript or a date, and your collections.
- **Every top-level collection is its own box**, with its dates, how many sources and sub-collections, and its sub-collections as tiles inside (in date order; past six, "Show more"). A collection without sub-collections shows its description right in the box.
- **Descriptions write themselves** when a collection has none: "Letters and 23 postcards, mostly Maria Hoff and Karl Brandt."
- **A collection lists its sources by year**, with a line of each transcription. Tap one to **read it in place**: its text, the people on it (link more), its files, and Earlier / Later through what is in view.
- **Filter** by period, people, kind, files and what still needs work.
- **Phones:** the same sheet, chips and round button as Albums; the reader has Earlier and Later at the bottom.

### Dates
- **One style for every date**, however it was written: "1891-12-10" reads "10 Dec 1891", "15 FEB 1981" reads "15 Feb 1981", "abt 1900" reads "circa 1900". Stored text is never changed.

## 2.0.2 (2026-12-30)

### Tree
- **iPad and phones: the zoom, center and tidy buttons are back.** The app now fits the part of the screen the browser actually shows, so nothing sits under Safari's toolbars.
- **Hide the saved-views column** with the new button at the left of the tree's top bar. The choice is remembered on each device.
- **Hiding relatives works on touch screens.** The pills that fold away parents, children, siblings or partners already on screen used to appear only when the mouse hovered over a card. They now always show on touch screens, and with a mouse also on the selected card.

## 2.0.1 (2026-12-30)

### Storage maintenance, reworked
- **Overview first.** The page opens with one answer: "All files are stored and intact", or how many need attention, with the key figures under it.
- **Problems you can fix.** Each problem names the file and the records that use it, says what's wrong in plain words, and offers the fix: upload the file again, check the stored copy, or open the record.
- **Look before you delete.** Every unused file shows its last name, what it was last attached to, and a preview. You can view it, download it, or reattach it to a person, source or artifact. Only the files you tick are deleted.
- **Files uploaded more than once** are listed with the records involved.
- **Attachments have names.** Lists show an attachment's file name instead of "Unknown attachment".

### GitHub sync on your own computer
- **Settings → GitHub sync** gets the changes made on your other copies (such as the server Claude works through) and sends this copy's, the same sync the server runs. A conflict stops it without losing anything.
- When GitHub has new changes, the avatar shows a dot and its menu offers **Get latest from GitHub**.
- Storage maintenance asks you to sync before deleting: until this copy is up to date, files used by records made elsewhere look unused, so Delete stays off.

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
