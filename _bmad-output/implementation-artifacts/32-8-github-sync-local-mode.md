# Story 32.8: Sync with GitHub from the app (local mode)

Status: review

## Story

As the archive's owner working on my Mac,
I want to get the changes made on my other copies (the server Claude writes through) and send mine, from inside the app,
so that I never run `git pull` behind the app's back, and the Storage maintenance page never mistakes newer records' files for unused ones.

## Acceptance Criteria

1. `POST /api/sync` runs a full sync in local mode: fetch, fast-forward or merge commit (never a rebase), push; under the repo write lock; the index is refreshed for the changed files. A conflict is aborted (nothing lost); off main, uncommitted edits, a rewritten remote, no remote, offline and refused keys each give a plain message. One sync at a time (409). In server mode the scheduler runs it.
2. `GET /api/sync/status` says where this copy stands (remote, branch, ahead, behind, last check, last sync); `?check=true` asks GitHub first. Both need capability `settings` and are in the permission table and the local-mode route list.
3. Settings → GitHub sync (local mode): the standing in one sentence, "Sync with GitHub", the outcome in words. Hidden in server mode (Settings → Server has it).
4. When GitHub has changes this copy hasn't got, the avatar shows a dot (its label says how many) and the menu offers "Get latest from GitHub · N new", opening the Settings panel. Checked every five minutes while the app is open.
5. Storage maintenance: a notice under "Free up space" says whether this copy is up to date with GitHub; when it isn't (or GitHub couldn't be checked) it says to sync first, with the button, and Delete stays off while it isn't level.
6. The core sync's messages read right in both modes ("this copy", "sync again").

## Tasks / Subtasks

- [x] Server: `routes/data-sync.ts`, registered; permissions; route fixture; core messages (AC 1, 2, 6)
- [x] Web: `api/data-sync.ts`, `GitHubSyncPanel`, `useSyncCue` + avatar dot and menu item, maintenance notice (AC 3–5)
- [x] Tests: server routes against a bare remote (pull, push, off main, no remote); panel; shell cue; maintenance notice

## Dev Agent Record

### Completion Notes

- Found while testing 32.7: the owner's Mac copy was 422 commits behind GitHub (letters added through the server), so 434 attached files looked unused.
- Fetching for the status only updates remote-tracking refs; the working tree changes only on "Sync with GitHub".

### File List

- packages/server/src/routes/data-sync.ts (new), data-sync.test.ts (new), app.ts, auth/permissions.ts, auth/local-mode-routes.txt
- packages/core/src/git/sync.ts (messages)
- packages/web/src/api/data-sync.ts (new), features/settings/GitHubSyncPanel.tsx (new), GitHubSyncPanel.test.tsx (new), routes/settings.tsx
- packages/web/src/shell/useSyncCue.ts (new), RootlineShell.tsx, RootlineShell.test.tsx, shell-app.css
- packages/web/src/features/maintenance/FreeUpSpace.tsx, MaintenancePage.tsx, MaintenancePage.test.tsx

## Change Log

- 2026-12-30: built; not committed (owner tests first).
