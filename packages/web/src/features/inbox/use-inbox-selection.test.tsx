import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useInboxSelection } from './use-inbox-selection';

/**
 * Story 6.3 — selection state tests. Plain state hook, no async.
 */

describe('useInboxSelection (Story 6.3)', () => {
  it('starts empty', () => {
    const { result } = renderHook(() => useInboxSelection());
    expect(result.current.selectedIds.size).toBe(0);
    expect(result.current.size()).toBe(0);
  });

  it('single toggle adds then removes one id', () => {
    const { result } = renderHook(() => useInboxSelection());
    act(() => {
      result.current.toggle('a');
    });
    expect(result.current.isSelected('a')).toBe(true);
    expect(result.current.size()).toBe(1);
    act(() => {
      result.current.toggle('a');
    });
    expect(result.current.isSelected('a')).toBe(false);
    expect(result.current.size()).toBe(0);
  });

  it('shift-range select extends from the last-toggled id (additive when target is unselected)', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const { result } = renderHook(() => useInboxSelection());
    act(() => {
      result.current.toggle('b'); // last = b
    });
    act(() => {
      result.current.toggleRange('d', ids); // range b..d, d was unselected → select b, c, d
    });
    expect(result.current.isSelected('a')).toBe(false);
    expect(result.current.isSelected('b')).toBe(true);
    expect(result.current.isSelected('c')).toBe(true);
    expect(result.current.isSelected('d')).toBe(true);
    expect(result.current.isSelected('e')).toBe(false);
  });

  it('shift-range select is additive when items in the range are already selected', () => {
    // OS file-manager convention: shift-range SELECTS the contiguous range
    // (never deselects). Items already selected stay selected; previously
    // unselected items in the range become selected.
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const { result } = renderHook(() => useInboxSelection());
    act(() => {
      result.current.toggle('c'); // anchor = c
    });
    expect(result.current.size()).toBe(1);
    act(() => {
      result.current.toggleRange('e', ids); // c..e → adds c, d, e
    });
    expect(result.current.isSelected('a')).toBe(false);
    expect(result.current.isSelected('b')).toBe(false);
    expect(result.current.isSelected('c')).toBe(true);
    expect(result.current.isSelected('d')).toBe(true);
    expect(result.current.isSelected('e')).toBe(true);
  });

  it('first-click shift-range degenerates to a single toggle (no anchor yet)', () => {
    const ids = ['a', 'b', 'c'];
    const { result } = renderHook(() => useInboxSelection());
    act(() => {
      result.current.toggleRange('b', ids);
    });
    expect(result.current.isSelected('a')).toBe(false);
    expect(result.current.isSelected('b')).toBe(true);
    expect(result.current.isSelected('c')).toBe(false);
  });

  it('selectAllInView selects every id in the list; second call deselects them all', () => {
    const ids = ['a', 'b', 'c'];
    const { result } = renderHook(() => useInboxSelection());
    act(() => {
      result.current.selectAllInView(ids);
    });
    expect(result.current.size()).toBe(3);
    act(() => {
      result.current.selectAllInView(ids);
    });
    expect(result.current.size()).toBe(0);
  });

  it('clear empties the selection and resets the range anchor', () => {
    const ids = ['a', 'b'];
    const { result } = renderHook(() => useInboxSelection());
    act(() => {
      result.current.toggle('a');
    });
    act(() => {
      result.current.clear();
    });
    expect(result.current.size()).toBe(0);
    // After clear, a shift-range should degenerate to single toggle again.
    act(() => {
      result.current.toggleRange('b', ids);
    });
    expect(result.current.isSelected('a')).toBe(false);
    expect(result.current.isSelected('b')).toBe(true);
  });
});
