# Changelog

What changed for the people using Otlet (called Rootline and ancestry-manager before the rename). Technical detail is in the stories under `_bmad-output/implementation-artifacts/` and in git history.

## 3.0.1 (2027-01-02)

Otlet now comes with a plugin for Claude: one install connects Claude Code, and the Code tab of Claude Desktop, to your archive, with six skills that teach Claude how to research in it. Claude Desktop's chat and claude.ai connect through a custom connector, and the skills can be uploaded there. Settings shows the install lines, ready to copy, and a *Connect* button that looks for a sign-in Otlet doesn't have now gets a clear answer instead of a web page.

> **Before you upgrade:** nothing to do. An installed plugin updates through its marketplace like any Claude Code plugin (`claude plugin marketplace update otlet`, then `claude plugin update otlet@otlet`). The plugin works with Otlet 3.0.0 too; 3.0.1 adds the clearer answer to *Connect*.

### Claude plugin
- **One install connects Claude Code to your archive:** `/plugin marketplace add joezilla/otlet`, then `/plugin install otlet@otlet`, and enter your server's address and MCP token (kept in the macOS keychain, otherwise in Claude Code's credentials file). The plugin adds six skills, led by `otlet-research`, the research method that makes Claude a research peer: evidence before conclusions, careful surety, provenance and request ids on every write, batches, to-dos instead of guesses, and approving only when you ask. The other five are below. Needs Otlet 3.0.0 or later. Setup, tokens and moving over from an MCP server you added by hand: [the plugin guide](docs/operating/claude-plugin.md).
- **Skills for documents, photos and collections:** `document-to-evidence` takes a scan or PDF from upload to a transcription and translation on the file, a source, evidence and a citation on the fact, in the order Otlet accepts (the file and source are approved before what it says). `photos-and-collections` transcribes the backs of photos, tags the people and links the photo to their facts, adds photos and arranges albums, builds collections of letters, and records a document's date and who wrote, received or is mentioned in it. Claude sees only the images and PDFs you give it, and big scans are best uploaded in the app first.
- **Skills for a healthy tree:** `person-review` checks one person fact by fact (unsourced facts, scans and evidence not on their fact, duplicate or empty facts, date conflicts, broken links) and opens to-dos for missing birth, marriage and death records; `tree-maintenance` works through the quality list across the tree, including likely duplicates and what can be deleted; `branches-and-review` keeps experiments on a branch and handles the review queue, approving or merging only when you ask.
- **Otlet shows the plugin install lines:** *Settings → MCP over HTTP* (the owner) and *Settings → Personal tokens* (everyone who signs in) offer the two `/plugin` lines and your server's address, each with its own copy button; the MCP panel keeps the command for adding the server by hand. The plugin asks for the token itself, so these lines never show it.
- **Claude Desktop and claude.ai:** the guide now covers Desktop's Code tab (it shares Claude Code's plugins; set the address and token in the plugin's options and don't press *Connect*), Desktop's chat (a custom connector or a local bridge) and claude.ai (a custom connector with your token at a public HTTPS address, plus the skills from your Claude account's plugins page or as uploads). `pnpm plugin:skill-zips` packages each skill, and the whole plugin, as zips ready to upload, and checks the names and descriptions against the upload rules. The Claude Desktop configuration in *Settings → MCP over HTTP* now uses `mcp-remote@latest` with `--no-oauth`, and `--allow-http` only for an address on this computer. Steps: [the plugin guide](docs/operating/claude-plugin.md).
- **No more web page for OAuth lookups:** MCP clients that look for an OAuth sign-in (Claude Desktop's *Connect* button) got the web app's page back and failed with "JSON Parse error". Otlet has no OAuth sign-in; it now answers those lookups (`/.well-known/…`, and `/authorize`, `/token`, `/register`) with a JSON "not found" in every mode, with or without sign-in. Tried with the MCP SDK's own client: its sign-in attempt now ends with "Otlet has no OAuth sign-in. Give the client your Otlet token instead: …". Not yet retried in Desktop itself; the fix there remains to enter the token in the plugin's options instead of pressing Connect.

## 3.0.0 (2027-01-02)

A major version: the app has a new name (image, settings and folder names change), and it upgrades its state folder in a way 2.x can't read.

> **Before you upgrade**
> - **Back up the state folder first** (`state/` in Docker and on Unraid, which holds `auth.db`; `.ancestry-manager-state/` in the data repo on your own computer).
> - **There is no going back without that backup.** On its first start 3.0.0 upgrades the user database (`auth.db`, with accounts) and renames `.ancestry-manager-state/` to `.otlet-state/`. After that, a 2.x version refuses to start on it instead of starting empty. To go back, stop 3.0.0, restore the backup and start the older version.
> - **Nothing has to be renamed today.** `ANCESTRY_*` environment variables and `.ancestry-manager.toml` are still read in this release, with a warning in the log for each; rename them when convenient. The old state folder is renamed for you.
> - **Both image names work.** The image is published as `ghcr.io/joezilla/otlet` and, for this release and the next, also as `ghcr.io/joezilla/ancestry-manager`.
> - Step by step, including going back: [moving to Otlet](docs/operating/moving-to-otlet.md).

### Rootline is now Otlet
- **The app is called Otlet** everywhere: the app, the tab title, About, the MCP server (which now reports the app's real version), GEDCOM exports and the docs. Your archive, backups, tokens and sign-ins don't change, and nobody is signed out.
- **Image and repo:** `ghcr.io/joezilla/otlet` and `github.com/joezilla/otlet`. The image is also published under the old name `ghcr.io/joezilla/ancestry-manager` with this release and the next one; it stops with the release after next, which will say so here.
- **Settings:** environment variables are `OTLET_*` (were `ANCESTRY_*`), the settings file is `.otlet.toml` and the state folder `.otlet-state/`. The old names keep working for one release with a warning in the log, and the state folder is renamed on the first start; an older version started on the same data repo afterwards refuses to start instead of starting empty (going back is described on the moving page). Details and the full list: [moving to Otlet](docs/operating/moving-to-otlet.md).
- **Unraid:** the template is now `docker/unraid/otlet.xml`; the old one points to it.

### Big imports stay fast
- **Uploads answer at once** with file storage (R2): a file is stored on the server and usable right away (it opens, gets its thumbnail and can be attached), and is sent to R2 in the background, two at a time by default (`OTLET_BLOB_UPLOAD_CONCURRENCY`). Thumbnails of files still on their way are drawn on the server, so browsing stays fast during an import. The MCP answer says `blob_state: "queued"` until R2 has the file.
- **The header chip** says "Sending N files to storage" while this happens, "N files waiting: storage unreachable" when R2 can't be reached, "N files waiting to retry" while every waiting file is between tries, and "N uploads stuck" when R2 keeps refusing a file; Storage maintenance shows the queue and lists stuck files by name. A file that times out no longer holds up the others.
- **A full disk** is now a clear answer ("This server's disk is full; nothing was stored.") instead of a failed upload; new uploads stop while less than 2 GiB would be left (`OTLET_BLOB_OUTBOX_MIN_FREE_BYTES`).
- **Backups** (`backup:export --with-blobs`) include files still waiting to go to R2, and refuse (instead of leaving them out) when the upload queue folder can't be read: run the export with the server's `OTLET_STATE_DIR`. A setup whose server never ran can add `--allow-missing-queue`.
- **Network and FUSE shares** (Unraid user shares, some SMB, NFS and virtiofs mounts) that can't report their free space no longer refuse every upload as "disk full".

### Branches: try things without touching your research
- **Branches open beside main.** Main stays your research; any other branch opens next to it, and each browser tab views one branch, chosen in the branch switcher (now on servers too, not only on your own computer). The address shows `?branch=`, so a link opens on the same branch. A banner on every page says which branch you are on, and *Back to main* returns.
- **Snapshots** keep a named, unchangeable point of main ("Before the census import"). *Branches and snapshots* lists them; open one to look at the archive as it was then (read only), or compare a record with it. Agents can take one too.
- **Hypotheses** try an alternative ("Anna's father is the Bremen Hartmut") on their own branch. *Compare a person* shows them on main and on the hypothesis side by side. *Promote into main* merges it; *Abandon* closes it and keeps your reason.
- **Workspaces** (with accounts): turn on *Workspace* for an editor in *Users and activity*, and their changes go to their own branch, which you review and merge. Main is read only for them.
- **Agents work on their own branch** for big jobs such as an import. Their writes there apply at once, each with its provenance, instead of hundreds of proposals; when done they ask for a review. On main, agent writes still wait in the review queue as before.
- **Review a branch like a proposal.** Branches waiting for review appear in the review queue with what they changed, record by record and field by field. Approve or reject each record (or all), where main changed the same field, keep main's value, take the branch's or (for text) write your own, and give your reason. The merge is one commit on main that records every decision; it can be undone per record or as a whole.
- **Update from main** brings main's newer changes into a branch. **Discard** throws a branch away but keeps its last state as a tag, so it can be brought back.
- **Backed up to GitHub:** every sync also sends branches, snapshots and the kept states of merged and discarded branches. File clean-up keeps every file a branch or snapshot still uses.

### See what a branch changed
- **The banner counts it:** "12 records changed here: 3 new, 8 changed, 1 deleted." Each count links to that list in History.
- **Markers where you look:** new and changed records carry a green *New* or blue *Changed* mark in source, artifact and people lists, on the photo wall, in search and on record pages. In the tree, a new person has a dashed outline and a changed one a solid outline. A new record's page says "Only on this branch. It reaches main when the branch is merged."; a changed one offers *See what changed*.
- **"Changed on this branch"** in the Sources and Albums side panels lists only what the branch touched, with the records it deleted at the end. Albums and collections say how many new records they gained.
- **Deleted records have a page:** opening a record the branch deleted says so, with *Compare with main* and *Open it on main*, instead of "not found".
- **Show branch markers** in the avatar menu turns the marks off when nearly everything is new (the banner count and the Changed views stay). It is saved on the server for each person, together with dark mode, so both follow you to every device.
- On main and on snapshots nothing changes.

### Safer and faster
- **Local mode answers only itself.** Without sign-in, the server now refuses requests addressed to another name or sent from another website (DNS rebinding, cross-site uploads, framing). Open the app at `http://localhost:3000`; to use another name for this machine, list it in `MCP_ALLOWED_HOSTS`.
- **Tokens:** a token that can write but not approve now has its direct changes to main staged for review, like its MCP writes. Tokens that can approve may still change main directly; the tokens page says which is which.
- **Logs and error messages keep your data out:** request logs no longer record query strings, server errors answer a generic message, and git errors are cleaned before they are logged.
- **Fewer ways to lose a change:** editing a proposal is committed like every other write, and races between sync, *Update from main* and discarding a branch are closed.
- **PDF text survives an index rebuild**, so search still finds words in PDFs afterwards.
- **Quicker:** the first page load downloads about 60 % less (screens and the PDF viewer load when needed). A sync after your own edits no longer re-indexes them, the branch list asks git fewer questions, and storage clean-up reads much less.
- **New artifacts get `AR-` ids.** Older `A-` ids stay valid for good; `pnpm artifacts:prefix-check` counts both.
- **Docker image:** includes `ffprobe`, so audio and video uploads get their duration, codec and size. Known security advisories in dependencies are cleared.
- **Docs:** the operating guides and architecture describe what was built.

### Smaller fixes
- **Storage maintenance** no longer lists a file as unused while a branch still uses it.
- **The tree** keeps the centred person in the middle when the bar above it grows (as the branch list and change count load).
- **Menus** use the app's normal text size, like the header tabs.
- **Unraid** shows the app's icon (a PNG; Unraid can't show SVG icons).
- **README:** says what GEDCOM support really is (export GEDCOM 7; import GEDCOM 5.5.1 from the command line).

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
