import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { GlobalSearchBar } from './GlobalSearchBar';

const mockNavigate = vi.fn();

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useNavigate: () => mockNavigate };
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider theme={theme}>
        <GlobalSearchBar />
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe('GlobalSearchBar (Story 8.1)', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('navigates to /search?q=<value> on Enter (AC12)', () => {
    renderAt('/');
    const input = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'joh' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockNavigate).toHaveBeenCalledWith('/search?q=joh');
  });

  it('on non-`/search` pages, typing without Enter does NOT navigate (AC12)', () => {
    renderAt('/');
    const input = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'x' } });
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('on `/search`, typing debounces (200ms) into a replace navigation (AC12)', () => {
    renderAt('/search?q=x');
    const input = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'y' } });
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(mockNavigate).toHaveBeenCalledWith('/search?q=y', { replace: true });
  });

  it('shows the cmd/ctrl-K hint chip when blurred and hides it on focus', () => {
    renderAt('/');
    expect(screen.queryAllByText(/⌘K|Ctrl\+K/).length).toBeGreaterThan(0);
    const input = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.focus(input);
    // After focus, chip should be hidden.
    expect(screen.queryAllByText(/⌘K|Ctrl\+K/).length).toBe(0);
  });

  it('Enter on empty input does NOT navigate', () => {
    renderAt('/');
    const input = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('seeds the input from `?q=` when landing on /search (review patch P1)', () => {
    renderAt('/search?q=john');
    const input = screen.getByRole('searchbox') as HTMLInputElement;
    expect(input.value).toBe('john');
  });

  it('does NOT self-navigate when seeded value already matches the URL', () => {
    renderAt('/search?q=john');
    act(() => {
      vi.advanceTimersByTime(250);
    });
    // mount-time debounce should NOT fire a redundant replace navigate
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
