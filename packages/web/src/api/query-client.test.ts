import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropQueryClient, existingQueryClient, getQueryClient } from './query-client';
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
    dropQueryClient('keller-import');
    expect(existingQueryClient('keller-import')).toBe(c);
    expect(getQueryClient('keller-import')).toBe(c);
    expect(c.getQueryData(['x'])).toBe(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(c.getQueryState(['x'])?.isInvalidated).toBe(true);
  });

  it('never drops main', () => {
    const c = getQueryClient('main');
    dropQueryClient('main');
    expect(existingQueryClient('main')).toBe(c);
  });
});
