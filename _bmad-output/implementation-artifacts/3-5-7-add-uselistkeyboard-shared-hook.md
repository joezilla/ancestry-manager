# Story 3.5.7: Add `useListKeyboard()` Shared Hook

Status: done

## Story

**As** the developer-user,
**I want** a single `useListKeyboard()` hook that handles `j` / `k` / `a` / `r` / `space` / `t` for keyboard navigation in dense list surfaces,
**So that** the Inbox (Story 6.3) and Review Queue (Story 7.3) both consume the same key contract rather than re-implementing it twice.

## Acceptance Criteria

**AC1 — `useListKeyboard.ts` is exported from `packages/web/src/ui/`.** New file `packages/web/src/ui/useListKeyboard.ts` with a hook of this signature:

```ts
export interface UseListKeyboardOptions {
  items: ReadonlyArray<unknown>;             // length is what matters; values are not read
  selectedIndex: number;                     // current selection (controlled)
  onSelect: (nextIndex: number) => void;     // called when j/k moves selection
  onApprove?: () => void;                    // called on 'a'
  onReject?: () => void;                     // called on 'r'
  onTag?: () => void;                        // called on 't'
  onToggleExpand?: () => void;               // called on space
  enabled?: boolean;                         // default true
}
export function useListKeyboard(opts: UseListKeyboardOptions): void;
```

**AC2 — Key bindings are correct.**
- `j` → `onSelect(min(selectedIndex + 1, items.length - 1))` (clamp)
- `k` → `onSelect(max(selectedIndex - 1, 0))` (clamp)
- `space` → `onToggleExpand()` if provided (and call `preventDefault` to stop page scroll)
- `a` → `onApprove()` if provided
- `r` → `onReject()` if provided
- `t` → `onTag()` if provided
- Any other key → no-op

**AC3 — Hook is inert in form-input contexts.** When the document active element is one of `<input>`, `<textarea>`, or has `contenteditable="true"` (or an ancestor does), the hook's listeners are *bypassed* — typing `j` in a reasoning-note editor must not move row selection. Verified by test.

**AC4 — Hook attaches and detaches cleanly.** When `enabled: false` (or unmounted), no listener remains on the document. Verified by spying on `document.addEventListener` and `document.removeEventListener` in the test.

**AC5 — Modifier keys.** None of the key bindings trigger when a modifier is held (Ctrl / Cmd / Alt / Shift). `cmd-k` (command palette) and other global shortcuts are NOT this hook's responsibility — they live elsewhere.

**AC6 — Tests cover each binding.** `useListKeyboard.test.tsx` uses `@testing-library/user-event` (or `fireEvent.keyDown`) to simulate keystrokes and asserts:
- `j` increments selection; clamps at last item
- `k` decrements selection; clamps at 0
- `space` calls `onToggleExpand` and prevents default
- `a`, `r`, `t` call their respective callbacks if provided
- Without a callback for a key, that key is a no-op (no throw)
- Typing `j` in an `<input>` does NOT trigger `onSelect`
- Typing `j` with `cmd` held does NOT trigger `onSelect`
- `enabled={false}` disables the listener

**AC7 — Hook is exported from the UI barrel.** `packages/web/src/ui/index.ts` re-exports `useListKeyboard`. The barrel file already exports `<SuretyBadge>`, `<ProvenanceBadge>`, etc. — add the hook export.

**AC8 — Convention is documented.** A new file `docs/ui/keyboard-conventions.md` (under 50 lines) names the `j` / `k` / `a` / `r` / `space` / `t` contract and lists which surfaces will consume it (Inbox, Review Queue — to be added by Stories 6.3 and 7.3).

**AC9 — No production caller in this story.** The hook ships but is not consumed by any surface yet. Stories 6.3 and 7.3 will adopt it. This is intentional — the hook is foundational infrastructure, not a feature.

## Tasks/Subtasks

