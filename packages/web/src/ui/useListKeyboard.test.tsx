import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useListKeyboard } from './useListKeyboard';

/**
 * Story 3.5.7 — Hook tests. We assert each binding by dispatching a real
 * `keydown` event on `document` and observing the callbacks.
 */

function fireKey(key: string, opts: Partial<KeyboardEventInit> = {}): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...opts }));
}

describe('useListKeyboard', () => {
  let addSpy: ReturnType<typeof vi.spyOn>;
  let removeSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    addSpy = vi.spyOn(document, 'addEventListener');
    removeSpy = vi.spyOn(document, 'removeEventListener');
  });

  afterEach(() => {
    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it('increments selection on `j` and clamps at the last item', () => {
    const onSelect = vi.fn();
    renderHook(() => useListKeyboard({ items: [1, 2, 3], selectedIndex: 1, onSelect }));
    fireKey('j');
    expect(onSelect).toHaveBeenCalledWith(2);
    // already at last would clamp — re-render to test clamp behavior
    onSelect.mockClear();
    const { rerender } = renderHook(
      ({ idx }) => useListKeyboard({ items: [1, 2, 3], selectedIndex: idx, onSelect }),
      { initialProps: { idx: 2 } },
    );
    fireKey('j');
    expect(onSelect).toHaveBeenLastCalledWith(2);
    rerender({ idx: 2 });
  });

  it('decrements selection on `k` and clamps at 0', () => {
    const onSelect = vi.fn();
    renderHook(() => useListKeyboard({ items: [1, 2, 3], selectedIndex: 0, onSelect }));
    fireKey('k');
    expect(onSelect).toHaveBeenCalledWith(0);
    onSelect.mockClear();

    const onSelect2 = vi.fn();
    renderHook(() => useListKeyboard({ items: [1, 2, 3], selectedIndex: 2, onSelect: onSelect2 }));
    fireKey('k');
    expect(onSelect2).toHaveBeenCalledWith(1);
  });

  it('calls onToggleExpand on space and preventDefault on the event', () => {
    const onSelect = vi.fn();
    const onToggleExpand = vi.fn();
    renderHook(() =>
      useListKeyboard({ items: [1], selectedIndex: 0, onSelect, onToggleExpand }),
    );
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(onToggleExpand).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(true);
  });

  it('does not preventDefault on space when onToggleExpand is not provided', () => {
    const onSelect = vi.fn();
    renderHook(() => useListKeyboard({ items: [1], selectedIndex: 0, onSelect }));
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('routes `a` to onApprove if provided', () => {
    const onSelect = vi.fn();
    const onApprove = vi.fn();
    renderHook(() => useListKeyboard({ items: [1], selectedIndex: 0, onSelect, onApprove }));
    fireKey('a');
    expect(onApprove).toHaveBeenCalledOnce();
  });

  it('routes `r` to onReject if provided', () => {
    const onSelect = vi.fn();
    const onReject = vi.fn();
    renderHook(() => useListKeyboard({ items: [1], selectedIndex: 0, onSelect, onReject }));
    fireKey('r');
    expect(onReject).toHaveBeenCalledOnce();
  });

  it('routes `t` to onTag if provided', () => {
    const onSelect = vi.fn();
    const onTag = vi.fn();
    renderHook(() => useListKeyboard({ items: [1], selectedIndex: 0, onSelect, onTag }));
    fireKey('t');
    expect(onTag).toHaveBeenCalledOnce();
  });

  it('does not throw when callbacks for a key are not provided', () => {
    const onSelect = vi.fn();
    renderHook(() => useListKeyboard({ items: [1], selectedIndex: 0, onSelect }));
    expect(() => fireKey('a')).not.toThrow();
    expect(() => fireKey('r')).not.toThrow();
    expect(() => fireKey('t')).not.toThrow();
  });

  it('is inert when target is an <input>', () => {
    const onSelect = vi.fn();
    renderHook(() => useListKeyboard({ items: [1, 2, 3], selectedIndex: 0, onSelect }));
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    expect(onSelect).not.toHaveBeenCalled();
    document.body.removeChild(input);
  });

  it('review 29.7: a radio or checkbox takes letters through, keeps space for itself', () => {
    const onSelect = vi.fn();
    const onApprove = vi.fn();
    const onToggleExpand = vi.fn();
    renderHook(() => useListKeyboard({ items: [1, 2, 3], selectedIndex: 0, onSelect, onApprove, onToggleExpand }));
    for (const type of ['radio', 'checkbox']) {
      const input = document.createElement('input');
      input.type = type;
      document.body.appendChild(input);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      document.body.removeChild(input);
    }
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onApprove).toHaveBeenCalledTimes(2);
    expect(onToggleExpand).not.toHaveBeenCalled();
  });

  it('review 29.7: inert inside a menu or popover; inside a dialog only when asked', () => {
    const onSelect = vi.fn();
    const { rerender } = renderHook(({ inDialogs }) => useListKeyboard({ items: [1, 2, 3], selectedIndex: 0, onSelect, ignoreInDialogs: inDialogs }), { initialProps: { inDialogs: false } });
    const menu = document.createElement('ul');
    menu.setAttribute('role', 'menu');
    const item = document.createElement('li');
    menu.appendChild(item);
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const button = document.createElement('button');
    dialog.appendChild(button);
    document.body.append(menu, dialog);
    item.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    expect(onSelect).not.toHaveBeenCalled();
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    rerender({ inDialogs: true });
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    menu.remove();
    dialog.remove();
  });

  it('is inert when target is a <textarea>', () => {
    const onSelect = vi.fn();
    renderHook(() => useListKeyboard({ items: [1, 2, 3], selectedIndex: 0, onSelect }));
    const ta = document.createElement('textarea');
    document.body.appendChild(ta);
    ta.focus();
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    expect(onSelect).not.toHaveBeenCalled();
    document.body.removeChild(ta);
  });

  it('is inert when target is inside a contenteditable element', () => {
    const onSelect = vi.fn();
    renderHook(() => useListKeyboard({ items: [1, 2, 3], selectedIndex: 0, onSelect }));
    const outer = document.createElement('div');
    outer.setAttribute('contenteditable', 'true');
    const inner = document.createElement('span');
    outer.appendChild(inner);
    document.body.appendChild(outer);
    inner.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    expect(onSelect).not.toHaveBeenCalled();
    document.body.removeChild(outer);
  });

  it('ignores keys when a modifier is held', () => {
    const onSelect = vi.fn();
    const onApprove = vi.fn();
    renderHook(() => useListKeyboard({ items: [1, 2, 3], selectedIndex: 0, onSelect, onApprove }));
    fireKey('j', { metaKey: true });
    fireKey('j', { ctrlKey: true });
    fireKey('j', { altKey: true });
    fireKey('j', { shiftKey: true });
    fireKey('a', { metaKey: true });
    expect(onSelect).not.toHaveBeenCalled();
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('does nothing when enabled is false', () => {
    const onSelect = vi.fn();
    renderHook(() =>
      useListKeyboard({ items: [1, 2, 3], selectedIndex: 0, onSelect, enabled: false }),
    );
    fireKey('j');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('removes its listener on unmount', () => {
    const onSelect = vi.fn();
    const { unmount } = renderHook(() =>
      useListKeyboard({ items: [1, 2, 3], selectedIndex: 0, onSelect }),
    );
    expect(addSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
    unmount();
    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
    // Post-unmount, dispatching should not call onSelect.
    onSelect.mockClear();
    fireKey('j');
    expect(onSelect).not.toHaveBeenCalled();
  });
});
