import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IndexDatabase, SchemaValidator, createLocalBlobStore, git, gitInit, initializeDataRepo, newFrontmatterBase, withTransaction, type EntityFile } from '@ancestry-manager/core';
import { main as migrate } from './blobs.js';
import { main as rebuildMain } from '../index/rebuild.js';
import { normaliseIds, verifyRewrite } from './verify-rewrite.js';
import { Readable } from 'node:stream';

/** Story 26.7 — the migrate, index-rebuild and rewrite-verification commands. */

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const hasFilterRepo = ((): boolean => {
  try {
    execFileSync('git', ['filter-repo', '--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

let tmp: string;
let repo: string;
const out: string[] = [];
const prevEnv = { ...process.env };

async function seedRepo(): Promise<void> {
  await initializeDataRepo(repo);
  await gitInit(repo);
  await git(repo, ['config', 'user.name', 'T']);
  await git(repo, ['config', 'user.email', 't@example.com']);
  const img = Buffer.from('synthetic image');
  await mkdir(path.join(repo, 'attachments/img'), { recursive: true });
  await writeFile(path.join(repo, 'attachments/img/x.jpg'), img);
  const validator = new SchemaValidator();
  await validator.init();
  const idx = await IndexDatabase.openInMemory();
  try {
    const fm = {
      ...newFrontmatterBase({ id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA01', type: 'attachment', schemaVersion: 1, now: '2026-05-11T10:00:00.000Z', by: { kind: 'human' } }),
      kind: 'img',
      mime: 'image/jpeg',
      local_path: 'attachments/img/x.jpg',
      sha256: sha(img),
      size_bytes: img.length,
      extraction_status: 'not_applicable',
    };
    const r = await withTransaction(
      { dataRepoRoot: repo, index: idx, validator, meta: { operation: 'seed', summary: 'seed', requestId: '01HX5K3J9P0E2VKQ8M2NWNZA0Q', provenance: { kind: 'human' } } },
      (tx) => {
        tx.writeEntity('attachment', { frontmatter: fm as unknown as EntityFile['frontmatter'], body: '' });
      },
    );
    expect(r.ok).toBe(true);
  } finally {
    idx.close();
  }
  await git(repo, ['add', '-A']);
  await git(repo, ['commit', '-qm', 'seed']);
}

beforeEach(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'ancestry-migrate-cli-'));
  repo = path.join(tmp, 'data');
  await mkdir(repo);
  await seedRepo();
  process.env.ANCESTRY_BLOB_DRIVER = 'local';
  process.env.ANCESTRY_BLOB_DIR = path.join(tmp, 'blobs');
  process.env.ANCESTRY_MIGRATION_REPORTS = path.join(tmp, 'reports');
  out.length = 0;
  vi.spyOn(process.stdout, 'write').mockImplementation((s) => (out.push(String(s)), true));
  vi.spyOn(process.stderr, 'write').mockImplementation((s) => (out.push(String(s)), true));
});
afterEach(async () => {
  vi.restoreAllMocks();
  process.env = { ...prevEnv };
  process.exitCode = undefined;
  await rm(tmp, { recursive: true, force: true });
});

const lastJson = (): Record<string, unknown> => JSON.parse(out.filter((s) => s.startsWith('{')).at(-1)!) as Record<string, unknown>;

describe('migrate:blobs', () => {
  it('stage A: a dry run, then the run; the counts report holds no ids, the details stay in the repo state folder', async () => {
    await migrate(['A', '--repo', repo, '--dry-run']);
    expect(lastJson()).toMatchObject({ stage: 'A', dry_run: true, distinct_blobs: 1, uploaded: 0 });
    await migrate(['A', '--repo', repo]);
    expect(lastJson()).toMatchObject({ stage: 'A', uploaded: 1, exit: { ok: true } });
    const reports = await readdir(path.join(tmp, 'reports'));
    expect(reports).toHaveLength(2);
    for (const r of reports) expect(await readFile(path.join(tmp, 'reports', r), 'utf8')).not.toMatch(/AT-|attachments\//);
    expect((await readdir(path.join(repo, '.ancestry-manager-state', 'migration'))).length).toBe(2);
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
  });

  it('stage B needs --export (except as a dry run); an unknown stage is a usage error', async () => {
    await migrate(['B', '--repo', repo]);
    expect(process.exitCode).toBe(1);
    expect(out.join('')).toMatch(/stage B needs --export/);
    process.exitCode = undefined;
    out.length = 0;
    await migrate(['E', '--repo', repo]);
    expect(out.join('')).toMatch(/give the stage first/);
  });

  it('refuses while the app server holds the repo lock', async () => {
    await mkdir(path.join(repo, '.ancestry-manager-state'), { recursive: true });
    await writeFile(path.join(repo, '.ancestry-manager-state', 'server.lock'), String(process.pid));
    await migrate(['A', '--repo', repo, '--dry-run']);
    expect(process.exitCode).toBe(1);
    expect(out.join('')).toMatch(/server is running/);
  });

  it('a refused stage prints why and writes a refused report', async () => {
    await writeFile(path.join(repo, 'attachments/img/x.jpg'), 'tampered');
    await git(repo, ['commit', '-qam', 'tamper']);
    await migrate(['A', '--repo', repo]);
    expect(process.exitCode).toBe(1);
    expect(out.join('')).toMatch(/\[migrate\] refused: stage A: 1 record\(s\) don't match/);
    expect((await readdir(path.join(tmp, 'reports'))).some((f) => f.endsWith('-refused.json'))).toBe(true);
  });
});

describe('migrate:blobs — review fixes', () => {
  it('stage D needs --export too', async () => {
    await migrate(['D', '--repo', repo]);
    expect(out.join('')).toMatch(/stage D needs --export/);
  });

  it('a refusal with raw details (ids) writes only the stage and the reason to the counts report', async () => {
    // Stage B before stage A: refused with the ids of records whose blob is missing.
    const exportDir = path.join(tmp, 'export');
    const { exportArchive } = await import('@ancestry-manager/core');
    await exportArchive({ repoRoot: repo, outDir: exportDir });
    await migrate(['B', '--repo', repo, '--export', exportDir]);
    expect(process.exitCode).toBe(1);
    const refused = (await readdir(path.join(tmp, 'reports'))).find((f) => f.endsWith('-refused.json'))!;
    const counts = JSON.parse(await readFile(path.join(tmp, 'reports', refused), 'utf8')) as Record<string, unknown>;
    expect(Object.keys(counts).sort()).toEqual(['refused', 'stage']);
    expect(JSON.stringify(counts)).not.toMatch(/AT-/);
    const local = await readdir(path.join(repo, '.ancestry-manager-state', 'migration'));
    expect(local.some((f) => f.endsWith('-refused-details.json'))).toBe(true);
  });

  it('a report that cannot be written after a finished stage is only a warning', async () => {
    const blocker = path.join(tmp, 'not-a-folder');
    await writeFile(blocker, 'x');
    process.env.ANCESTRY_MIGRATION_REPORTS = blocker;
    await migrate(['A', '--repo', repo, '--dry-run']);
    expect(process.exitCode).toBeUndefined();
    expect(out.join('')).toMatch(/warning: the report could not be written/);
    expect(lastJson()).toMatchObject({ stage: 'A', dry_run: true });
  });

  it('undo-interrupted restores an interrupted stage', async () => {
    const head = await git(repo, ['rev-parse', 'HEAD']);
    await mkdir(path.join(repo, '.ancestry-manager-state', 'migration'), { recursive: true });
    await writeFile(path.join(repo, '.ancestry-manager-state', 'migration', 'in-progress.json'), JSON.stringify({ stage: 'B', head, started: 'x' }));
    await writeFile(path.join(repo, 'attachments/img/x.jpg'), 'half-done');
    await migrate(['A', '--repo', repo, '--dry-run']);
    expect(out.join('')).toMatch(/interrupted/);
    process.exitCode = undefined;
    await migrate(['undo-interrupted', '--repo', repo]);
    expect(lastJson()).toEqual({ stage: 'B', outcome: 'restored' });
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
  });
});

describe('index:rebuild', () => {
  it('builds the on-disk index and prints counts', async () => {
    await rebuildMain(['--repo', repo]);
    expect(lastJson()).toMatchObject({ entities: 1, errors: 0, staged_writes: 0 });
  });
});

describe.skipIf(!hasFilterRepo)('migrate:verify-rewrite (needs git filter-repo)', () => {
  async function rewrite(extra: string[]): Promise<string> {
    // Stage-B-like history: the binary leaves the tree in a later commit.
    await git(repo, ['rm', '-q', 'attachments/img/x.jpg']);
    await git(repo, ['commit', '-qm', 'binary out of git']);
    const mirror = path.join(tmp, 'mirror.git');
    await git(tmp, ['clone', '-q', '--mirror', repo, mirror]);
    execFileSync('git', ['filter-repo', '--force', ...extra, '--path', 'attachments/img', '--invert-paths'], { cwd: mirror, stdio: 'ignore' });
    return mirror;
  }

  it('passes for a faithful rewrite whose removed binaries are in the store; fails without them', async () => {
    const store = await createLocalBlobStore({ dir: path.join(tmp, 'store'), dataRepoRoot: repo });
    const img = Buffer.from('synthetic image');
    await store.put({ sha256: sha(img), size: img.length }, Readable.from([img]));
    // A revert in history: its message quotes a commit id that filter-repo rewrites.
    await writeFile(path.join(repo, 'note.md'), 'x');
    await git(repo, ['add', 'note.md']);
    await git(repo, ['commit', '-qm', 'note']);
    await git(repo, ['revert', '--no-edit', 'HEAD']);
    const mirror = await rewrite(['--prune-empty', 'never', '--prune-degenerate', 'never']);
    const r = await verifyRewrite(repo, mirror, { maxMb: 150, store });
    expect(r.checks).toEqual({
      all_refs_kept: true,
      live_branch_tree_identical: true,
      commits_and_messages_kept: true,
      history_trees_match: true,
      historical_binaries_preserved: true,
      fsck_clean: true,
      no_borrowed_objects: true,
      under_size_limit: true,
      index_counts_equal: true,
    });
    expect(r.ok).toBe(true);
    const withoutStore = await verifyRewrite(repo, mirror, { maxMb: 150, store: null });
    expect(withoutStore.checks.historical_binaries_preserved).toBe(false);
    expect(withoutStore.facts.historical_binaries_lost).toBe(1);
  });

  it('fails when the rewrite removed more than the binary folders from old commits', async () => {
    const store = await createLocalBlobStore({ dir: path.join(tmp, 'store'), dataRepoRoot: repo });
    const img = Buffer.from('synthetic image');
    await store.put({ sha256: sha(img), size: img.length }, Readable.from([img]));
    await writeFile(path.join(repo, 'note.md'), 'x');
    await git(repo, ['add', 'note.md']);
    await git(repo, ['commit', '-qm', 'note']);
    await git(repo, ['rm', '-q', 'note.md']);
    await git(repo, ['commit', '-qm', 'note gone']);
    const mirror = await rewrite(['--prune-empty', 'never', '--prune-degenerate', 'never', '--path', 'note.md']);
    const r = await verifyRewrite(repo, mirror, { maxMb: 150, store });
    expect(r.checks.live_branch_tree_identical).toBe(true);
    expect(r.checks.history_trees_match).toBe(false);
  });

  it('message ids are compared as ids (filter-repo rewrites them)', () => {
    const sha256 = 'a'.repeat(64);
    expect(normaliseIds(`This reverts commit ${'1'.repeat(40)}.\nsha256: ${sha256}`)).toBe(`This reverts commit <commit>.\nsha256: ${sha256}`);
  });

  it('fails when the rewrite dropped a commit (filter-repo prunes empty commits by default)', async () => {
    // A commit that only adds a binary becomes empty after the rewrite.
    await writeFile(path.join(repo, 'attachments/img/y.jpg'), 'only a binary');
    await git(repo, ['add', 'attachments/img/y.jpg']);
    await git(repo, ['commit', '-qm', 'binary only']);
    const mirror = await rewrite([]);
    const r = await verifyRewrite(repo, mirror, { maxMb: 150 });
    expect(r.checks.commits_and_messages_kept).toBe(false);
    expect(r.ok).toBe(false);
  });
});
