import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git } from './exec.js';
import { gitRevert, RevertRefusedError } from './log.js';
import { repoLayout, writeRepoLayout } from '../canonical-store/layout.js';
import { reshardForTests } from '../canonical-store/reshard-for-tests.js';

/** Story 26.6 — gitRevert refuses to cross the reshard, and refuses merges. */

const ID = { name: 't', email: 't@example.com' };
const P = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';

describe('gitRevert across the reshard (Story 26.6)', () => {
  let repo: string;
  const commit = async (msg: string) => {
    await git(repo, ['add', '-A']);
    await git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-q', '-m', msg]);
    return git(repo, ['rev-parse', 'HEAD']);
  };
  const put = async (rel: string, text: string) => {
    await mkdir(path.dirname(path.join(repo, rel)), { recursive: true });
    await writeFile(path.join(repo, rel), text);
  };
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'revert-layout-'));
    await git(repo, ['init', '-q', '-b', 'main']);
  });
  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('flat repo: reverting a flat entity change works as before', async () => {
    await put(`people/${P}.md`, 'a\n');
    await commit('one');
    await put(`people/${P}.md`, 'b\n');
    const two = await commit('two');
    await gitRevert(repo, two, ID);
    expect(await readFile(path.join(repo, 'people', `${P}.md`), 'utf8')).toBe('a\n');
  });

  it('bucketed repo: a commit from before the reshard that touches flat entity paths is refused', async () => {
    await put(`people/${P}.md`, 'a\n');
    await commit('one');
    await put(`people/${P}.md`, 'b\n');
    const two = await commit('two');
    await put('reports/r.md', 'x\n');
    const report = await commit('report (pre-reshard, no entity file)');
    await reshardForTests(repo);
    const reshard = await commit('reshard');
    const err = await gitRevert(repo, two, ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RevertRefusedError);
    expect(err).toMatchObject({ reason: 'across_reshard', message: expect.stringMatching(/predates the move to bucket folders.*people\/P-/) });
    expect(await git(repo, ['rev-parse', 'HEAD'])).toBe(reshard); // nothing changed
    // A pre-reshard commit that touched no entity file is still revertable.
    await gitRevert(repo, report, ID);
    await expect(readFile(path.join(repo, 'reports', 'r.md'))).rejects.toThrow();
  });

  it('a post-reshard commit that removed an old flat copy is refused with the right reason (owner decision)', async () => {
    await put(`people/${P}.md`, 'a\n');
    await commit('one');
    await writeRepoLayout(repo, 'bucketed-v1');
    await commit('marker only; file still flat');
    await mkdir(path.join(repo, 'people', 'X'), { recursive: true });
    await git(repo, ['mv', `people/${P}.md`, `people/X/${P}.md`]);
    const moved = await commit('edit moved the record out of the flat layout');
    await expect(gitRevert(repo, moved, ID)).rejects.toMatchObject({ reason: 'across_reshard', message: expect.stringMatching(/made after the move to bucket folders and removed 1 old flat copy/) });
  });

  it('a flat repo refuses a commit that touches bucket folders; an uncommitted marker change is refused; a non-hex sha is refused', async () => {
    await put(`people/X/${P}.md`, 'a\n');
    const odd = await commit('bucketed path in a flat repo');
    await expect(gitRevert(repo, odd, ID)).rejects.toMatchObject({ reason: 'across_reshard', message: expect.stringMatching(/uses the flat layout/) });
    await put('notes.txt', 'n\n');
    const plain = await commit('plain');
    await writeRepoLayout(repo, 'bucketed-v1'); // written, not committed
    await expect(gitRevert(repo, plain, ID)).rejects.toMatchObject({ reason: 'layout_uncommitted' });
    await expect(gitRevert(repo, '--all', ID)).rejects.toMatchObject({ reason: 'invalid_commit' });
    await expect(gitRevert(repo, 'HEAD', ID)).rejects.toMatchObject({ reason: 'invalid_commit' });
  });

  it('reverting the marker commit refreshes the layout the app uses', async () => {
    await put(`people/${P}.md`, 'a\n');
    await commit('one');
    await writeRepoLayout(repo, 'bucketed-v1');
    const marker = await commit('marker');
    expect(repoLayout(repo)).toBe('bucketed-v1');
    await gitRevert(repo, marker, ID);
    expect(repoLayout(repo)).toBe('flat');
  });

  it('bucketed repo: reverting a commit made after the reshard works', async () => {
    await put(`people/${P}.md`, 'a\n');
    await commit('one');
    await reshardForTests(repo);
    await commit('reshard');
    await put(`people/X/${P}.md`, 'b\n');
    const after = await commit('after');
    await gitRevert(repo, after, ID);
    expect(await readFile(path.join(repo, 'people', 'X', `${P}.md`), 'utf8')).toBe('a\n');
  });

  it('a merge commit is refused with a clear message', async () => {
    await put('a.md', 'a\n');
    await commit('base');
    await git(repo, ['checkout', '-q', '-b', 'side']);
    await put('b.md', 'b\n');
    await commit('side');
    await git(repo, ['checkout', '-q', 'main']);
    await put('c.md', 'c\n');
    await commit('main');
    await git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'merge', '-q', '--no-edit', 'side']);
    const merge = await git(repo, ['rev-parse', 'HEAD']);
    await expect(gitRevert(repo, merge, ID)).rejects.toMatchObject({ reason: 'merge_commit', message: expect.stringMatching(/is a merge/) });
  });

  it('the marker alone decides: a bucketed marker at HEAD with flat history', async () => {
    await put(`people/${P}.md`, 'a\n');
    const one = await commit('one');
    await writeRepoLayout(repo, 'bucketed-v1');
    await commit('marker');
    await expect(gitRevert(repo, one, ID)).rejects.toBeInstanceOf(RevertRefusedError);
  });
});
