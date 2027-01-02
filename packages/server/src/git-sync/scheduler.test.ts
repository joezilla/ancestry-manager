import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IndexDatabase, gitInit, type SyncResult } from '@otlet/core';
import { GitSyncScheduler } from './scheduler.js';
import { ensureDeployKey, fingerprintOf, knownHostsPath, readDeployKey, sshCommandFor } from './deploy-key.js';

/** Story 28.5 — the push scheduler (with a fake sync) and the deploy key. */
const ok = (over: Partial<SyncResult> = {}): SyncResult => ({ outcome: 'up-to-date', ahead: 0, behind: 0, pulled: 0, pushed: false, ...over });

describe('GitSyncScheduler', () => {
  let repo: string;
  let index: IndexDatabase;
  const logger = { info: vi.fn(), warn: vi.fn() };
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-sched-'));
    await gitInit(repo);
    index = await IndexDatabase.openInMemory();
  });
  afterEach(async () => {
    index.close();
    // A run that finished just before stop() may still be saving git-sync.json;
    // rm retries on ENOTEMPTY instead of failing the test on that race.
    await rm(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  const make = (sync: () => Promise<SyncResult>, extra: Record<string, unknown> = {}) =>
    new GitSyncScheduler({ dataRepoRoot: repo, index, intervalMinutes: 15, sshCommand: async () => null, logger, sync: vi.fn(sync) as never, debounceMs: 20, ...extra });

  it('a successful run records ok, saves status and schedules the next run', async () => {
    const s = make(async () => ok({ outcome: 'pushed', pushed: true }));
    await s.start();
    const st = await s.runNow();
    expect(st).toMatchObject({ state: 'ok', last_outcome: 'pushed', last_error: null });
    expect(st.next_run_at).toBeTruthy();
    expect(JSON.parse(await readFile(path.join(repo, '.otlet-state', 'git-sync.json'), 'utf8')).state).toBe('ok');
    s.stop();
  });

  it('never overlaps: a second runNow joins the first', async () => {
    let calls = 0;
    let release: () => void = () => {};
    const s = make(() => {
      calls += 1;
      return new Promise((r) => (release = () => r(ok())));
    });
    const a = s.runNow();
    const b = s.runNow();
    expect(s.isRunning()).toBe(true);
    await vi.waitFor(() => expect(calls).toBe(1));
    release();
    await Promise.all([a, b]);
    expect(calls).toBe(1);
    s.stop();
  });

  it('a conflict stops the scheduler, audits once, and resume clears it', async () => {
    const audit = vi.fn();
    let outcome: SyncResult['outcome'] = 'conflict';
    const s = make(async () => ok({ outcome, error: outcome === 'conflict' ? 'x' : undefined }), { audit });
    let st = await s.runNow();
    expect(st).toMatchObject({ state: 'conflict', next_run_at: null });
    expect(st.conflict_since).toBeTruthy();
    await s.runNow();
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith('git.sync.conflict', expect.any(Object));
    outcome = 'up-to-date';
    st = await s.resume();
    expect(st).toMatchObject({ state: 'ok', conflict_since: null });
    s.stop();
  });

  it('offline backs off 1, 2, 4 … minutes; auth failure audits once per streak', async () => {
    const audit = vi.fn();
    const now = new Date('2026-12-26T00:00:00Z');
    const s = make(async () => ok({ outcome: 'auth-failed', error: 'permission denied' }), { audit, now: () => now });
    await s.start();
    const delays: number[] = [];
    for (let i = 0; i < 3; i++) {
      const st = await s.runNow();
      delays.push((Date.parse(st.next_run_at as string) - now.getTime()) / 60_000);
    }
    expect(delays).toEqual([1, 2, 4]);
    expect(audit).toHaveBeenCalledTimes(1);
    s.stop();
  });

  it('a commit triggers a debounced run; a pull notification does not', async () => {
    const { notifyCommitted } = await import('@otlet/core');
    const sync = vi.fn(async () => ok());
    const s = new GitSyncScheduler({ dataRepoRoot: repo, index, intervalMinutes: 15, sshCommand: async () => null, logger, sync: sync as never, debounceMs: 10 });
    await s.start();
    const info = (operation: string) => ({ changes: [], stagedWrites: [], operation, requestId: 'r', provenance: { kind: 'human' } as never });
    // Story 35.15 — fake timers: the 10 ms debounce either fires or it doesn't, however busy the machine.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      notifyCommitted(repo, info('git-sync'));
      // Story 35.15 review — the fake clock is the one the scheduler uses: no debounce armed here…
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(40);
      expect(sync).not.toHaveBeenCalled();
      notifyCommitted(repo, info('approve'));
      notifyCommitted(repo, info('approve'));
      // …and exactly one (the two commits share it) after a real commit.
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(40);
      await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
    } finally {
      vi.useRealTimers();
      s.stop();
    }
  });

  it('Story 29.10: a commit on another branch triggers a run (branches are pushed too)', async () => {
    const { notifyCommitted } = await import('@otlet/core');
    const sync = vi.fn(async () => ok());
    const s = new GitSyncScheduler({ dataRepoRoot: repo, index, intervalMinutes: 15, sshCommand: async () => null, logger, sync: sync as never, debounceMs: 10 });
    await s.start();
    notifyCommitted(repo, { changes: [], stagedWrites: [], operation: 'approve', requestId: 'r', provenance: { kind: 'human' } as never, branch: 'dev' });
    await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
    s.stop();
  });

  it('Story 29.10: refs failures are reported and back off on their own; main keeps its schedule', async () => {
    let now = Date.parse('2027-01-01T10:00:00Z');
    const refs = { pushed: 0, deleted: 0, fetched: 0, kept: 0, failed: 2, error: 'refused' };
    const sync = vi.fn(async (o: { refs?: boolean }) => (o.refs === false ? ok() : ok({ outcome: 'pushed', pushed: true, refs })));
    const s = make(sync as never, { now: () => new Date(now) });
    let st = await s.runNow();
    expect(st).toMatchObject({ state: 'ok', refs_failed: 2, refs_retry_at: '2027-01-01T10:01:00.000Z' });
    expect(sync.mock.calls[0]![0].refs).toBeUndefined();
    st = await s.runNow(); // within the back-off: refs skipped, main still synced
    expect(sync.mock.calls[1]![0].refs).toBe(false);
    expect(st).toMatchObject({ state: 'ok', refs_failed: 2 });
    now += 61_000;
    st = await s.runNow();
    expect(sync.mock.calls[2]![0].refs).toBeUndefined();
    expect(st.refs_retry_at).toBe('2027-01-01T10:03:01.000Z'); // 2 minutes after the second failure
    refs.failed = 0;
    now += 3 * 60_000;
    st = await s.runNow();
    expect(st).toMatchObject({ refs_failed: 0, refs_retry_at: null });
    expect(JSON.parse(await readFile(path.join(repo, '.otlet-state', 'git-sync.json'), 'utf8')).refs_failed).toBe(0);
    s.stop();
  });

  it('review 29.10: conflicts are reported but never back off; kept counts shown; a manual run ignores the back-off', async () => {
    const now = Date.parse('2027-01-01T10:00:00Z');
    const refs = { pushed: 1, deleted: 0, fetched: 0, kept: 2, failed: 0, conflicted: 1, error: 'same name' };
    const sync = vi.fn(async (o: { refs?: boolean }) => (o.refs === false ? ok() : ok({ outcome: 'pushed', pushed: true, refs })));
    const s = make(sync as never, { now: () => new Date(now) });
    let st = await s.runNow();
    expect(st).toMatchObject({ refs_failed: 0, refs_conflicted: 1, refs_kept: 2, refs_retry_at: null });
    expect(logger.warn).toHaveBeenCalledWith({ refs_conflicted: 1 }, expect.any(String));
    // A failure starts the back-off; "Sync now" still runs the refs step.
    Object.assign(refs, { failed: 1, conflicted: 0 });
    st = await s.runNow();
    expect(st.refs_retry_at).not.toBeNull();
    await s.runNow();
    expect(sync.mock.calls[2]![0].refs).toBe(false);
    await s.runNow({ manual: true });
    expect(sync.mock.calls[3]![0].refs).toBeUndefined();
    s.stop();
  });

  it('review 29.10: the refs back-off carries on after a restart', async () => {
    const now = Date.parse('2027-01-01T10:00:00Z');
    const refs = { pushed: 0, deleted: 0, fetched: 0, kept: 0, failed: 1, conflicted: 0 };
    const sync = vi.fn(async () => ok({ outcome: 'pushed', pushed: true, refs }));
    const s = make(sync as never, { now: () => new Date(now) });
    await s.runNow(); // 1 minute
    await s.runNow({ manual: true }); // 2 minutes
    await s.runNow({ manual: true }); // 4 minutes
    s.stop();
    const s2 = make(sync as never, { now: () => new Date(now) });
    await s2.start();
    s2.stop();
    const st = await s2.runNow({ manual: true });
    expect(st.refs_retry_at).toBe('2027-01-01T10:08:00.000Z'); // the 4th failure: 8 minutes, not 1
    expect('refs_failures' in st).toBe(false);
  });

  it('review 29.10: a branch or snapshot change without a transaction commit schedules a run', async () => {
    const { notifyRefsChanged } = await import('@otlet/core');
    const sync = vi.fn(async () => ok());
    const s = new GitSyncScheduler({ dataRepoRoot: repo, index, intervalMinutes: 15, sshCommand: async () => null, logger, sync: sync as never, debounceMs: 10 });
    await s.start();
    sync.mockClear();
    notifyRefsChanged(repo);
    await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
    s.stop();
  });

  it('a saved conflict survives a restart', async () => {
    const sync = vi.fn(async () => ok({ outcome: 'conflict' }));
    const s = new GitSyncScheduler({ dataRepoRoot: repo, index, intervalMinutes: 15, sshCommand: async () => null, logger, sync: sync as never, debounceMs: 10 });
    await s.runNow();
    s.stop();
    const s2 = make(async () => ok());
    await s2.start();
    expect(s2.getStatus().state).toBe('conflict');
    expect(s2.getStatus().next_run_at).toBeNull();
    s2.stop();
  });

  it('final push: skipped when the queue did not drain or after an error state', async () => {
    const sync = vi.fn(async () => ok({ outcome: 'pushed', pushed: true }));
    const s = new GitSyncScheduler({ dataRepoRoot: repo, index, intervalMinutes: 15, sshCommand: async () => null, logger, sync: sync as never });
    await s.finalPush({ signal: new AbortController().signal, queueIdle: false });
    expect(sync).not.toHaveBeenCalled();
    const aborted = new AbortController();
    aborted.abort();
    await s.finalPush({ signal: aborted.signal, queueIdle: true });
    expect(sync).not.toHaveBeenCalled();
    await s.finalPush({ signal: new AbortController().signal, queueIdle: true });
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync.mock.calls[0]?.[0]).toMatchObject({ networkTimeoutMs: 8000, pushOnly: true });
    // After the final push no new run starts.
    await s.runNow();
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('final push: skipped in an error state', async () => {
    const sync = vi.fn(async () => ok({ outcome: 'offline' }));
    const s = new GitSyncScheduler({ dataRepoRoot: repo, index, intervalMinutes: 15, sshCommand: async () => null, logger, sync: sync as never });
    await s.runNow();
    await s.finalPush({ signal: new AbortController().signal, queueIdle: true });
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('a conflict clears pending timers, so nothing retries until resume', async () => {
    let outcome: SyncResult['outcome'] = 'up-to-date';
    const sync = vi.fn(async () => ok({ outcome }));
    // Story 35.15 — fake timers: "nothing retries" is checked against the clock the scheduler uses.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const s = new GitSyncScheduler({ dataRepoRoot: repo, index, intervalMinutes: 0.001, sshCommand: async () => null, logger, sync: sync as never });
    try {
      await s.start();
      await s.runNow(); // ok → schedules a run in 60 ms
      expect(vi.getTimerCount()).toBeGreaterThan(0); // Story 35.15 review: scheduled on the fake clock
      outcome = 'conflict';
      await s.runNow(); // conflict → timers cleared
      expect(vi.getTimerCount()).toBe(0);
      const calls = sync.mock.calls.length;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sync.mock.calls.length).toBe(calls);
    } finally {
      vi.useRealTimers();
      s.stop();
    }
  });
});

const hasKeygen = (() => {
  try {
    execFileSync('ssh-keygen', ['-?'], { stdio: 'ignore' });
    return true;
  } catch (err) {
    return (err as { status?: number }).status !== undefined; // exits non-zero on -? but exists
  }
})();

describe.skipIf(!hasKeygen)('deploy key', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ancestry-key-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('creates an ed25519 key (0600), pinned known_hosts, and never overwrites without rotate', async () => {
    expect(await readDeployKey(dir)).toBeNull();
    expect(await sshCommandFor(dir)).toBeNull();
    const a = await ensureDeployKey(dir, { comment: 'test' });
    expect(a.public_key).toMatch(/^ssh-ed25519 \S+ test$/);
    expect(a.fingerprint).toBe(fingerprintOf(a.public_key));
    expect(a.fingerprint).toMatch(/^SHA256:/);
    expect((await stat(path.join(dir, 'ssh', 'id_ed25519'))).mode & 0o777).toBe(0o600);
    expect(await readFile(knownHostsPath(dir), 'utf8')).toContain('github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl');
    expect((await ensureDeployKey(dir)).public_key).toBe(a.public_key);
    const b = await ensureDeployKey(dir, { rotate: true });
    expect(b.public_key).not.toBe(a.public_key);
    const cmd = await sshCommandFor(dir);
    expect(cmd).toContain('IdentitiesOnly=yes');
    expect(cmd).toContain('StrictHostKeyChecking=yes');
    expect(cmd).toContain(path.join(dir, 'ssh', 'id_ed25519'));
    // The private key is never part of what we return.
    expect(JSON.stringify(b)).not.toContain('PRIVATE KEY');
  });

  it('pinned keys match the fingerprints GitHub publishes', async () => {
    const { GITHUB_HOST_KEYS } = await import('./github-host-keys.js');
    expect(GITHUB_HOST_KEYS.map(fingerprintOf)).toEqual([
      'SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU',
      'SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM',
      'SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s',
    ]);
  });
});
