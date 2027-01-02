import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { git } from './exec.js';
import { BRANCH_NAME_INPUT_MAX, isBranchNameShape } from './branches.js';
import { openBranch } from './branch-open.js';
import { workspaceBranchName } from '../auth/store.js';
import { makeTestRepo, type TestRepo } from './test-repo.js';

const run = promisify(execFile);

/** What git itself says about a branch name (the rule an existing branch was made under). */
async function gitAccepts(name: string): Promise<boolean> {
  try {
    await run('git', ['check-ref-format', '--branch', name]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Review 35.6 — `isBranchNameShape` guards branch names in request bodies,
 * headers and tool arguments. It must never lock anyone out of a branch that
 * exists: every name the app makes, and every name git lets someone make
 * outside the app, passes; only names git refuses (revision syntax among
 * them) and `@`/`HEAD` are refused.
 */
describe('isBranchNameShape: every existing branch stays reachable (review 35.6)', () => {
  let repo: TestRepo;
  const identity = { name: 'T', email: 't@example.invalid' };
  const agent = { kind: 'agent' as const, model: 'claude-test', version: '1', prompt_template_id: 'x-v1' };
  const human = { kind: 'human' as const };
  const longTitle = `Briefe der Familie Reppot aus Königsberg ${'und Umgebung '.repeat(12)}`.slice(0, 200);

  beforeAll(async () => {
    repo = await makeTestRepo();
  });
  afterAll(async () => {
    await repo.cleanup();
  });

  it('accepts every name openBranch makes (ai/, hypo/, work/, plain; long, non-Latin and dotted titles)', async () => {
    const opened = [
      await openBranch(repo.root, { title: 'Smith import (1890–1920)', kind: 'ai', principal: 'Claude Desktop', by: 'Claude Desktop', provenance: agent, identity }),
      await openBranch(repo.root, { title: longTitle, kind: 'ai', principal: 'Ärztin Zoë', by: 'Ärztin Zoë', provenance: agent, identity }),
      await openBranch(repo.root, { title: 'Письма семьи', kind: 'ai', principal: 'токен', by: 'токен', provenance: agent, identity }),
      await openBranch(repo.root, { title: 'Otto is the father', kind: 'hypo', by: 'owner', provenance: human, identity }),
      await openBranch(repo.root, { title: 'x', name: 'hypo/otto.v2', kind: 'hypo', by: 'owner', provenance: human, identity }),
      await openBranch(repo.root, { title: longTitle, kind: 'work', principal: 'anna.reppot', by: 'anna.reppot', provenance: human, identity }),
      await openBranch(repo.root, { title: 'x', name: 'work/anna_r-1/notes.2027', kind: 'work', by: 'anna_r-1', provenance: human, identity }),
      await openBranch(repo.root, { title: 'Try things', kind: 'plain', by: 'owner', provenance: human, identity }),
      await openBranch(repo.root, { title: 'x', name: 'v1.5', kind: 'plain', by: 'owner', provenance: human, identity }),
      await openBranch(repo.root, { title: 'x', name: 'zweig-müller#1@home', kind: 'plain', by: 'owner', provenance: human, identity }),
    ];
    for (const b of opened) expect(isBranchNameShape(b.name), b.name).toBe(true);
    // And every branch the repo now has, read back from git.
    const heads = (await git(repo.root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/'])).split('\n').filter(Boolean);
    expect(heads.length).toBeGreaterThanOrEqual(opened.length);
    for (const h of heads) expect(isBranchNameShape(h), h).toBe(true);
  });

  it.each([
    ['a workspace', workspaceBranchName('anna.reppot')],
    ['a workspace with digits and dashes', workspaceBranchName('r-2_x')],
    ['a snapshot (open from)', 'snap/before-the-import'],
    ['a discarded tag', 'discarded/ai/claude/smith-import/20270101T120000Z'],
    ['a merged tag', 'merged/hypo/otto/20270101T120000Z'],
    ['150 characters (older versions, the git CLI)', `feature/${'a'.repeat(142)}`],
    ['300 characters over several folders', `${'folder/'.repeat(40)}${'x'.repeat(20)}`],
    ['a no-break space (git refuses ASCII space only)', 'anna\u00a0reppot'],
    ['an ideographic space', 'a\u3000b'],
    ['an at-sign inside', 'x@y'],
    ['braces, comma, apostrophe, hash', "{o'brien},#1"],
    ['a trailing lock-like word without the dot', 'unlock'],
  ])('accepts %s', async (_what, name) => {
    expect(await gitAccepts(name), `git accepts ${name}`).toBe(true);
    expect(isBranchNameShape(name)).toBe(true);
  });

  it('a branch git made outside the app, 300 characters long, is accepted', async () => {
    const name = `${'outside/'.repeat(30)}${'y'.repeat(60)}`;
    await git(repo.root, ['branch', name, 'main']);
    expect(name.length).toBeGreaterThan(200);
    expect(isBranchNameShape(name)).toBe(true);
  });

  it('agrees with `git check-ref-format --branch` (revision syntax is what git refuses)', async () => {
    const candidates = [
      'dev', 'main~1', 'HEAD^', 'a..b', 'x@{1}', '-x', '/x', '.x', 'x/', 'x.', 'a//b', 'a/.b', 'x.lock', 'a.lock/b',
      'a b', 'a:b', 'a?', 'a*', 'a[', 'a\\b', 'a\tb', 'a\u007fb', 'a\u0001b', 'ai/claude/x', 'work/u/main', 'hypo/x.y', 'x@y', 'über/straße',
    ];
    for (const n of candidates) expect(isBranchNameShape(n), JSON.stringify(n)).toBe(await gitAccepts(n));
  });

  it('refuses revision shorthands git would resolve (@, HEAD), empty and over-long input, non-strings', () => {
    for (const n of ['@', 'HEAD', '', 'x'.repeat(BRANCH_NAME_INPUT_MAX + 1)]) expect(isBranchNameShape(n), n.slice(0, 20)).toBe(false);
    expect(isBranchNameShape('x'.repeat(BRANCH_NAME_INPUT_MAX))).toBe(true);
    expect(isBranchNameShape(undefined)).toBe(false);
    expect(isBranchNameShape(3)).toBe(false);
  });
});
