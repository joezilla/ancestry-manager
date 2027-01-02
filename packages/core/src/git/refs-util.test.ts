import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git } from './exec.js';
import {
  candidatePaths,
  countsOrZero,
  countWorkCommitsAhead,
  countWorkSubjects,
  findIndentedBlock,
  indentBlock,
  isAncestor,
  isWorkSubject,
  leftRightCounts,
  oneLine,
  provenanceLines,
  readIndentedBlock,
  readKeyLine,
  revParse,
  revParseCommit,
  withMessageFile,
  withScratchMessage,
  workCommitsAhead,
} from './refs-util.js';
import { commitTestPlace, makeTestRepo, TEST_GIT, testPlaceId, type TestRepo } from './test-repo.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const commitEmpty = async (root: string, subject: string) => {
  await git(root, [...TEST_GIT, 'commit', '-q', '--allow-empty', '-m', subject]);
  return (await git(root, ['rev-parse', 'HEAD'])).trim();
};

describe('refs-util git helpers (Story 35.11)', () => {
  let repo: TestRepo;
  beforeEach(async () => {
    repo = await makeTestRepo();
  });
  afterEach(async () => {
    await repo.cleanup();
  });

  it('revParse: the commit a ref names, else null', async () => {
    const head = await repo.head();
    expect(await revParse(repo.root, 'refs/heads/main')).toBe(head);
    expect(await revParse(repo.root, 'HEAD')).toBe(head);
    expect(await revParse(repo.root, 'refs/heads/nope')).toBeNull();
    expect(await revParse(repo.root, 'main~5')).toBeNull();
  });

  it('revParseCommit: full SHAs only, options never read as options', async () => {
    const head = await repo.head();
    expect(await revParseCommit(repo.root, 'refs/heads/main')).toBe(head);
    expect(await revParseCommit(repo.root, head.slice(0, 10))).toBe(head);
    expect(await revParseCommit(repo.root, '--all')).toBeNull();
    expect(await revParseCommit(repo.root, 'nope')).toBeNull();
  });

  it('isAncestor: true for an ancestor and the commit itself, false otherwise and on bad input', async () => {
    const first = await repo.head();
    const second = await repo.write(testPlaceId(2), 'Zweitdorf');
    expect(await isAncestor(repo.root, first, second)).toBe(true);
    expect(await isAncestor(repo.root, second, second)).toBe(true);
    expect(await isAncestor(repo.root, second, first)).toBe(false);
    expect(await isAncestor(repo.root, 'nope', second)).toBe(false);
  });

  it('leftRightCounts: commits on each side; git errors propagate', async () => {
    const base = await repo.head();
    await git(repo.root, ['branch', 'side']);
    await repo.write(testPlaceId(2), 'Zweitdorf');
    await repo.write(testPlaceId(3), 'Drittdorf');
    await git(repo.root, ['checkout', '-q', 'side']);
    await commitTestPlace(repo.root, testPlaceId(4), 'Vierdorf');
    await git(repo.root, ['checkout', '-q', 'main']);
    expect(await leftRightCounts(repo.root, 'refs/heads/main', 'refs/heads/side')).toEqual({ ahead: 2, behind: 1 });
    expect(await leftRightCounts(repo.root, base, base)).toEqual({ ahead: 0, behind: 0 });
    await expect(leftRightCounts(repo.root, 'HEAD', 'refs/heads/nope')).rejects.toThrow(/git rev-list failed/);
  });

  it('work commits ahead: open, review and update commits left out; 0 for main and unknown branches', async () => {
    await git(repo.root, ['checkout', '-q', '-b', 'dev']);
    await commitEmpty(repo.root, 'branch(open): Dev');
    await commitTestPlace(repo.root, testPlaceId(2), 'Zweitdorf');
    await commitEmpty(repo.root, 'branch(update): from main');
    await commitEmpty(repo.root, 'branch(review): look');
    await commitEmpty(repo.root, 'edit(person): a change');
    await git(repo.root, ['checkout', '-q', 'main']);
    expect(await workCommitsAhead(repo.root, 'dev')).toBe(2);
    expect(await workCommitsAhead(repo.root, 'main')).toBe(0);
    expect(await workCommitsAhead(repo.root, 'nope')).toBe(0);
    expect(countWorkSubjects('branch(open): a\nedit: b\n\nbranch(review): c\nbranch(update): d\nmerge(x): y\n')).toBe(2);
    // An empty subject is a commit that changed something (readBranchMeta counts it);
    // countWorkSubjects drops empty lines, which separate `git log` output.
    expect(isWorkSubject('')).toBe(true);
    expect(countWorkSubjects('\n\n')).toBe(0);
    expect(isWorkSubject('branch(openx): y')).toBe(true);
  });

  it('countWorkCommitsAhead: a git failure propagates (the branch list then shows 0/0 for both counts)', async () => {
    await git(repo.root, ['checkout', '-q', '-b', 'dev']);
    await commitEmpty(repo.root, 'edit(person): a change');
    await git(repo.root, ['checkout', '-q', 'main']);
    expect(await countWorkCommitsAhead(repo.root, 'dev')).toBe(1);
    expect(await countWorkCommitsAhead(repo.root, 'main')).toBe(0);
    await expect(countWorkCommitsAhead(repo.root, 'nope')).rejects.toThrow(/git log failed/);
  });

  it('countsOrZero: an unreadable count is 0 (the sync rule), real counts unchanged', () => {
    expect(countsOrZero({ ahead: Number.NaN, behind: Number.NaN })).toEqual({ ahead: 0, behind: 0 });
    expect(countsOrZero({ ahead: 3, behind: 1 })).toEqual({ ahead: 3, behind: 1 });
  });
});

