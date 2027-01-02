import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropQueryClient, existingQueryClient, getQueryClient, refreshQueryClient } from './query-client';
import { useBranchStore } from '../branch/branch-store';

/** Story 35.9 (review #8) — dropping a branch's cache never drops the client the app renders. */
describe('dropQueryClient', () => {
  afterEach(() => useBranchStore.getState().setViewed('main'));

  it('drops a branch that is not viewed', () => {
    const c = getQueryClient('holm-letters');
    c.setQueryData(['x'], 1);
    dropQueryClient('holm-letters');
    expect(existingQueryClient('holm-letters')).toBeUndefined();
    expect(c.getQueryData(['x'])).toBeUndefined();
  });

  it('refreshes the viewed branch in place: same client, still in the map, queries invalidated', () => {
    useBranchStore.getState().setViewed('keller-import');
    const c = getQueryClient('keller-import');
    c.setQueryData(['x'], 1);
    const spy = vi.spyOn(c, 'invalidateQueries');
    refreshQueryClient('keller-import');
    expect(existingQueryClient('keller-import')).toBe(c);
    expect(getQueryClient('keller-import')).toBe(c);
    expect(c.getQueryData(['x'])).toBe(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(c.getQueryState(['x'])?.isInvalidated).toBe(true);
  });

  it('refreshing a branch not viewed drops it', () => {
    const c = getQueryClient('brandt-notes');
    c.setQueryData(['x'], 1);
    refreshQueryClient('brandt-notes');
    expect(existingQueryClient('brandt-notes')).toBeUndefined();
  });

  it('review 35.9: a discarded branch still viewed is kept (not refetched) until the view leaves it, then dropped', async () => {
    vi.useFakeTimers();
    try {
      useBranchStore.getState().setViewed('holm-discarded');
      const c = getQueryClient('holm-discarded');
      c.setQueryData(['x'], 1);
      const spy = vi.spyOn(c, 'invalidateQueries');
      dropQueryClient('holm-discarded');
      expect(existingQueryClient('holm-discarded')).toBe(c);
      expect(spy).not.toHaveBeenCalled();
      // the navigation off the branch lands after the caller asked
      useBranchStore.getState().setViewed('main');
      expect(existingQueryClient('holm-discarded')).toBe(c);
      vi.runAllTimers();
      expect(existingQueryClient('holm-discarded')).toBeUndefined();
      expect(c.getQueryData(['x'])).toBeUndefined();
      // a new branch of the same name starts empty
      expect(getQueryClient('holm-discarded').getQueryData(['x'])).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('never drops main', () => {
    const c = getQueryClient('main');
    dropQueryClient('main');
    expect(existingQueryClient('main')).toBe(c);
  });
});
