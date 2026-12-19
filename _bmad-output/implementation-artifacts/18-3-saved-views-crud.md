# Story 18.3: Saved Views CRUD

Status: review

## Story

**As** the user, **I want** to save, update, list and delete tree views, **so that** a research thread can be stopped and resumed.

## Context

Implemented directly from `docs/design/rootline-app/TREE_VIEW_V4_SPEC.md` at the user's request (2026-12-18), without the create-story pipeline; this file records what was built. Acceptance criteria: see `_bmad-output/planning-artifacts/epics.md` → Epic 18.

## Tasks / Subtasks

- [x] Operations module `packages/server/src/operations/saved-views.ts` (parse + execute create/update/delete, direct-execute, `kind: human` commits)
- [x] Routes `GET/POST /api/saved_views`, `PATCH/DELETE /api/saved_views/:id` (HTTP-only, not MCP)
- [x] Tests: saved-views.test.ts (11) — round trip with git commits, notes in body + searchable, 404s, validation

## Dev Notes

- Modelled on Smart Groups (Story 8.2). The list returns whole documents because the explorer needs every view's visible set for "N new since saved".
- Notes round-trip exactly (one trailing newline added on write, removed on read) so a just-saved view never shows "Edited".

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Completion Notes List

- Verification at completion (Node 24.24.0): full suite 2482 passed / 3 skipped, typecheck and build clean, lint at the pre-existing 98-problem baseline (no new problems), `pnpm audit` clean.

### File List

- packages/server/src/operations/saved-views.ts (new)
- packages/server/src/routes/saved-views.ts (new)
- packages/server/src/routes/saved-views.test.ts (new)
- packages/server/src/routes/register.ts
