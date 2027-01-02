/**
 * Story 35.17 (I-14): the batched branch list answers exactly what
 * `branchStatus` plus `readBranchMeta` per branch answer. Real git, temp repos,
 * invented names.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { onPerf, setPerfEnabledForTests } from '../perf/index.js';
import { git } from './exec.js';
import { branchStatus, MAIN_BRANCH } from './branches.js';
import { listBranchesWithMeta, readBranchMeta } from './branch-open.js';

const GITC = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid'];

describe('listBranchesWithMeta (35.17)', () => {
  let root: string;
  const trees: string[] = [];

  const commit = async (cwd: string, message: string, file?: string) => {
    if (file) {
      await mkdir(path.dirname(path.join(cwd, file)), { recursive: true });
      await writeFile(path.join(cwd, file), `${message}\n`);
      await git(cwd, ['add', '-A']);
    }
    await git(cwd, [...GITC, 'commit', '-q', '--allow-empty', '--allow-empty-message', '--cleanup=verbatim', '-m', message]);
  };
  const branch = async (name: string, steps: Array<[string, string?]>) => {
    const tree = path.join(root, '..', `${path.basename(root)}-${trees.length}`);
    trees.push(tree);
    await git(root, ['worktree', 'add', '-q', '-b', name, tree, MAIN_BRANCH]);
    for (const [message, file] of steps) await commit(tree, message, file);
    await git(root, ['worktree', 'remove', '--force', tree]);
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-branch-list-'));
    await git(root, ['init', '-q', '-b', MAIN_BRANCH]);
    await commit(root, 'start', 'people/a.md');
    await branch('plain-old', [['update_person(x): made before open commits', 'people/b.md']]);
    await branch('hypo/reppot-line', [
      ['branch(open): Reppot line\n\nbranch_title: Reppot line\nbranch_kind: hypo\nbranch_purpose: |\n  Test the Reppot\n  line\nopened_by: owner\nopened_by_id: owner'],
      ['create_person(x): work', 'people/c.md'],
      ['stage(x): a proposal', 'staging/b1/01ARZ3NDEKTSV4RRFFQ69G5FAV.md'],
      ['branch(review): please look\n\nsummary: |\n  All done\nreview_requested_by: owner'],
    ]);
    await branch('ai/agent-run', [
      ['branch(open): Agent run\n\nbranch_title: Agent run\nbranch_kind: ai\nopened_by: agent'],
      ['branch(review): first look'],
      ['update_person(x): more work after the review', 'people/d.md'],
      [''],
      ['branch(update): from main'],
    ]);
    await branch('empty', []);
    // A purpose with a \x01 byte (user text) must not shift other branches' bodies.
    await branch('work/ctrl-char', [['branch(open): Odd\n\nbranch_title: Odd\nbranch_kind: work\nbranch_purpose: |\n  has \u0001 in it\nopened_by: owner']]);
    await commit(root, 'update_person(x): main moves on', 'people/e.md');
    await commit(root, 'update_person(x): and again', 'people/f.md');
    // A ref that is a tag of the same short name must not confuse the names.
    await git(root, ['tag', 'other-tag']);
    // A tag named like a branch: `refname:short` would print `heads/empty`.
    await git(root, ['tag', 'empty']);
  });

  afterAll(async () => {
    setPerfEnabledForTests(undefined);
    await rm(root, { recursive: true, force: true });
    for (const t of trees) await rm(t, { recursive: true, force: true });
  });

  it('gives the same names, order, counts and meta as branchStatus + readBranchMeta', async () => {
    const s = await branchStatus(root);
    const expected = await Promise.all(s.branches.map(async (b) => ({ ...b, meta: await readBranchMeta(root, b.name) })));
    const got = await listBranchesWithMeta(root);
    expect(got.current).toBe(s.current);
    expect(got.branches).toEqual(expected);
    // Sanity on the fixture: the review and empty-subject rules are exercised.
    const hypo = got.branches.find((b) => b.name === 'hypo/reppot-line')!;
    expect(hypo.meta?.review?.requested).toBe(true);
    expect(hypo.meta?.purpose).toBe('Test the Reppot\nline');
    expect(hypo.meta?.pending_proposals).toBe(1);
    const ai = got.branches.find((b) => b.name === 'ai/agent-run')!;
    expect(ai.meta?.review?.requested).toBe(false);
    expect(ai.meta?.changes).toBe(2); // the empty subject counts as a change in the meta…
    expect(ai.ahead).toBe(1); // …but not in `ahead` (as `countWorkSubjects` counts lines)
    expect(got.branches.find((b) => b.name === 'empty')!.behind).toBe(2);
    expect(got.branches.map((b) => b.name)).not.toContain('heads/empty');
    expect(got.branches.find((b) => b.name === 'work/ctrl-char')!.meta?.purpose).toBe('has \u0001 in it');
    expect(hypo.meta?.title).toBe('Reppot line');
  });

  it('reads every branch the same one branch at a time (the bound is an option)', async () => {
    const got = await listBranchesWithMeta(root, { concurrency: 1 });
    expect(got.branches.filter((b) => b.meta === null)).toEqual([]);
  });

  it('uses fewer git calls than the per-branch reads', async () => {
    setPerfEnabledForTests(true);
    let spawns = 0;
    const off = onPerf((e) => {
      if (e.kind === 'span' && e.name.startsWith('git.')) spawns++;
    });
    try {
      const s = await branchStatus(root);
      for (const b of s.branches) await readBranchMeta(root, b.name);
      const before = spawns;
      spawns = 0;
      await listBranchesWithMeta(root);
      expect(spawns).toBeLessThan(before);
      // One for-each-ref, one bodies call, the current branch, and per non-main branch: log, behind, merge-base, diff.
      expect(spawns).toBeLessThanOrEqual(3 + 4 * (s.branches.length - 1));
    } finally {
      off();
      setPerfEnabledForTests(undefined);
    }
  });
});
