import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git } from './exec.js';
import { createBranch, discardBranch, listDiscardedBranches, validBranchName } from './branches.js';
import { createSnapshot } from './snapshots.js';
import { resolveBranchTip, resolveDiffRef } from './diff.js';
import { planMerge } from './merge.js';
import {
  BRANCH_NAME_INPUT_MAX,
  BRANCH_NAME_MAX,
  existingBranchName,
  existingDiscardedTagName,
  isBranchNameShape,
  isNewBranchNameBasic,
  isTagNameShape,
  PUSH_NAME_MAX_BYTES,
  pushableBranchName,
  RESERVED_BRANCH_PREFIX,
  SNAPSHOT_SLUG_PATTERN,
  TAG_NAME_INPUT_MAX,
} from './ref-names.js';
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
    const atBound = Array.from({ length: 5 }, () => 'p'.repeat(204)).join('/');
    expect(atBound).toHaveLength(BRANCH_NAME_INPUT_MAX);
    expect(existingBranchName(atBound)).toBe(true);
    expect(existingBranchName(`${atBound}e`)).toBe(false);
    for (const n of ['main~1', 'a..b', '@', 'HEAD', '-x', 'a b', 'x.lock', '']) expect(existingBranchName(n)).toBe(false);
    expect(isBranchNameShape('work/anna')).toBe(true);
  });

  it('a long existing name keeps each part within 255 bytes; names up to 100 characters as before (review)', () => {
    const cjk = '枝'.repeat(90); // 270 UTF-8 bytes in one part
    expect(existingBranchName(cjk)).toBe(true); // ≤ 100 characters: the rule it always had
    expect(existingBranchName(`work/${cjk}/more-than-a-hundred`)).toBe(false);
    expect(existingBranchName(`work/${'x'.repeat(255)}`)).toBe(true);
    expect(existingBranchName(`work/${'x'.repeat(256)}`)).toBe(false);
    const parts = `work/${Array.from({ length: 4 }, () => 'p'.repeat(250)).join('/')}`; // 1,009 characters
    expect(existingBranchName(parts)).toBe(true);
  });

  it('tags of reachable branches stay reachable: the tag bound leaves room for the folder and the time (review)', () => {
    expect(TAG_NAME_INPUT_MAX).toBeGreaterThanOrEqual(BRANCH_NAME_INPUT_MAX + 44);
    const branch = `work/${Array.from({ length: 4 }, () => 'p'.repeat(254)).join('/')}`; // 1,024 characters
    expect(existingBranchName(branch)).toBe(true);
    const tag = `discarded/${branch}/2027-01-01T10-00-00-000Z`;
    expect(isTagNameShape(tag)).toBe(true);
    expect(isBranchNameShape(tag)).toBe(false);
    expect(existingDiscardedTagName(tag)).toBe(true);
    expect(existingDiscardedTagName('discarded/x')).toBe(true); // a hand-made tag, as before
    for (const t of ['merged/x/1', 'discarded/a..b/1', `discarded/${'x'.repeat(300)}/1`]) expect(existingDiscardedTagName(t)).toBe(false);
  });

  it('the refs backup sends names of at most 255 bytes (review)', () => {
    expect(PUSH_NAME_MAX_BYTES).toBe(255);
    expect(pushableBranchName(`a${'b'.repeat(150)}`)).toBe(true);
    expect(pushableBranchName('x'.repeat(255))).toBe(true);
    expect(pushableBranchName('x'.repeat(256))).toBe(false);
    expect(pushableBranchName(`${'a'.repeat(200)}/${'b'.repeat(54)}`)).toBe(true);
    expect(pushableBranchName(`${'a'.repeat(200)}/${'b'.repeat(55)}`)).toBe(false);
    expect(pushableBranchName('ä'.repeat(100))).toBe(true);
    expect(pushableBranchName(`${'ä'.repeat(100)}/${'ä'.repeat(30)}`)).toBe(false);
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

  it('it can be planned for a merge; a long name with a part over 255 bytes is refused with 400, not a later failure', async () => {
    const plan = await planMerge(repo.root, long);
    expect(plan).toMatchObject({ branch: long });
    await expect(resolveBranchTip(repo.root, `work/${'枝'.repeat(90)}/${'l'.repeat(20)}`)).rejects.toMatchObject({ status: 400, code: 'invalid_ref' });
  });

  it('a discarded tag of a branch near the input bound is looked up, not refused as a bad name', async () => {
    const tag = `discarded/work/${Array.from({ length: 4 }, () => 'p'.repeat(254)).join('/')}/2027-01-01T10-00-00-000Z`;
    await expect(resolveDiffRef(repo.root, tag)).rejects.toMatchObject({ status: 404, code: 'unknown_ref' });
  });

  it('its discarded tag can be looked up', async () => {
    const { discarded_tag } = await discardBranch(repo.root, long, { reasoning: 'not needed', by: 'owner', identity, forget: async () => undefined });
    const [found] = await listDiscardedBranches(repo.root, { tag: discarded_tag });
    expect(found).toMatchObject({ tag: discarded_tag, branch: long, reasoning: 'not needed' });
  });
});
