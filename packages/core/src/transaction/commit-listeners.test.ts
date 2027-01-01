import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IndexDatabase,
  initializeDataRepo,
  newFrontmatterBase,
  newPersonId,
  newRequestId,
  SchemaValidator,
  gitInit,
} from '../index.js';
import { withTransaction, onCommitted, type CommitInfo } from './index.js';

const NOW = '2026-12-20T10:00:00.000Z';

describe('Story 21.1 — commit listeners', () => {
  let dataRoot: string;
  let idx: IndexDatabase;
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });
  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-commit-'));
    await initializeDataRepo(dataRoot);
    await gitInit(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });
  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  const person = (id: string, name: string) => ({
    frontmatter: {
      ...newFrontmatterBase({ id, type: 'person', schemaVersion: 1, now: NOW, by: { kind: 'human' } }),
      display_name: name,
    },
    body: '',
  });

  const run = (requestId: string, fn: Parameters<typeof withTransaction>[1]) =>
    withTransaction(
      {
        dataRepoRoot: dataRoot,
        index: idx,
        validator,
        meta: { operation: 'create_person', scope: 'person', summary: 's', requestId, provenance: { kind: 'human' }, reasoning: 'r' },
        identity: { name: 'T', email: 't@example.com' },
        now: () => NOW,
      },
      fn,
    );

  it('fires once after a successful write, with what changed', async () => {
    const seen: CommitInfo[] = [];
    const off = onCommitted(dataRoot, (i) => seen.push(i));
    const id = newPersonId();
    const requestId = newRequestId();
    const res = await run(requestId, (tx) => tx.writeEntity('person', person(id, 'Walsh, Patrick')));
    off();
    expect(res.ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      operation: 'create_person',
      requestId,
      provenance: { kind: 'human' },
      changes: [{ type: 'person', id, op: 'upsert' }],
      stagedWrites: [],
    });
    expect(seen[0]!.commitSha).toBeTruthy();
    expect(res.changes).toEqual([{ type: 'person', id, op: 'upsert' }]);
  });

  it('does not fire on failure or on an idempotent replay', async () => {
    const listener = vi.fn();
    const off = onCommitted(dataRoot, listener);
    const bad = await run(newRequestId(), (tx) =>
      tx.writeEntity('person', { frontmatter: { id: 'nope', type: 'person' } as never, body: '' }),
    );
    expect(bad.ok).toBe(false);
    expect(listener).not.toHaveBeenCalled();

    const rid = newRequestId();
    await run(rid, (tx) => tx.writeEntity('person', person(newPersonId(), 'A')));
    await run(rid, (tx) => tx.writeEntity('person', person(newPersonId(), 'B')));
    off();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('a throwing listener does not fail the write or silence others', async () => {
    const other = vi.fn();
    const off1 = onCommitted(dataRoot, () => {
      throw new Error('boom');
    });
    const off2 = onCommitted(dataRoot, other);
    const res = await run(newRequestId(), (tx) => tx.writeEntity('person', person(newPersonId(), 'C')));
    off1();
    off2();
    expect(res.ok).toBe(true);
    expect(other).toHaveBeenCalledTimes(1);
  });

  it('listeners are per data repo, and unsubscribe stops them', async () => {
    const elsewhere = vi.fn();
    const offElsewhere = onCommitted(path.join(dataRoot, '..', 'other-repo'), elsewhere);
    const here = vi.fn();
    const off = onCommitted(dataRoot, here);
    off();
    await run(newRequestId(), (tx) => tx.writeEntity('person', person(newPersonId(), 'D')));
    offElsewhere();
    expect(here).not.toHaveBeenCalled();
    expect(elsewhere).not.toHaveBeenCalled();
  });
});

describe('Story 29.4 — branch worktree roots announce to main', () => {
  it('re-keys a worktree notification to main and tags the branch; unregistering stops it', async () => {
    const { notifyCommitted, registerBranchRoot, unregisterBranchRoot } = await import('./commit-listeners.js');
    const main = path.join(tmpdir(), 'ancestry-main-root');
    const wt = path.join(tmpdir(), 'ancestry-wt-root');
    const seen: CommitInfo[] = [];
    const off = onCommitted(main, (i) => seen.push(i));
    const info: CommitInfo = { changes: [], stagedWrites: [], operation: 'x', requestId: 'r', provenance: { kind: 'human' } };
    registerBranchRoot(wt, main, 'dev');
    notifyCommitted(wt, info);
    notifyCommitted(main, info);
    unregisterBranchRoot(wt);
    notifyCommitted(wt, info);
    off();
    expect(seen.map((i) => i.branch)).toEqual(['dev', undefined]);
  });
});
