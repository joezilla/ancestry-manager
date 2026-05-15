import { useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useSearchKeyboard } from './use-search-keyboard';

function Harness() {
  const ref = useRef<HTMLInputElement>(null);
  useSearchKeyboard(ref);
  return <input ref={ref} data-testid="target" />;
}

function UnmountableHarness({ mounted }: { mounted: boolean }) {
  return mounted ? <Harness /> : <input data-testid="target" />;
}

describe('useSearchKeyboard (Story 8.1 AC13)', () => {
  afterEach(() => {
    cleanup();
  });

  it('focuses the input when cmd+k is pressed', () => {
    render(<Harness />);
    const input = screen.getByTestId('target') as HTMLInputElement;
    expect(document.activeElement).not.toBe(input);
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(document.activeElement).toBe(input);
  });

  it('focuses the input when ctrl+k is pressed', () => {
    render(<Harness />);
    const input = screen.getByTestId('target') as HTMLInputElement;
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(input);
  });

  it('does not focus the input for plain `k` keypress', () => {
    render(<Harness />);
    const input = screen.getByTestId('target') as HTMLInputElement;
    fireEvent.keyDown(document, { key: 'k' });
    expect(document.activeElement).not.toBe(input);
  });

  it('cleans up its listener on unmount (no leftover focus on cmd+k)', () => {
    const { rerender } = render(<UnmountableHarness mounted={true} />);
    // Unmount the hook-bearing component.
    rerender(<UnmountableHarness mounted={false} />);
    const input = screen.getByTestId('target') as HTMLInputElement;
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(document.activeElement).not.toBe(input);
  });

  it('does NOT focus the input during IME composition (review patch P3)', () => {
    render(<Harness />);
    const input = screen.getByTestId('target') as HTMLInputElement;
    fireEvent.keyDown(document, { key: 'k', metaKey: true, isComposing: true });
    expect(document.activeElement).not.toBe(input);
  });

  it('does NOT focus the input on cmd+shift+k (review patch P4)', () => {
    render(<Harness />);
    const input = screen.getByTestId('target') as HTMLInputElement;
    fireEvent.keyDown(document, { key: 'k', metaKey: true, shiftKey: true });
    expect(document.activeElement).not.toBe(input);
  });

  it('does NOT focus the input on cmd+alt+k (review patch P4)', () => {
    render(<Harness />);
    const input = screen.getByTestId('target') as HTMLInputElement;
    fireEvent.keyDown(document, { key: 'k', metaKey: true, altKey: true });
    expect(document.activeElement).not.toBe(input);
  });
});
