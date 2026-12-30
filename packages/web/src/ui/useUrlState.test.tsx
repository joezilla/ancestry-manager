import { describe, expect, it } from 'vitest';
import { act, render, renderHook, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { patchParams, useUrlParams, useUrlState } from './useUrlState';

/** Rootline 2.0, Story 32.3 — URL state with an explicit push or replace (docs/ui/ui-rules.md §2). */
const TABS = ['overview', 'family', 'facts'] as const;
type Tab = (typeof TABS)[number];

function setup(path: string) {
  const api: {
    tab?: Tab;
    setTab?: (t: Tab | null) => void;
    url?: ReturnType<typeof useUrlParams>;
  } = {};
  function Probe() {
    const [tab, setTab] = useUrlState<Tab>('tab', {
      defaultValue: 'overview',
      values: TABS,
      history: 'push',
    });
    const url = useUrlParams();
    Object.assign(api, { tab, setTab, url });
    return <span data-testid="tab">{tab}</span>;
  }
  const router = createMemoryRouter([{ path: '*', element: <Probe /> }], {
    initialEntries: ['/start', path],
  });
  render(<RouterProvider router={router} />);
  return { api, router };
}

describe('patchParams', () => {
  it('sets, keeps and removes keys; empty values and false drop the key; true is 1', () => {
    const p = patchParams(new URLSearchParams('a=1&b=2&c=3'), {
      a: 'x',
      b: null,
      c: '',
      d: 5,
      e: true,
      f: false,
    });
    expect(p.toString()).toBe('a=x&d=5&e=1');
  });
});

describe('useUrlState', () => {
  it('reads the value, falls back to the default for unknown values', () => {
    setup('/p?tab=family');
    expect(screen.getByTestId('tab').textContent).toBe('family');
  });

  it('unknown value → default', () => {
    setup('/p?tab=bogus');
    expect(screen.getByTestId('tab').textContent).toBe('overview');
  });

  it('push: Back returns to the previous tab; the default is left out of the URL', () => {
    const { api, router } = setup('/p?x=1');
    act(() => api.setTab!('facts'));
    expect(router.state.location.search).toBe('?x=1&tab=facts');
    act(() => api.setTab!('overview'));
    expect(router.state.location.search).toBe('?x=1');
    act(() => void router.navigate(-1));
    expect(screen.getByTestId('tab').textContent).toBe('facts');
    act(() => void router.navigate(-1));
    expect(router.state.location.search).toBe('?x=1');
    expect(router.state.location.pathname).toBe('/p');
  });

  it('replace: Back skips refinements', () => {
    const { api, router } = setup('/p');
    act(() => api.url!.set({ q: 'wal' }, 'replace'));
    act(() => api.url!.set({ q: 'walsh' }, 'replace'));
    expect(router.state.location.search).toBe('?q=walsh');
    act(() => void router.navigate(-1));
    expect(router.state.location.pathname).toBe('/start');
  });

  it('works outside a router (component tests): same state in memory', () => {
    const { result } = renderHook(() =>
      useUrlState<Tab>('tab', { defaultValue: 'overview', values: TABS, history: 'push' }),
    );
    expect(result.current[0]).toBe('overview');
    act(() => result.current[1]('family'));
    expect(result.current[0]).toBe('family');
  });
});