describe('refs-util pure helpers (Story 35.11)', () => {
  it('candidatePaths: flat then bucketed', () => {
    const id = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
    const paths = candidatePaths('person', id);
    expect(paths[0]).toBe(`people/${id}.md`);
    expect(paths).toHaveLength(2);
    expect(paths[1]).toMatch(new RegExp(`^people/.+/${id}\\.md$`));
  });

  it('withMessageFile: a private 0600 file with the exact text, removed afterwards (also on error)', async () => {
    let seen = '';
    const text = 'subject\n\nreasoning: |\n  Grüße\n';
    const out = await withMessageFile(text, async (file) => {
      seen = file;
      expect(await readFile(file, 'utf8')).toBe(text);
      expect((await stat(file)).mode & 0o777).toBe(0o600);
      expect((await stat(path.dirname(file))).mode & 0o077).toBe(0);
      return 42;
    });
    expect(out).toBe(42);
    expect(existsSync(path.dirname(seen))).toBe(false);
    await expect(
      withMessageFile('x', async (file) => {
        seen = file;
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(existsSync(path.dirname(seen))).toBe(false);
  });

  it('withScratchMessage: the folder exists before the message is written', async () => {
    let dir = '';
    await withScratchMessage(async (write) => {
      const file = await write('later');
      dir = path.dirname(file);
      expect(await readFile(file, 'utf8')).toBe('later');
    });
    expect(existsSync(dir)).toBe(false);
  });

  it('oneLine: whitespace runs become one space; control characters only with controls: true', () => {
    // Branch-open and snapshot messages keep the old whitespace-only rule (a retry matches the commit it wrote).
    expect(oneLine('  Anna \n Reppot\t\x01x\x7f ')).toBe('Anna Reppot \x01x\x7f');
    expect(oneLine('  Anna \n Reppot\t\x01x\x7f ', { controls: true })).toBe('Anna Reppot x');
    expect(oneLine('')).toBe('');
    expect(provenanceLines({ kind: 'agent', model: 'm\x01', version: '1', prompt_template_id: 'p' })).toContain('model: m\x01\n');
  });

  it('is a leaf module: no import from a module that imports the ref code', () => {
    const src = readFileSync(fileURLToPath(new URL('./refs-util.ts', import.meta.url)), 'utf8');
    const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).sort();
    expect(imports).toEqual(['../canonical-store/paths.js', '../types/id.js', './exec.js', './ref-names.js', 'node:fs/promises', 'node:os', 'node:path']);
  });

  it('indentBlock: two spaces; trailing whitespace dropped unless kept', () => {
    expect(indentBlock('a  \n\nb')).toBe('  a\n  \n  b');
    expect(indentBlock('a  \nb', { trimEnd: false })).toBe('  a  \n  b');
  });

  it('provenanceLines: human and agent', () => {
    expect(provenanceLines({ kind: 'human' })).toBe('provenance: human');
    expect(provenanceLines({ kind: 'agent', model: 'm\nx', version: '1', prompt_template_id: 'p' })).toBe('provenance:\n  kind: agent\n  model: m x\n  version: 1\n  prompt_template_id: p');
  });

  it('indented blocks: read back what indentBlock wrote, stop at the next key, empty lines kept inside', () => {
    const lines = ['subject', '', 'reasoning: |', indentBlock('one\n\ntwo'), 'by: anna', '', 'Via-Token: t'].join('\n').split('\n');
    expect(findIndentedBlock(lines, 'reasoning')).toBe('one\n\ntwo');
    const at = lines.indexOf('reasoning: |');
    const block = readIndentedBlock(lines, at);
    expect(lines[block.end]).toBe('by: anna');
    expect(findIndentedBlock(lines, 'summary')).toBeNull();
    expect(findIndentedBlock(['reasoning: |', 'next: x'], 'reasoning')).toBeNull();
    expect(readIndentedBlock(['reasoning: |', '', ''], 0)).toEqual({ text: '', end: 3 });
    // A trailer after the block's trailing blank line is not part of it.
    expect(findIndentedBlock(['reasoning: |', '  why', '', 'Via-Token: t'], 'reasoning')).toBe('why');
  });

  it('readKeyLine: the first value, trimmed; null when missing or empty', () => {
    expect(readKeyLine(['a: 1 ', 'a: 2'], 'a')).toBe('1');
    expect(readKeyLine(['a: '], 'a')).toBeNull();
    expect(readKeyLine(['ab: 1'], 'a')).toBeNull();
  });
});
