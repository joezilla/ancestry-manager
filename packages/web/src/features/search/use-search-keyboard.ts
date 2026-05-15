import { useEffect, type RefObject } from 'react';

/**
 * Story 8.1 AC13 — install a global `cmd+k` / `ctrl+k` keyboard shortcut
 * that focuses the search input.
 *
 * Per AC13 the shortcut fires even when the focused element is an input or
 * contenteditable (matches Linear / GitHub / Notion). `preventDefault()`
 * suppresses browser defaults (Mac Safari's "Clear console" etc.).
 *
 * Intentionally tightly scoped to a single ref — NOT a generic
 * keyboard-hook utility. The list-row hook is a different surface
 * (`useListKeyboard`); don't try to merge them.
 */
export function useSearchKeyboard(ref: RefObject<HTMLInputElement | null>): void {
  useEffect(() => {
    function handler(event: KeyboardEvent): void {
      // Skip while an IME composition is active — pressing `k` during
      // CJK/Vietnamese composition would otherwise steal focus mid-input.
      if (event.isComposing || event.keyCode === 229) return;
      // Require exactly meta-or-ctrl + k; other modifier combos
      // (`cmd+shift+k` = Firefox Web Console; `cmd+alt+k` = misc) should
      // pass through to the browser/page.
      if (event.shiftKey || event.altKey) return;
      if (!(event.metaKey || event.ctrlKey) || event.key !== 'k') return;
      event.preventDefault();
      const input = ref.current;
      if (input) {
        input.focus();
        input.select();
      }
    }
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [ref]);
}
