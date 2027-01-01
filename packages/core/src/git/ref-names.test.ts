import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git } from './exec.js';
import { createBranch, discardBranch, listDiscardedBranches, validBranchName } from './branches.js';
import { createSnapshot } from './snapshots.js';
import { BRANCH_NAME_INPUT_MAX, BRANCH_NAME_MAX, existingBranchName, isBranchNameShape, isNewBranchNameBasic, RESERVED_BRANCH_PREFIX, SNAPSHOT_SLUG_PATTERN } from './ref-names.js';
import { makeTestRepo, type TestRepo } from './test-repo.js';

describe('ref-names (Story 35.11): one copy of the name rules', () => {
  it('reserved prefixes are the tag namespaces', () => {
    for (const n of ['snap/x', 'discarded/x/1', 'merged/x/1']) expect(RESERVED_BRANCH_PREFIX.test(n)).toBe(true);
    for (const n of ['snapx', 'x/snap/y', 'main', 'work/a']) expect(RESERVED_BRANCH_PREFIX.test(n)).toBe(false);
  });

  it('snapshot slugs: lower-case letters, digits, inner dashes, up to 60', () => {
    for (const s of ['a', 'before-dna', '0', 'a'.repeat(60)]) expect(SNAPSHOT_SLUG_PATTERN.test(s)).toBe(true);
    for (const s of ['', '-a', 'a-', 'A', 'a_b', 'a'.repeat(61), 'a/b']) expect(SNAPSHOT_SLUG_PATTERN.test(s)).toBe(false);
  });

  it('a new branch name: 1–100 characters, no leading dash, no whitespace', () => {
    expect(BRANCH_NAME_MAX).toBe(100);
    expect(isNewBranchNameBasic('a'.repeat(100))).toBe(true);
    for (const n of ['', 'a'.repeat(101), '-x', 'a b', 'a\u00a0b', 'a\tb']) expect(isNewBranchNameBasic(n)).toBe(false);
  });

  it('an existing branch name follows git, up to the input bound', () => {
    expect(existingBranchName('a'.repeat(150))).toBe(true);
    expect(existingBranchName('a'.repeat(BRANCH_NAME_INPUT_MAX))).toBe(true);
    expect(existingBranchName('a'.repeat(BRANCH_NAME_INPUT_MAX + 1))).toBe(false);
    for (const n of ['main~1', 'a..b', '@', 'HEAD', '-x', 'a b', 'x.lock', '']) expect(existingBranchName(n)).toBe(false);
    expect(isBranchNameShape('work/anna')).toBe(true);
  });
});

describe('existing branches over 100 characters (Story 35.11, deferred from 35.6)', () => {
  let repo: TestRepo;
  const long = `work/${'l'.repeat(150)}`;
  const identity = { name: 'T', email: 't@example.invalid' };

  beforeEach(async () => {
    repo = await makeTestRepo();
    await git(repo.root, ['branch', long]);
  });
  afterEach(async () => {
    await repo.cleanup();
  });

  it('the app still refuses to create one', async () => {
    expect(await validBranchName(repo.root, `x${'l'.repeat(150)}`)).toBe(false);
    await expect(createBranch(repo.root, `x${'l'.repeat(150)}`)).rejects.toMatchObject({ status: 400, code: 'invalid_branch' });
  });

  it('a snapshot can be taken of it', async () => {
    const snap = await createSnapshot(repo.root, { title: 'Long branch', reasoning: 'Before the test.', at: long, by: 'owner', provenance: { kind: 'human' }, identity });
    expect(snap.commit).toBe(await repo.head());
  });

  it('its discarded tag can be looked up', async () => {
    const { discarded_tag } = await discardBranch(repo.root, long, { reasoning: 'not needed', by: 'owner', identity, forget: async () => undefined });
    const [found] = await listDiscardedBranches(repo.root, { tag: discarded_tag });
    expect(found).toMatchObject({ tag: discarded_tag, branch: long, reasoning: 'not needed' });
  });
});
