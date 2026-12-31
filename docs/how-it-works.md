# How Rootline keeps your archive

The ideas behind the app, and where your data lives.

## Principles

- **You own the data, in plain text.** Every person, source, place, attachment record, to-do and saved view is one Markdown file with YAML front matter, in a git repository you control. The app's SQLite index is a cache: it can always be rebuilt from the files.
- **Stable ids.** Every entity has a ULID-based id (`P-…` for a person, `S-…` for a source, and so on) that never changes, so links survive edits, merges and moves.
- **A GEDCOM 7 superset.** The schema covers what GEDCOM 7 does, plus evidence, artifacts and attachments. GEDCOM files can be imported and round-tripped, and the spec (`packages/schema/spec/SPEC.md`) is complete enough to re-implement the app from.
- **Every claim is sourced: by people and AI alike.** An AI is a peer researcher held to the same discipline as a human. Facts link to evidence, evidence links to sources, and an AI's work carries its provenance (model, version, prompt template).
- **Nothing changes behind your back.** AI changes arrive as **proposals** (staged writes) that you, or an agent you allow, approve or reject, one at a time or as a whole batch. Each decision is a git commit; decided proposals leave `staging/` but stay readable from history.
- **Binaries outside git.** Attachments live in a content-addressed blob store (keyed by SHA-256, written once, never changed), so the data repo stays small and fast. The app keeps a local cache and an offline upload queue.
- **Everything is checkable.** Migrations, backups and restores verify their own results (checksums, index rebuilds, read-backs) before they report success, and their reports hold counts, not your data.

## Repositories

| Repository | What it holds |
|---|---|
| this repo (`ancestry-manager`) | the application code; never holds user data |
| your data repo (for example `my-family-tree-data`) | your entity files, in their own private git repository |
| your blob store (R2 bucket, S3 bucket or folder) | the attachment binaries, keyed by SHA-256 |

Layout of a data repo:

```
people/<b>/P-<id>.md            one file per person (<b> = hash bucket: the id's last character)
sources/<b>/S-<id>.md           sources
places/<b>/…  artifacts/<b>/…  todos/<b>/…  saved-views/<b>/…
attachment-records/<b>/…        one record per attachment: sha256, size, kind, storage (blob or git)
attachments/text/…              text attachments, kept in git
staging/<batch>/…               open proposals only
.ancestry-manager-state/        local, gitignored: index.db, thumbnails, locks, MCP token
```
