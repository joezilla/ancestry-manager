# Story 31.1: Collections and person roles on sources

Status: review

<!-- Owner request 2026-12-29; design approved the same day with the recommended answers (document_date field, Documents tab, unique sibling titles). Branch feature/collections; nothing committed until the owner has tested locally. -->

## Story

As the owner,
I want to group sources into nested collections and record who wrote, received or is mentioned in each document,
so that about 430 family letters (1898–1982) can be read in date order and found per person.

## Acceptance Criteria

1. **Collections.**
   - A collection has a title and a description, and can hold sub-collections.
   - Its page lists its sources by document date (undated last), with filters by person (optionally one role) and by year, and a switch to include sub-collections.
   - Adding or removing a source never changes, deletes or re-uploads it.
2. **Person roles on a source.**
   - Roles: writer, recipient, mentioned; several people per role; one person may hold several roles.
   - Shown on the source page, and on the person page's Documents tab with the role.
   - Existing evidence and its links are unchanged.
3. **MCP tools.**
   - Create, read, list and update a collection; add and remove sources and sub-collections; set, read and remove people and roles on a source.
   - Writes behave like the existing ones: provenance, staging and review, `_batch_id` batches. Re-running never duplicates.
4. **Data.**
   - Existing data stays intact: no file migration, no schema_version bump; untouched sources gain no keys.
   - The index database is backed up before the one-time fill of the new tables.
   - Existing sources stay private; new collections are private.
5. **Tests**, including for the MCP tools.

## Tasks / Subtasks

- [x] T1. Schema: `collection.schema.json`; Source `document_date`, `people[]` (no defaults); base id pattern and type enum; SPEC §3, §15.
- [x] T2. Core: `CL-` ids, `collections/` folder, validator; index tables `collection_tree`, `collection_sources`, `source_people`, `source_dates`, `index_meta`; upsert, delete, rebuild; read helpers; one-time backfill with an `index.db` copy first.
- [x] T3. Server operations: `create_collection`, `update_collection`, `update_collection_items`, `update_source_people`; `update_source_metadata` gains `document_date`; an optional `existing` hook on operations (answers `unchanged`, `exists`, `already_proposed` instead of staging; a pending agent proposal never blocks the user's direct edit).
- [x] T4. Server reads: `/api/collections`, `/api/collections/:id`, `/api/source_people/:id`, `/api/person_documents/:id`; MCP `list_collections`, `get_collection`, `get_source_people`; permissions; MCP server instructions.
- [x] T5. Web: Sources → Collections (tree, page, filters, add/remove, create/edit); source page "People and collections" panel; person page Documents tab; links and live updates for `CL-`.
- [x] T6. Tests: core index (8), server and MCP through a real MCP client (11), web (7); pinned tool/route lists updated (59 MCP tools).
- [x] T7. Checked in a browser against a throwaway server with invented data; backup of the live index taken (`~/ancestry-backups/`).
- [x] T8a. Owner's first test round (2026-12-30), fixed on the same branch:
  - artifact pages failed: `get_entity`/`get_backlinks` rejected `AR-` ids (the pattern predated the A- → AR- rename);
  - PDFs in R2 returned 500 after the restart: the blob store keys in `.env` were not loaded; `run.sh` now loads `.env` (or `ANCESTRY_ENV_FILE`);
  - a PDF-only source showed "no image attached": its first PDF now takes the main viewer and is not repeated in the side column;
  - dark mode (light, dark or system; user menu toggle; `html.dark` palette mirror in `src/theme/dark.css`, incl. tree pills and avatar initials);
  - build info: version (git describe), commit and build time stamped at build (`tools/build-info.mjs`) into the web bundle and `dist/build-info.json`; shown in About Rootline (user menu) and `/api/health`; CI and the Dockerfile pass them in;
  - delete photos, albums (photos move to the parent album, or optionally deleted) and collections (sources stay); web only, one commit each;
  - CLAUDE.md rewritten for the codebase as it is.
- [ ] T8. Owner tests locally; then commit, merge into dev, push.

## Dev Notes

- Visibility is stored but not enforced in the app today (any signed-in user can read every source); enforcing it is separate work.
- `update_source_metadata` now accepts `direct_execute` from the web app (used by the document-date editor); without it, edits stage as before.
- The person page's Evidence tab, backlinks and the source evidence list are untouched; roles live only in `source_people`.
