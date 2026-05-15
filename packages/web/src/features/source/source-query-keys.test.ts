import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { SOURCE_QUERY_KEYS, invalidateSourceQueries } from './source-query-keys';

describe('SOURCE_QUERY_KEYS (Story 3.1 P9)', () => {
  it('exposes stable, structurally-comparable keys', () => {
    expect(SOURCE_QUERY_KEYS.list).toEqual(['sources-list']);
    expect(SOURCE_QUERY_KEYS.detail('S-X')).toEqual(['source', 'S-X']);
    expect(SOURCE_QUERY_KEYS.backlinks('S-X')).toEqual(['source-backlinks', 'S-X']);
    expect(SOURCE_QUERY_KEYS.recentEdits).toEqual(['recent-edits']);
  });

  it('invalidateSourceQueries calls invalidateQueries on every Source-touching key', () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue();
    invalidateSourceQueries(qc, 'S-01HXSOURCE0000000000000ABC');

    const calls = spy.mock.calls.map((c) => c[0]?.queryKey);
    expect(calls).toContainEqual(['source', 'S-01HXSOURCE0000000000000ABC']);
    expect(calls).toContainEqual(['source-backlinks', 'S-01HXSOURCE0000000000000ABC']);
    expect(calls).toContainEqual(['sources-list']);
    expect(calls).toContainEqual(['recent-edits']);
    // Story 8.3 P-MED-2 review patch — Source tag edits add/remove
    // `category:` tags, so categories list+sidebar must refresh too.
    expect(calls).toContainEqual(['categories']);
    expect(spy).toHaveBeenCalledTimes(5);
  });
});
