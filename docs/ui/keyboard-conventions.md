# Keyboard Conventions

Dense list surfaces (Inbox, Review Queue) share a single keyboard contract via `useListKeyboard()` from `packages/web/src/ui/`.

## Bindings

| Key | Action |
|---|---|
| `j` | Next item (clamps at last) |
| `k` | Previous item (clamps at first) |
| `space` | Toggle expand on the focused item (calls `preventDefault` so the page doesn't scroll) |
| `a` | Approve |
| `r` | Reject |
| `t` | Tag |

## Rules

- **Inert in form-input contexts.** When the keydown target is an `<input>`, `<textarea>`, or any element under a `contenteditable` ancestor, the hook does NOT dispatch. The user typing `j` in a reasoning-note editor does not move row selection. Radio buttons and checkboxes are chosen, not typed in: letters still dispatch there, only space stays theirs (review 29.7). Keys pressed in a menu, listbox or popover are theirs (type-ahead); a page can also ask the hook to stay inert inside any dialog (`ignoreInDialogs`).
- **No modifier combinations.** Holding `Ctrl`/`Cmd`/`Alt`/`Shift` bypasses the hook so global shortcuts (`cmd-k` command palette in Epic 8) and OS shortcuts pass through.
- **Clean teardown.** Setting `enabled: false` or unmounting the consumer removes the document-level listener.

## Consumers

- **Story 6.3 — Inbox bulk tagging.** Inbox grid will adopt the hook to enable shift-click + `t` (tag) + `cmd-a` (select-all is handled at the page level, not by this hook).
- **Story 7.3 — Review Queue.** Review queue rows adopt the hook for j/k/a/r/space navigation; the spot-check modal (Story 7.5) reuses the same contract inside the modal.
- **Story 29.7 — Branch review** (`/review-queue/branch`). `j`/`k` move between the branch's records, `a`/`r` open the reasoning dialog for the focused record (a decided record takes no key until its decision is changed), and `Shift+A` approves all (opens the merge dialog): the one modified key, handled by the page beside the hook.

## Source

`packages/web/src/ui/useListKeyboard.ts`. Exported from the UI barrel.

## See also

- UX spec §6.3 (Effortless Interactions) and §11.1–§11.7 (UX Consistency Patterns)
- Rootline accessibility posture: `design/README.md`