- [ ] **Task 1 — Create `useListKeyboard.ts`** (AC1, AC2, AC3, AC4, AC5)
  - [ ] Implement the hook. Use `useEffect` with `document.addEventListener('keydown', handler)`.
  - [ ] Inside the handler, early-return if a modifier is held or if `event.target` is form-input.
  - [ ] The active-element-is-form check: walk up `event.composedPath()` (or check `event.target` against `HTMLInputElement | HTMLTextAreaElement` and `contentEditable`).

- [ ] **Task 2 — Create `useListKeyboard.test.tsx`** (AC6)
  - [ ] Use RTL's `renderHook` for hook-only tests OR render a small harness component that wires the hook to state.
  - [ ] Cover all the AC6 cases.

- [ ] **Task 3 — Update the UI barrel** (AC7)
  - [ ] `packages/web/src/ui/index.ts` adds `export { useListKeyboard, type UseListKeyboardOptions } from './useListKeyboard';`.

- [ ] **Task 4 — Author `docs/ui/keyboard-conventions.md`** (AC8)
  - [ ] One-page doc. Cover: the j/k/a/r/space/t contract; surfaces that consume it; the "inert in form inputs" rule; the "no modifier" rule.
  - [ ] Cross-reference UX spec §6.3 + §11.1 if helpful.

- [ ] **Task 5 — Run all gates**
  - [ ] `pnpm -r typecheck` clean.
  - [ ] `pnpm -r build` succeeds.
  - [ ] `pnpm -r test` passes.

## Dev Notes

### What this story is, exactly

Foundational infrastructure. Inbox (6.3) and Review Queue (7.3) are the workhorses; both need keyboard-first navigation; the hook is the shared contract. Shipping the hook now means those stories don't each invent a slightly different binding scheme.

### Critical patterns to follow

1. **Hook is stateless.** No `useState` inside. `selectedIndex` is controlled by the caller; the hook just dispatches events.
2. **Document-level listener, not element-level.** The hook listens on `document` (or `window`) so it works regardless of which element has focus. The active-element check is what scopes it to "not while typing."
3. **Cleanup on unmount or `enabled` toggle.** Standard React cleanup pattern: `useEffect` returns a function that removes the listener.
4. **Don't generalize prematurely.** The hook handles exactly the six keys named. If a future surface needs more (e.g., `?` for help), that's a future change. Don't ship an extensible-binding-config now.

### Files to UPDATE

- `packages/web/src/ui/index.ts` — add the hook to the barrel

### Files to CREATE

- `packages/web/src/ui/useListKeyboard.ts`
- `packages/web/src/ui/useListKeyboard.test.tsx`
- `docs/ui/keyboard-conventions.md`

### What this story does NOT touch

- **Does NOT consume the hook in any production surface.** Stories 6.3 and 7.3 do that.
- **Does NOT add the `cmd-k` command palette.** That's Epic 8.
- **Does NOT add help overlay** ("press ? for shortcuts"). Future polish.

### Library / framework requirements

- React 19 hooks (already in repo).
- Vitest + RTL (already in repo).
- No new dependencies.

### Previous-story intelligence

- **Story 2.6 introduced an IME-composition guard** in `ReasoningEditor` (`e.nativeEvent.isComposing`). The keyboard hook's "inert in form inputs" rule serves a different purpose (it prevents the hook from firing AT ALL when the user is typing) — neither overlaps with the other.

### Open questions for the dev agent

1. **`renderHook` vs harness-component for tests.** RTL's `renderHook` works for stateless hooks; a small harness with controlled state matches real usage better. Recommendation: use `renderHook` for binding tests, but include one integration test using a small harness component that wires `selectedIndex` to React state.
2. **Should the hook also handle Enter (to "open" the selected item)?** UX spec §11.4 implies yes ("Enter opens the route-based detail"). Recommendation: add `onOpen?` callback bound to Enter. Decide during implementation; the AC list doesn't require it (it can be added in Story 7.3 if needed).

## Change Log

| Date | Version | Description | Author |
|------|---------|-------------|--------|
| 2026-05-12 | 0.1 | Story drafted as part of Epic 3.5 sprint creation. Ready for dev. | bmad-sprint-planning |

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log
