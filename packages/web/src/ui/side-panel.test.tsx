import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { PanelToggle, SidePanelLayout, usePanelHidden, useSidePanel } from './side-panel';

const KEY = 'rootline.test.panelHidden';
afterEach(() => {
  window.localStorage.removeItem(KEY);
  vi.restoreAllMocks();
});

describe('usePanelHidden (Story 35.13)', () => {
  it('remembers the hidden flag on this device', () => {
    const { result, unmount } = renderHook(() => usePanelHidden(KEY));
    expect(result.current[0]).toBe(false);
    act(() => result.current[1]());
    expect(result.current[0]).toBe(true);
    expect(window.localStorage.getItem(KEY)).toBe('1');
    unmount();
    const again = renderHook(() => usePanelHidden(KEY));
    expect(again.result.current[0]).toBe(true);
  });

  it('private mode: still toggles, just not remembered', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const { result } = renderHook(() => usePanelHidden(KEY));
    expect(result.current[0]).toBe(false);
    act(() => result.current[1]());
    expect(result.current[0]).toBe(true);
  });
});

describe('useSidePanel', () => {
  it('wide: the toggle hides the column; the sheet is untouched', () => {
    const { result } = renderHook(() => useSidePanel({ storageKey: KEY, wide: true }));
    expect(result.current.panelOpen).toBe(true);
    act(() => result.current.togglePanel());
    expect(result.current.panelOpen).toBe(false);
    expect(result.current.sheetOpen).toBe(false);
  });

  it('phone: the toggle opens the sheet; choosing a row closes it', () => {
    const { result } = renderHook(() => useSidePanel({ storageKey: KEY, wide: false }));
    expect(result.current.panelOpen).toBe(false);
    act(() => result.current.togglePanel());
    expect(result.current.panelOpen).toBe(true);
    act(() => result.current.closeSheetOnPhone());
    expect(result.current.sheetOpen).toBe(false);
  });
});

describe('PanelToggle and SidePanelLayout', () => {
  it('the toggle says what it does and which column it controls', () => {
    const onClick = vi.fn();
    const { rerender } = render(<PanelToggle open wide hideLabel="Hide albums panel" showLabel="Show albums panel" controls="albums-panel" onClick={onClick} testId="t" />);
    const b = screen.getByTestId('t');
    expect(b.getAttribute('aria-label')).toBe('Hide albums panel');
    expect(b.getAttribute('aria-expanded')).toBe('true');
    expect(b.getAttribute('aria-controls')).toBe('albums-panel');
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalled();
    rerender(<PanelToggle open={false} wide hideLabel="Hide albums panel" showLabel="Show albums panel" controls="albums-panel" onClick={onClick} testId="t" />);
    expect(screen.getByTestId('t').getAttribute('aria-label')).toBe('Show albums panel');
  });

  it('wide: an aside with the panel (or a skeleton while loading) beside the main', () => {
    const state = { panelOpen: true, sheetOpen: false, setSheetOpen: vi.fn(), togglePanel: vi.fn(), closeSheetOnPhone: vi.fn() };
    const { rerender } = render(
      <SidePanelLayout wide state={state} width={280} id="p" label="Albums panel" sheetLabel="Choose" panel={<div>Reppot albums</div>} testId="page">
        <p>content</p>
      </SidePanelLayout>,
    );
    expect(screen.getByRole('complementary', { name: 'Albums panel' })).toHaveTextContent('Reppot albums');
    expect(screen.getByRole('main')).toHaveTextContent('content');
    rerender(
      <SidePanelLayout wide state={state} width={280} id="p" label="Albums panel" sheetLabel="Choose" panel={<div>Reppot albums</div>} loading testId="page">
        <p>content</p>
      </SidePanelLayout>,
    );
    expect(screen.queryByText('Reppot albums')).toBeNull();
  });

  it('phone: the panel is a bottom sheet, shown while open', () => {
    const state = { panelOpen: true, sheetOpen: true, setSheetOpen: vi.fn(), togglePanel: vi.fn(), closeSheetOnPhone: vi.fn() };
    render(
      <SidePanelLayout wide={false} state={state} width={280} id="p" label="Albums panel" sheetLabel="Choose from your albums" panel={<div>Reppot albums</div>} testId="page">
        <p>content</p>
      </SidePanelLayout>,
    );
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByText('Reppot albums')).toBeInTheDocument();
    expect(document.getElementById('p')?.getAttribute('aria-label')).toBe('Choose from your albums');
  });
});

describe('useSidePanel review 35.13', () => {
  it('a sheet left open when the window widens does not pop up again when it narrows', () => {
    const { result, rerender } = renderHook(({ wide }) => useSidePanel({ storageKey: KEY, wide }), { initialProps: { wide: false } });
    act(() => result.current.togglePanel());
    expect(result.current.sheetOpen).toBe(true);
    rerender({ wide: true });
    rerender({ wide: false });
    expect(result.current.sheetOpen).toBe(false);
    expect(result.current.panelOpen).toBe(false);
  });
});
