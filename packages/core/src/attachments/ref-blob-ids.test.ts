/**
 * Story 35.17 (I-14): the bounded ref scan of the blob audit finds exactly the
 * blobs one `ls-tree -r` per ref found, and keeps its refusals (an unreadable
 * commit or remote tip fails; a ref that names no commit is skipped).
 */
import { mkdir, mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ENTITY_DIRECTORIES } from '../canonical-store/paths.js';
import { git } from '../git/exec.js';
import { deleteUnreferencedBlobs, refBlobIds } from './audit.js';
import { createLocalBlobStore } from '../blobs/local.js';
import { IndexDatabase } from '../index-db/database.js';
import { SchemaValidator } from '../schema-validation/validator.js';

const GITC = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid'];
const DIR = ENTITY_DIRECTORIES.attachment;
const hex = (n: number) => n.toString(16).padStart(64, '0');

/** The old scan: one listing per ref (and per extra tip). */
async function perRef(repo: string, extraTips: string[] = []): Promise<Set<string>> {
  const refs = (await git(repo, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/', 'refs/tags/discarded/', 'refs/tags/merged/', 'refs/tags/snap/', 'refs/remotes/']))
    .split('\n')
    .filter(Boolean)
    .map((t) => t.slice(t.lastIndexOf(' ') + 1));
  const out = new Set<string>();
  for (const ref of [...new Set([...refs, ...extraTips])]) {
    const listing = await git(repo, ['ls-tree', '-r', `${ref}^{tree}`, '--', `${DIR}/`, 'staging/']).catch(() => '');
    for (const line of listing.split('\n')) {
      const m = /^\d+ blob ([0-9a-f]{40,64})\t/.exec(line);
      if (m) out.add(m[1]!);
    }
  }
  return out;
}

describe('refBlobIds (35.17)', () => {
  let repo: string;

  const put = async (rel: string, text: string) => {
    await mkdir(path.dirname(path.join(repo, rel)), { recursive: true });
    await writeFile(path.join(repo, rel), text);
  };
  const commit = async (message: string) => {
    await git(repo, ['add', '-A']);
    await git(repo, [...GITC, 'commit', '-q', '--allow-empty', '-m', message]);
    return (await git(repo, ['rev-parse', 'HEAD'])).trim();
  };

  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'ancestry-ref-blobs-'));
    await git(repo, ['init', '-q', '-b', 'main']);
    for (let n = 0; n < 30; n++) await put(`${DIR}/AT-${n}.md`, `---\nsha256: ${hex(n)}\n---\n`);
    await put('people/P-1.md', 'not scanned\n');
    await commit('base');
    // A branch that adds, changes and deletes records, with a proposal and a symlink.
    await git(repo, ['checkout', '-q', '-b', 'topic']);
    await put(`${DIR}/AT-new.md`, `---\nsha256: ${hex(100)}\n---\n`);
    await put(`${DIR}/AT-3.md`, `---\nsha256: ${hex(103)}\n---\n`);
    await unlink(path.join(repo, DIR, 'AT-4.md'));
    await put('staging/b1/01ARZ3NDEKTSV4RRFFQ69G5FAV.md', `---\npayload:\n  sha256: ${hex(200)}\n---\n`);
    await symlink('AT-5.md', path.join(repo, DIR, 'AT-link.md'));
    const topic = await commit('topic work');
    await git(repo, ['checkout', '-q', 'main']);
    // Tags: a discarded tip (annotated), a merged tip (lightweight), a snapshot of main.
    await git(repo, ['branch', '-q', 'gone', topic]);
    await git(repo, ['checkout', '-q', 'gone']);
    await put(`${DIR}/AT-gone.md`, `---\nsha256: ${hex(300)}\n---\n`);
    const gone = await commit('only on a discarded tip');
    await git(repo, ['checkout', '-q', 'main']);
    await git(repo, ['branch', '-q', '-D', 'gone']);
    await git(repo, [...GITC, 'tag', '-a', '-m', 'branch(discard): gone', 'discarded/gone/2026-01-01T00-00-00-000Z', gone]);
    await git(repo, ['tag', 'merged/topic/2026-01-02T00-00-00-000Z', topic]);
    await put(`${DIR}/AT-main.md`, `---\nsha256: ${hex(400)}\n---\n`);
    await commit('main moves on');
    await git(repo, ['tag', 'snap/before', 'HEAD~1']);
    // A remote-tracking ref, and a tag that names a blob (no commit: skipped, as before).
    await git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD~1']);
    const blob = (await git(repo, ['hash-object', '-w', '--stdin'], { input: 'a blob\n' })).trim();
    await git(repo, ['tag', 'snap/a-blob', blob]);
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('finds exactly what one listing per ref found', async () => {
    const got = await refBlobIds(repo);
    expect([...got].sort()).toEqual([...(await perRef(repo))].sort());
    expect(got.size).toBeGreaterThan(30);
  });

  it('adds the remote’s tips the same way', async () => {
    await git(repo, ['checkout', '-q', '--orphan', 'elsewhere']);
    await git(repo, ['rm', '-q', '-r', '--cached', '.']);
    await rm(path.join(repo, DIR), { recursive: true, force: true });
    await put(`${DIR}/AT-remote.md`, `---\nsha256: ${hex(500)}\n---\n`);
    const tip = await commit('a tip only the remote has');
    await git(repo, ['checkout', '-q', '-f', 'main']);
    await git(repo, ['branch', '-q', '-D', 'elsewhere']);
    const got = await refBlobIds(repo, [tip]);
    expect([...got].sort()).toEqual([...(await perRef(repo, [tip]))].sort());
  });

  it('fails for a remote tip it cannot read, and for a commit whose tree is missing', async () => {
    await expect(refBlobIds(repo, ['f'.repeat(40)])).rejects.toThrow(/cannot read a branch or tag tip from the remote/);
    // A commit on a new branch whose tree object is gone.
    const tree = (await git(repo, ['mktree'], { input: `100644 blob ${(await git(repo, ['hash-object', '-w', '--stdin'], { input: 'x\n' })).trim()}\tonly.md\n` })).trim();
    const c = (await git(repo, [...GITC, 'commit-tree', tree, '-m', 'broken'])).trim();
    await git(repo, ['update-ref', 'refs/heads/broken', c]);
    await unlink(path.join(repo, '.git', 'objects', tree.slice(0, 2), tree.slice(2)));
    await expect(refBlobIds(repo)).rejects.toThrow(/cannot read a branch or tag tip/);
  });

  it('fails for a ref whose commit object is missing (never skipped as "not a commit")', async () => {
    const c = (await git(repo, [...GITC, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'soon gone'])).trim();
    await git(repo, ['update-ref', 'refs/tags/snap/lost', c]);
    await unlink(path.join(repo, '.git', 'objects', c.slice(0, 2), c.slice(2)));
    await expect(refBlobIds(repo)).rejects.toThrow(/cannot read a branch or tag tip/);
  });

  it('counts blobs with a legacy mode (100664) on a ref other than the base', async () => {
    const raw = (args: string[], input: Buffer) => execFileSync('git', args, { cwd: repo, input }).toString().trim();
    const blob = (await git(repo, ['hash-object', '-w', '--stdin'], { input: `---\nsha256: ${hex(600)}\n---\n` })).trim();
    const entry = (mode: string, name: string, oid: string) => Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(oid, 'hex')]);
    const dirTree = raw(['hash-object', '-t', 'tree', '--literally', '-w', '--stdin'], entry('100664', 'AT-legacy.md', blob));
    const rootTree = raw(['hash-object', '-t', 'tree', '--literally', '-w', '--stdin'], entry('40000', DIR, dirTree));
    const c = (await git(repo, [...GITC, 'commit-tree', rootTree, '-m', 'an old tree'])).trim();
    await git(repo, ['update-ref', 'refs/heads/legacy', c]);
    const got = await refBlobIds(repo);
    expect(got.has(blob)).toBe(true);
    expect([...got].sort()).toEqual([...(await perRef(repo))].sort());
  });

  it('many refs: diffs against main in bounded batches and still finds exactly the per-ref union', async () => {
    for (let n = 0; n < 40; n++) {
      await git(repo, ['checkout', '-q', '-b', `many-${n}`, 'main']);
      await put(`${DIR}/AT-many-${n}.md`, `---\nsha256: ${hex(1000 + n)}\n---\n`);
      await commit(`many ${n}`);
    }
    await git(repo, ['checkout', '-q', 'main']);
    const got = await refBlobIds(repo);
    expect([...got].sort()).toEqual([...(await perRef(repo))].sort());
  });
});

describe('blob clean-up lists the store once (35.17)', () => {
  it('re-checks with a single listing', async () => {
    const repo = await mkdtemp(path.join(tmpdir(), 'ancestry-gc-once-'));
    const dir = await mkdtemp(path.join(tmpdir(), 'ancestry-gc-once-store-'));
    const index = await IndexDatabase.openInMemory();
    try {
      await git(repo, ['init', '-q', '-b', 'main']);
      await git(repo, [...GITC, 'commit', '-q', '--allow-empty', '-m', 'start']);
      const store = await createLocalBlobStore({ dir, dataRepoRoot: repo });
      let lists = 0;
      const counted = Object.assign(Object.create(store) as typeof store, {
        list: () => {
          lists++;
          return store.list();
        },
      });
      const validator = new SchemaValidator();
      await validator.init();
      const r = await deleteUnreferencedBlobs({ dataRepoRoot: repo, blobStore: counted, index, validator }, { sha256s: [hex(1)], confirmed: true });
      expect(r.skipped).toEqual([{ sha256: hex(1), reason: 'not_stored' }]);
      expect(lists).toBe(1);
    } finally {
      index.close();
      await rm(repo, { recursive: true, force: true });
      await rm(dir, { recursive: true, force: true });
    }
  });
});
