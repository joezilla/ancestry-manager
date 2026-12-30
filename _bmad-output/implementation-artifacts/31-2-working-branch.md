# Story 31.2: Working branch

Status: review

<!-- Owner request 2026-12-30; plan approved the same day. Branch feature/working-branch; nothing committed until the owner has tested locally. -->

## Story

As the owner,
I want to choose in Settings which branch of the data repo the app works on,
so that testing and experiments stay apart from my research on main and can be thrown away.

## Acceptance Criteria

1. Settings → Working branch lists the local branches (with how far each is ahead of / behind main), switches between them at once, and creates a new branch from main.
2. "Discard changes on this branch" resets the current branch to match main after a confirmation; main is never reset; the old tip stays reachable as `refs/discarded/<branch>/<time>`.
3. After a switch or discard every page shows the branch's records: the index is refreshed for the files that differ (proposals included) and open pages refetch.
4. Switching is refused while the data repo has uncommitted changes or an AI batch is open.
5. A header badge and a banner show a non-main branch; `/api/health` and About report the branch.
6. Branches stay local; the Docker server keeps working on main (routes answer 409 there; the card hides).
7. Blob clean-up deletes only on main.
8. Local start catches the index up when HEAD moved while the app was stopped.

## Tasks / Subtasks

- [x] T1. Core `git/branches.ts`: branchStatus, switchBranch, resetBranchToMain, catchUpLocalIndex, notOnMainReason (+ tests).
- [x] T2. Server: `/api/branches`, `/switch`, `/reset` (owner, local mode only); health `branch`; local start catch-up; blob GC guard (route and CLI); MCP instructions line (+ tests).
- [x] T3. Web: Settings → Working branch card, header badge, page banner, About row (+ tests).
- [x] T4. Docs: running-natively.md "Working on a branch"; epics.md Story 31.2.
- [x] T5. Owner tested locally (2026-12-30); committed and opened as a pull request into dev.
