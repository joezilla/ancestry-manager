# Story 8.6: Full Markdown Rendering for Notes and Entity Bodies

Status: review

## Story

**As** the user, **I want** my notes and entity pages rendered as Markdown, **so that** formatting reads as written. Requested 2026-12-19 ("full markdown support here"), plus: the MCP connector description must state the support.

## Tasks / Subtasks

- [x] `ui/Markdown.tsx` + `ui/markdown.css`: react-markdown 10 + remark-gfm 4 + remark-breaks 4; remark plugin turning `[[type:ID[#EV][|alias]]]` into entity links (skips code); `entity:` URLs kept, all others through react-markdown's sanitizer; no raw HTML; external links `target=_blank rel=noopener noreferrer`; read-only task checkboxes; tokens-only styles
- [x] Notes tab: note cards render Markdown; editor gets Write / Preview and a syntax hint
- [x] `EntityBodyContent` (person, source, artifact, place pages): text segments render Markdown (citations now link here too), Smart Group embeds unchanged; leading importer `# title` dropped
- [x] Overview tab shows the body without `## Note (…)` sections (`stripNoteSections`)
- [x] MCP: `mcp-text-format.ts` (one statement of the rules) used in the server `instructions` (new: archive overview, staged writes + provenance, formatting) and on `create_note.body` / `create_artifact.description`
- [x] SPEC.md §3 body paragraph documents the rendering
- [x] Tests: `Markdown.test.tsx` (7), Notes tab (+3), EntityBodyContent (+3), `mcp-text-format.test.ts` (3)

## Dev Notes

- remark-breaks keeps notes written as plain text (single line breaks) looking as before.
- Notes are delimited by `## Note (` headers; a note line starting with that header would split the note (pre-existing parser rule) — stated in the MCP guidance.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- Full suite 2563 passed / 3 skipped; typecheck, build clean; lint at baseline; audit clean. Browser check not done (extension disconnected).

### File List

- packages/web/src/ui/Markdown.tsx (new), Markdown.test.tsx (new), markdown.css (new), index.ts
- packages/web/src/features/person/NotesTab.tsx, NotesTab.test.tsx, OverviewTab.tsx
- packages/web/src/features/entity-body/EntityBodyContent.tsx, EntityBodyContent.test.tsx
- packages/web/package.json, pnpm-lock.yaml
- packages/server/src/mcp-text-format.ts (new), mcp-text-format.test.ts (new), mcp.ts, operations/create-note.ts, operations/create-artifact.ts
- packages/schema/spec/SPEC.md
