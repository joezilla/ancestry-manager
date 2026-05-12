import { useEffect } from 'react';

/**
 * Story 3.5.7 — Shared keyboard contract for dense list surfaces.
 *
 * The Inbox (Story 6.3) and the Review Queue (Story 7.3) are the v0.5
 * workhorses. Both need keyboard-first navigation with the same key
 * bindings, so this hook ships first to lock the contract:
 *
 *   j        next item       (clamps at last index)
 *   k        previous item   (clamps at 0)
 *   space    toggle expand   (preventDefault so the page doesn't scroll)
 *   a        approve
 *   r        reject
 *   t        tag
 *
 * Rules:
 *   - Inert in form-input contexts. If the keydown target is an `<input>`,
 *     `<textarea>`, or any element under a `contenteditable` ancestor, the
 *     hook does NOT dispatch. This prevents `j` from moving row selection
 *     while the user is typing a reasoning note.
 *   - No modifier-key combinations. Holding Ctrl/Cmd/Alt/Shift bypasses the
 *     hook entirely so global shortcuts (`cmd-k` command palette in Epic 8,
 *     OS-level shortcuts) work normally.
 *   - Clean teardown. `enabled: false` or unmount removes the listener.
 *
 * Consumers control `selectedIndex` — this hook is stateless.
 */

export interface UseListKeyboardOptions {
  /** Item array; only its length is read, values are not. */
  readonly items: ReadonlyArray<unknown>;
  /** Currently selected index (controlled). */
  readonly selectedIndex: number;
  /** Move-selection callback. Always called with a valid clamped index. */
  readonly onSelect: (nextIndex: number) => void;
  /** Called on `a`. */
  readonly onApprove?: () => void;
  /** Called on `r`. */
  readonly onReject?: () => void;
  /** Called on `t`. */
  readonly onTag?: () => void;
  /** Called on `space`. The hook also calls `preventDefault` to stop scroll. */
  readonly onToggleExpand?: () => void;
  /** Disable listener entirely. Default true. */
  readonly enabled?: boolean;
}

const NON_DISPATCHING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function isFormInputTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  if (NON_DISPATCHING_TAGS.has(target.tagName)) return true;
  // contenteditable on the target OR any ancestor counts.
  return target.closest('[contenteditable=""], [contenteditable="true"]') !== null;
}

export function useListKeyboard({
  items,
  selectedIndex,
  onSelect,
  onApprove,
  onReject,
  onTag,
  onToggleExpand,
  enabled = true,
}: UseListKeyboardOptions): void {
  useEffect(() => {
    if (!enabled) return;

    const lastIndex = items.length - 1;

    function handleKeyDown(e: KeyboardEvent): void {
      // No modifier combos — let global shortcuts pass through.
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      // Inert while typing.
      if (isFormInputTarget(e.target)) return;

      switch (e.key) {
        case 'j':
          if (lastIndex >= 0) onSelect(Math.min(selectedIndex + 1, lastIndex));
          break;
        case 'k':
          if (lastIndex >= 0) onSelect(Math.max(selectedIndex - 1, 0));
          break;
        case ' ':
          if (onToggleExpand) {
            e.preventDefault();
            onToggleExpand();
          }
          break;
        case 'a':
          onApprove?.();
          break;
        case 'r':
          onReject?.();
          break;
        case 't':
          onTag?.();
          break;
        default:
          // explicit no-op
          break;
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
    // `items` is referenced via `.length` only — depend on the length, not
    // the array identity, so callers that recreate the array every render
    // don't churn the listener.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length, selectedIndex, onSelect, onApprove, onReject, onTag, onToggleExpand, enabled]);
}
