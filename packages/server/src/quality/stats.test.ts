import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git, gitInit, notifyCommitted, onPerf, setPerfEnabledForTests, type PerfEvent } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { disposeStats, getActivity, setStatsStaleReuseMsForTests } from './stats.js';

/**
 * Story 25.3 — activity stats are updated incrementally after a commit and
 * give exactly the same result as a full recompute (also after a history
 * rewrite, which falls back to a full read). Real temporary git repos.
 */

describe('incremental activity stats (Story 25.3)', () => {
  let repo: string;
  const contexts: ServerContext[] = [];

  const ctxFor = (): ServerContext => {
    const ctx = { dataRepoRoot: repo, now: () => new Date().toISOString() } as unknown as ServerContext;
    contexts.push(ctx);
    return ctx;
  };

  let n = 0;
  async function commit(agent: boolean): Promise<void> {
    n += 1;
    await writeFile(path.join(repo, `f${n}.md`), `${n}\n`);
    await git(repo, ['add', '--', `f${n}.md`]);
    const body = agent ? 'provenance: agent:test-model@1/stats-test' : 'provenance: human';
    await git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', `create_person: P${n}\n\n${body}`]);
  }

  const markCommitted = (): void =>
    notifyCommitted(repo, { changes: [], stagedWrites: [], operation: 'test', requestId: 'R', provenance: { kind: 'human' } });

  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-stats-'));
    await gitInit(repo);
    setStatsStaleReuseMsForTests(0);
  });

  afterEach(async () => {
    for (const c of contexts.splice(0)) disposeStats(c);
    setPerfEnabledForTests(undefined);
    setStatsStaleReuseMsForTests(undefined);
    await rm(repo, { recursive: true, force: true });
  });

  it('after new commits, the incremental result equals a full recompute, reading only the new range', async () => {
    for (let i = 0; i < 3; i++) await commit(i % 2 === 0);
    const live = ctxFor();
    await getActivity(live); // full read, cached

    for (let i = 0; i < 4; i++) await commit(i % 2 === 1);
    markCommitted();
    setPerfEnabledForTests(true);
    const events: PerfEvent[] = [];
    const off = onPerf((e) => events.push(e));
    const incremental = await getActivity(live);
    off();
    const full = await getActivity(ctxFor());
    expect(incremental).toEqual(full);
    expect(incremental.total_commits).toBe(7);
    // No full-year `git log --since` on the incremental path.
    const logCalls = events.filter((e) => e.kind === 'span' && e.name === 'git.log');
    expect(logCalls.length).toBe(1);
    expect(events.some((e) => e.kind === 'span' && e.name === 'git.merge-base')).toBe(true);
  });

  it('falls back to a full read after a history rewrite', async () => {
    for (let i = 0; i < 3; i++) await commit(false);
    const live = ctxFor();
    await getActivity(live);
    await git(repo, ['reset', '--hard', 'HEAD~2']);
    await commit(true);
    markCommitted();
    const afterRewrite = await getActivity(live);
    expect(afterRewrite).toEqual(await getActivity(ctxFor()));
    expect(afterRewrite.total_commits).toBe(2);
  });

  it('right after a commit, a summary computed moments ago is reused (no git call)', async () => {
    setStatsStaleReuseMsForTests(5_000);
    await commit(false);
    const live = ctxFor();
    const first = await getActivity(live);
    await commit(true);
    markCommitted();
    setPerfEnabledForTests(true);
    const events: PerfEvent[] = [];
    const off = onPerf((e) => events.push(e));
    const again = await getActivity(live);
    off();
    expect(again).toBe(first);
    expect(events.filter((e) => e.kind === 'span' && e.name.startsWith('git.'))).toHaveLength(0);
  });

  it('notices commits that never notified the listener (chunk flushes, bulk commits)', async () => {
    await commit(false);
    const live = ctxFor();
    await getActivity(live);
    await commit(true); // no markCommitted()
    const after = await getActivity(live);
    expect(after.total_commits).toBe(2);
    expect(after).toEqual(await getActivity(ctxFor()));
  });

  it('concurrent callers share one refresh', async () => {
    await commit(false);
    const live = ctxFor();
    await getActivity(live);
    for (let i = 0; i < 3; i++) await commit(true);
    markCommitted();
    setPerfEnabledForTests(true);
    const events: PerfEvent[] = [];
    const off = onPerf((e) => events.push(e));
    const [a, b, c] = await Promise.all([getActivity(live), getActivity(live), getActivity(live)]);
    off();
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(events.filter((e) => e.kind === 'span' && e.name === 'git.merge-base')).toHaveLength(1);
  });

  it('a transient git failure keeps the previous summary instead of caching zero commits', async () => {
    await commit(false);
    await commit(true);
    const live = ctxFor();
    const before = await getActivity(live);
    markCommitted();
    const { rename } = await import('node:fs/promises');
    await rename(path.join(repo, '.git'), path.join(repo, '.git-hidden'));
    try {
      const during = await getActivity(live);
      expect(during).toBe(before);
      expect(during.total_commits).toBe(2);
    } finally {
      await rename(path.join(repo, '.git-hidden'), path.join(repo, '.git'));
    }
  });

  it('returns empty stats for a repo with no commits', async () => {
    const stats = await getActivity(ctxFor());
    expect(stats.total_commits).toBe(0);
    expect(stats.first_commit).toBeNull();
  });
});
