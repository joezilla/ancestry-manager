import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  bucketOf,
  countEntityRelPaths,
  entityFilePath,
  entityPathCandidates,
  entityRelPath,
  entityTypeFromPath,
  InvalidEntityIdError,
  isEntityRelPath,
  listEntityFiles,
  resolveEntityPath,
  scanEntityFiles,
} from './paths.js';
import { LAYOUT_FILE, layoutAtRev, refreshRepoLayout, repoLayout, RepoLayoutError, writeRepoLayout } from './layout.js';

/** Story 26.6 — the path resolver and the layout marker. */

const P1 = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
const P2 = 'P-01HX5K3J9P0E2VKQ8M2NWNZA07';

describe('bucketOf', () => {
  it('the last character of the ULID, uppercase, prefix-agnostic', () => {
    expect(bucketOf(P1)).toBe('X');
    expect(bucketOf('AR-01HX5K3J9P0E2VKQ8M2NWNZA0z')).toBe('Z');
    expect(bucketOf('A-01HX5K3J9P0E2VKQ8M2NWNZA05')).toBe('5');
  });
  it("Crockford aliases for hand-made ids: I/L → 1, O → 0", () => {
    expect(bucketOf('P-A')).toBe('A');
    expect(bucketOf('S-ABCI')).toBe('1');
    expect(bucketOf('S-ABCl')).toBe('1');
    expect(bucketOf('S-ABCO')).toBe('0');
  });
  it('rejects U, punctuation, a missing body or dash', () => {
    for (const id of ['S-ABCU', 'P-x.', 'P-', 'P01HX', '', 'P-a/']) {
      expect(() => bucketOf(id)).toThrow(InvalidEntityIdError);
    }
  });
});

