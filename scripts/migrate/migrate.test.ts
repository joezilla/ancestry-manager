import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IndexDatabase, SchemaValidator, git, gitInit, initializeDataRepo, newFrontmatterBase, withTransaction, type EntityFile } from '@ancestry-manager/core';
import { main as migrate } from './blobs.js';
import { main as rebuildMain } from '../index/rebuild.js';
import { verifyRewrite } from './verify-rewrite.js';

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

  it('passes for a faithful rewrite', async () => {
    const mirror = await rewrite(['--prune-empty', 'never', '--prune-degenerate', 'never']);
    const r = await verifyRewrite(repo, mirror, { maxMb: 150 });
    expect(r.checks).toMatchObject({ all_refs_kept: true, live_branch_tree_identical: true, commits_and_messages_kept: true, fsck_clean: true, under_size_limit: true, index_counts_equal: true });
    expect(r.ok).toBe(true);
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
