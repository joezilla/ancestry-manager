import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBranches } from './branches';
import { useBranchStore } from '../branch/branch-store';
import { newRequestId } from './types';

/** Review 35.3 — reading the branch list tells the branch store which branches are yours (use-can). */
describe('api/branches getBranches', () => {
  beforeEach(() => {
    useBranchStore.setState({ yours: {} });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            branches: [
              { name: 'main', ahead: 0, behind: 0, open: true },
              { name: 'ai/claude/census', ahead: 1, behind: 0, open: false, kind: 'ai', yours: false },
              { name: 'ai/helper/notes', ahead: 1, behind: 0, open: false, kind: 'ai', yours: true },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': newRequestId() } },
        ),
      ),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    useBranchStore.setState({ yours: {} });
  });

  it('remembers the server’s yours per branch (main, without one, is not known)', async () => {
    const r = await getBranches();
    expect(r.data.branches).toHaveLength(3);
    expect(useBranchStore.getState().yours).toEqual({ 'ai/claude/census': false, 'ai/helper/notes': true });
  });
});