describe('entityRelPath / isEntityRelPath', () => {
  it('flat and bucketed paths, POSIX', () => {
    expect(entityRelPath('person', P1, 'flat')).toBe(`people/${P1}.md`);
    expect(entityRelPath('attachment', 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0B', 'bucketed-v1')).toBe('attachment-records/B/AT-01HX5K3J9P0E2VKQ8M2NWNZA0B.md');
  });
  it('the counting rule', () => {
    expect(isEntityRelPath(`people/${P1}.md`)).toEqual({ type: 'person', id: P1, layout: 'flat', misplaced: false });
    expect(isEntityRelPath(`people/X/${P1}.md`)).toEqual({ type: 'person', id: P1, layout: 'bucketed-v1', misplaced: false });
    expect(isEntityRelPath(`people/7/${P1}.md`)).toEqual({ type: 'person', id: P1, layout: 'bucketed-v1', misplaced: true });
    // A lowercase bucket folder is reported as misplaced (never silently skipped).
    expect(isEntityRelPath(`people/x/${P1}.md`)).toEqual({ type: 'person', id: P1, layout: 'bucketed-v1', misplaced: true });
    for (const no of [
      'people/notes/README.md', // deeper folder name is not a bucket
      'people/README.md', // not ID-shaped (26.6 review)
      'people/notes.md',
      `people/U/${P1}.md`, // U is not Crockford
      `people/X/Y/${P1}.md`, // too deep
      `staging/b/${P1}.md`,
      `inbox/${P1}.md`,
      'people/.md',
      'people/X/README.md',
      `people/${P1}.txt`,
      'people',
    ]) {
      expect(isEntityRelPath(no), no).toBeNull();
    }
  });
  it('entityTypeFromPath follows the rule, with or without a root', () => {
    expect(entityTypeFromPath('/data/people/P-x.md')).toBe('person');
    expect(entityTypeFromPath(`/data/people/X/${P1}.md`)).toBe('person');
    expect(entityTypeFromPath('/data/inbox/S-x.md')).toBeNull();
    // A root that happens to contain an entity folder name no longer misleads it.
    expect(entityTypeFromPath('/home/events/data/people/P-x.md', '/home/events/data')).toBe('person');
    expect(entityTypeFromPath('/home/events/data/inbox/P-x.md', '/home/events/data')).toBeNull();
  });
});

describe('countEntityRelPaths', () => {
  it('the same rule over a path list: dedupe across layouts, misplaced and nested not counted', () => {
    const c = countEntityRelPaths([`people/${P1}.md`, `people/X/${P1}.md`, `people/X/${P2}.md`, `people/7/${P2}.md`, 'people/notes/README.md', 'staging/b/r.md', 'todos/TD-1.md']);
    expect(c.person).toBe(2);
    expect(c.todo).toBe(1);
    // A file that exists only in the wrong bucket is not counted at all.
    expect(countEntityRelPaths([`people/Z/${P2}.md`]).person).toBe(0);
    expect(c.place).toBe(0);
  });
});

describe('layout marker and resolver', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'layout-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const put = async (rel: string, text = '---\n---\n') => {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), text);
  };

  it('no marker: flat; entityFilePath writes flat (non-ULID ids too)', () => {
    expect(repoLayout(root)).toBe('flat');
    expect(entityFilePath(root, 'person', 'P-A')).toBe(path.join(root, 'people', 'P-A.md'));
  });

  it('bucketed marker: writes go to the bucket; the layout is cached until refreshed', async () => {
    expect(repoLayout(root)).toBe('flat');
    await writeFile(path.join(root, LAYOUT_FILE), JSON.stringify({ entity_layout: 'bucketed-v1' }));
    expect(repoLayout(root)).toBe('flat'); // cached
    expect(refreshRepoLayout(root)).toBe('bucketed-v1');
    expect(entityFilePath(root, 'person', P1)).toBe(path.join(root, 'people', 'X', `${P1}.md`));
  });

  it('an unknown or broken marker is an error, never a guess', async () => {
    await writeFile(path.join(root, LAYOUT_FILE), JSON.stringify({ entity_layout: 'bucketed-v9' }));
    expect(() => refreshRepoLayout(root)).toThrow(RepoLayoutError);
    await writeFile(path.join(root, LAYOUT_FILE), '{nope');
    expect(() => refreshRepoLayout(root)).toThrow(/not valid JSON/);
  });

  it('resolveEntityPath: the current layout first, then the other one', async () => {
    await put(`people/${P1}.md`);
    expect(await resolveEntityPath(root, 'person', P1)).toBe(path.join(root, 'people', `${P1}.md`));
    await writeRepoLayout(root, 'bucketed-v1');
    expect(entityPathCandidates(root, 'person', P1)[0]).toBe(path.join(root, 'people', 'X', `${P1}.md`));
    expect(await resolveEntityPath(root, 'person', P1)).toBe(path.join(root, 'people', `${P1}.md`)); // still flat on disk
    await put(`people/X/${P1}.md`);
    expect(await resolveEntityPath(root, 'person', P1)).toBe(path.join(root, 'people', 'X', `${P1}.md`));
    expect(await resolveEntityPath(root, 'person', P2)).toBeNull();
    // A non-bucketable id can only be flat; no throw.
    expect(await resolveEntityPath(root, 'person', 'P-U')).toBeNull();
  });

  it('scanEntityFiles: both layouts, nested ignored, misplaced and duplicates reported', async () => {
    await put(`people/${P1}.md`);
    await put(`people/X/${P1}.md`); // duplicate
    await put(`people/X/${P2}.md`); // misplaced (belongs in 7)
    await put('people/notes/README.md');
    await put('people/X/sub/deep.md');
    await put('people/readme.txt');
    let scan = await scanEntityFiles(root, 'person');
    expect(scan.files.map((f) => f.relPath)).toEqual([`people/${P1}.md`]); // flat repo keeps the flat copy; misplaced not listed
    expect(scan.duplicates).toEqual([{ id: P1, kept: `people/${P1}.md`, ignored: `people/X/${P1}.md` }]);
    expect(scan.misplaced).toEqual([`people/X/${P2}.md`]);
    await writeRepoLayout(root, 'bucketed-v1');
    scan = await scanEntityFiles(root, 'person');
    expect(scan.duplicates).toEqual([{ id: P1, kept: `people/X/${P1}.md`, ignored: `people/${P1}.md` }]);
    const listed: string[] = [];
    for await (const f of listEntityFiles(root, 'person')) listed.push(f.id);
    expect(listed).toEqual([P1]);
    expect(await scanEntityFiles(root, 'todo')).toEqual({ files: [], duplicates: [], misplaced: [] });
  });

  it('layoutAtRev reads the marker at a revision', async () => {
    const g = (...a: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@x', ...a], { encoding: 'utf8' }).trim();
    g('init', '-q');
    await put(`people/${P1}.md`);
    g('add', '-A');
    g('commit', '-qm', 'flat');
    await writeRepoLayout(root, 'bucketed-v1');
    g('add', '-A');
    g('commit', '-qm', 'reshard');
    expect(await layoutAtRev(root, 'HEAD~1')).toBe('flat');
    expect(await layoutAtRev(root, 'HEAD')).toBe('bucketed-v1');
  });
});

describe('Story 26.6 review — resolver edge cases', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'layout-review-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const put = async (rel: string, text = '---\n---\n') => {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), text);
  };

  it('a broken marker is remembered as its error until refreshed (no re-read per call); the write is atomic', async () => {
    await writeFile(path.join(root, LAYOUT_FILE), '{nope');
    expect(() => refreshRepoLayout(root)).toThrow(RepoLayoutError);
    await writeFile(path.join(root, LAYOUT_FILE), JSON.stringify({ entity_layout: 'bucketed-v1' }));
    expect(() => repoLayout(root)).toThrow(RepoLayoutError); // cached error
    expect(refreshRepoLayout(root)).toBe('bucketed-v1');
    await writeRepoLayout(root, 'flat');
    expect(JSON.parse(await readFile(path.join(root, LAYOUT_FILE), 'utf8'))).toMatchObject({ entity_layout: 'flat' });
    expect((await readdir(root)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('one cache entry per repo, whatever the spelling (a symlinked path)', async () => {
    const link = `${root}-link`;
    await symlink(root, link);
    try {
      expect(repoLayout(link)).toBe('flat');
      await writeRepoLayout(root, 'bucketed-v1');
      expect(repoLayout(link)).toBe('bucketed-v1');
    } finally {
      await rm(link, { force: true });
    }
  });

  it('layoutAtRev: a missing marker is flat, a bad revision is an error (never read as flat)', async () => {
    execFileSync('git', ['-C', root, 'init', '-q']);
    await put('a.md');
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@x', 'add', '-A']);
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qm', 'one']);
    expect(await layoutAtRev(root, 'HEAD')).toBe('flat');
    await expect(layoutAtRev(root, 'no-such-rev')).rejects.toThrow();
    await expect(layoutAtRev(root, '--output=x')).rejects.toThrow();
  });

  it('scan follows symlinks and reports a lowercase bucket folder as misplaced', async () => {
    await put(`elsewhere/${P1}.md`);
    await mkdir(path.join(root, 'people'), { recursive: true });
    await symlink(path.join(root, 'elsewhere', `${P1}.md`), path.join(root, 'people', `${P1}.md`));
    await put(`people/7/${P2}.md`);
    await put(`people/z/P-01HX5K3J9P0E2VKQ8M2NWNZA0Z.md`);
    const scan = await scanEntityFiles(root, 'person');
    expect(scan.files.map((f) => f.id).sort()).toEqual([P1, P2].sort());
    expect(await resolveEntityPath(root, 'person', P1)).toBe(path.join(root, 'people', `${P1}.md`));
    if (!(await readdir(path.join(root, 'people'))).includes('Z')) expect(scan.misplaced).toEqual(['people/z/P-01HX5K3J9P0E2VKQ8M2NWNZA0Z.md']);
  });
});
