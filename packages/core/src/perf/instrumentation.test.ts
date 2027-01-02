import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  IndexDatabase,
  gitAdd,
  gitInit,
  initializeDataRepo,
  newFrontmatterBase,
  newPersonId,
  newRequestId,
  SchemaValidator,
} from '../index.js';
import { git, gitSubcommand, isLockConflict } from '../git/exec.js';
import { withTransaction } from '../transaction/index.js';
import { onPerf, setPerfEnabledForTests, type PerfEvent } from './index.js';

/**
 * Story 25.1 — the instrumentation in git/exec.ts and withTransaction.
 * Real temporary git repos; git is never mocked (project-context rule).
 */

const NOW = '2026-12-23T12:00:00.000Z';
const TEST_IDENTITY = { name: 'Test User', email: 'test@example.com' };

describe('perf instrumentation (Story 25.1)', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;
  let events: PerfEvent[];
  let off: () => void;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-perf-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
    events = [];
    off = onPerf((e) => events.push(e));
  });

  afterEach(async () => {
    off();
    setPerfEnabledForTests(undefined);
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  const spanNames = (): string[] =>
    events.flatMap((e) => (e.kind === 'span' ? [e.name] : []));

  async function writeOnePerson(): Promise<boolean> {
    const id = newPersonId();
    const result = await withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        meta: {
          operation: 'create_person',
          scope: 'person',
          summary: 'Add a test person',
          requestId: newRequestId(),
          provenance: { kind: 'human' },
        },
        identity: TEST_IDENTITY,
        now: () => NOW,
      },
      (tx) =>
        tx.writeEntity('person', {
          frontmatter: {
            ...newFrontmatterBase({ id, type: 'person', schemaVersion: 1, now: NOW, by: { kind: 'human' } }),
            display_name: 'Test, Person',
          },
          body: '# Test Person\n',
        }),
    );
    return result.ok;
  }

  it('labels git spans by subcommand, skipping -c pairs', () => {
    expect(gitSubcommand(['-c', 'user.name=x', '-c', 'user.email=y', 'commit', '-m', 'm'])).toBe('commit');
    expect(gitSubcommand(['add', '--', 'a'])).toBe('add');
    expect(gitSubcommand(['-C', '/repo', '--no-pager', 'log', '-1'])).toBe('log');
    expect(gitSubcommand([])).toBe('unknown');
  });

  it('recognises lock-conflict output', () => {
    expect(isLockConflict("fatal: Unable to create '/r/.git/index.lock': File exists.")).toBe(true);
    expect(isLockConflict('Another git process seems to be running in this repository')).toBe(true);
    expect(isLockConflict('fatal: pathspec did not match any files')).toBe(false);
    expect(isLockConflict("error: cannot lock ref 'refs/heads/main': is at abc but expected def")).toBe(true);
  });

  it('emits nothing when perf mode is off', async () => {
    setPerfEnabledForTests(false);
    expect(await writeOnePerson()).toBe(true);
    expect(events).toEqual([]);
  });

  it('emits every transaction phase and the git subcommands for one write', async () => {
    setPerfEnabledForTests(true);
    expect(await writeOnePerson()).toBe(true);
    const names = spanNames();
    for (const n of [
      'tx.idempotency',
      'tx.user_fn',
      'tx.validate',
      'tx.fs_write',
      'tx.index',
      'tx.git',
      'tx.record',
      'tx.listeners',
      'tx.total',
      'git.add',
      'git.commit',
      'git.log', // the commit's sha, parent and changed paths in one call (35.17 review)
    ]) {
      expect(names, n).toContain(n);
    }
  });

  it('counts a lock conflict and still throws the original error format', async () => {
    setPerfEnabledForTests(true);
    await writeFile(path.join(dataRoot, 'note.txt'), 'x\n');
    await writeFile(path.join(dataRoot, '.git', 'index.lock'), '');
    await expect(gitAdd(dataRoot, ['note.txt'])).rejects.toThrow(/^git add failed \(exit/);
    const counts = events.filter((e) => e.kind === 'count' && e.name === 'git.lock_conflict');
    expect(counts).toHaveLength(1);
    const errSpan = events.find(
      (e) => e.kind === 'span' && e.name === 'git.add' && e.labels?.outcome === 'error',
    );
    expect(errSpan).toBeDefined();
  });

  it('counts a rollback reset when the commit fails because the index is locked', async () => {
    setPerfEnabledForTests(true);
    // A first commit so HEAD exists for the reset.
    expect(await writeOnePerson()).toBe(true);
    events.length = 0;
    await writeFile(path.join(dataRoot, '.git', 'index.lock'), '');
    expect(await writeOnePerson()).toBe(false);
    const resets = events.filter((e) => e.kind === 'count' && e.name === 'tx.rollback_restore');
    expect(resets.map((e) => (e.kind === 'count' ? e.labels?.reason : undefined))).toEqual(['git']);
    const failedSpan = events.find((e) => e.kind === 'span' && e.name === 'tx.failed');
    expect(failedSpan?.kind === 'span' ? failedSpan.labels : undefined).toEqual({ stage: 'git' });
    expect(spanNames()).not.toContain('tx.total');
    expect(events.some((e) => e.kind === 'count' && e.name === 'git.lock_conflict')).toBe(true);
    // The plain git wrapper still works once the lock is gone.
    await rm(path.join(dataRoot, '.git', 'index.lock'));
    await expect(git(dataRoot, ['status', '--porcelain'])).resolves.toBeTypeOf('string');
  });
});
