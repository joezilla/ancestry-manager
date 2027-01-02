import { Component, Suspense, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { lazyScreen, reloadOnceForStaleChunk, RELOAD_WINDOW_MS, STALE_CHUNK_RELOAD_KEY } from './lazy-screen';

function memoryStorage(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

class Catch extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: Error) {
    return { error: e.message };
  }
  render() {
    return this.state.error ? <p>caught: {this.state.error}</p> : this.props.children;
  }
}

describe('reloadOnceForStaleChunk (Story 35.14 review)', () => {
  it('reloads once, then not again within the window, then again after it', () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    expect(reloadOnceForStaleChunk({ now: 1_000, storage, online: true, reload })).toBe(true);
    expect(storage.m.get(STALE_CHUNK_RELOAD_KEY)).toBe('1000');
    expect(reloadOnceForStaleChunk({ now: 1_000 + RELOAD_WINDOW_MS - 1, storage, online: true, reload })).toBe(false);
    expect(reloadOnceForStaleChunk({ now: 1_000 + RELOAD_WINDOW_MS, storage, online: true, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('never reloads offline or without session storage (no reload loop)', () => {
    const reload = vi.fn();
    expect(reloadOnceForStaleChunk({ now: 1, storage: memoryStorage(), online: false, reload })).toBe(false);
    expect(reloadOnceForStaleChunk({ now: 1, storage: null, online: true, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('lazyScreen (Story 35.14 review)', () => {
  it('renders the screen when its code loads', async () => {
    const Screen = lazyScreen(() => Promise.resolve({ default: () => <h2>Invented screen</h2> }));
    render(<Suspense fallback={<p>loading</p>}><Screen /></Suspense>);
    expect(await screen.findByRole('heading', { name: 'Invented screen' })).toBeDefined();
  });

  it('a chunk that fails to load reloads the page once and keeps the fallback meanwhile', async () => {
    const reload = vi.fn();
    const storage = memoryStorage();
    const Screen = lazyScreen(
      () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
      () => ({ storage, online: true, reload, now: 5_000 }),
    );
    render(<Catch><Suspense fallback={<p>loading</p>}><Screen /></Suspense></Catch>);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.getByText('loading')).toBeDefined();
    expect(screen.queryByText(/caught/)).toBeNull();
  });

  it('a second failure right after a reload goes to the error boundary', async () => {
    const reload = vi.fn();
    const storage = memoryStorage({ [STALE_CHUNK_RELOAD_KEY]: '5000' });
    const Screen = lazyScreen(
      () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
      () => ({ storage, online: true, reload, now: 6_000 }),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Catch><Suspense fallback={<p>loading</p>}><Screen /></Suspense></Catch>);
    expect(await screen.findByText(/caught: Failed to fetch dynamically imported module/)).toBeDefined();
    expect(reload).not.toHaveBeenCalled();
  });
});
