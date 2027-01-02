import { createReadStream } from 'node:fs';
import { chmod, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newFrontmatterBase, initializeDataRepo, writeEntityFile } from '../canonical-store/write.js';
import { git } from '../git/exec.js';
import { gitInit } from '../git/commit.js';
import { buildTemplate, copyTemplate, type TemplateHandle } from '../git/test-repo.js';
import { newAttachmentId, newPersonId, newSourceId, newRequestId } from '../ids/index.js';
import { buildStagingBody, serializeStagingFile } from '../staging/serialize.js';
import type { StagedWriteFrontmatter } from '../staging/types.js';
import type { EntityFile } from '../types/frontmatter.js';
import {
  BUNDLE_FILE,
  BackupError,
  MANIFEST_FILE,
  IMPORT_MARKER,
  RestoreVerificationError,
  exportArchive,
  importArchive,
} from './index.js';
import { parseManifest } from './manifest.js';
import { blobRefsAtRev } from './repo-facts.js';
import type { BlobSink, BlobSource } from '../blobs/types.js';
import { blobKey } from '../blobs/keys.js';

/**
 * Story 26.8 — export and import round-trip on real ephemeral git repos with
 * synthetic data (never mocked git, never real ancestors).
 */

const NOW = '2026-12-24T10:00:00.000Z';
const ID = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];
const BINARY = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3, 255, 254, 253]);

async function commitAll(repo: string, message: string): Promise<void> {
  await git(repo, ['add', '-A']);
  await git(repo, [...ID, 'commit', '-q', '-m', message]);
}

function person(name: string): EntityFile {
  return {
    frontmatter: {
      ...newFrontmatterBase({ id: newPersonId(), type: 'person', schemaVersion: 1, now: NOW, by: { kind: 'human' } }),
      display_name: name,
    },
    body: '',
  };
}

async function stagingFile(repo: string, batch: string): Promise<void> {
  const requestId = newRequestId();
  const fm: StagedWriteFrontmatter = {
    request_id: requestId,
    batch_id: batch,
    status: 'proposed',
    proposed_by: { kind: 'agent', model: 'test-model', version: '1', prompt_template_id: 'test' },
    proposed_at: NOW,
    target_entity: null,
    operation: 'create_note',
    payload: { hello: 'world' },
    human_decision: null,
    human_reasoning: null,
    updated: NOW,
    updated_by: { kind: 'agent', model: 'test-model', version: '1', prompt_template_id: 'test' },
  };
  await mkdir(path.join(repo, 'staging', batch), { recursive: true });
  await writeFile(path.join(repo, 'staging', batch, `${requestId}.md`), serializeStagingFile(fm, buildStagingBody()), 'utf8');
}

/** A small synthetic data repo: people, a source, staging, a binary, two branches, a tag. */
async function makeRepo(root: string): Promise<string> {
  const repo = path.join(root, 'data');
  await mkdir(repo);
  await gitInit(repo);
  await initializeDataRepo(repo);
  for (const n of ['Ada Example', 'Bert Sample', 'Clara Testfall']) {
    const p = person(n);
    await writeEntityFile(repo, 'person', p.frontmatter.id, p);
  }
  const src: EntityFile = {
    frontmatter: {
      ...newFrontmatterBase({ id: newSourceId(), type: 'source', schemaVersion: 1, now: NOW, by: { kind: 'human' } }),
      title: 'Synthetic parish register',
    },
    body: 'A synthetic source.',
  };
  await writeEntityFile(repo, 'source', src.frontmatter.id, src);
  await writeFile(path.join(repo, 'attachments', 'img', 'scan.png'), BINARY);
  await stagingFile(repo, 'B-1');
  await stagingFile(repo, 'B-1');
  await commitAll(repo, 'initial');
  await git(repo, [...ID, 'tag', '-a', 'v1', '-m', 'first tag']);
  // A second branch with its own commit, then back to main with one more commit.
  await git(repo, ['checkout', '-q', '-b', 'side']);
  const side = person('Dora Branchperson');
  await writeEntityFile(repo, 'person', side.frontmatter.id, side);
  await commitAll(repo, 'side branch');
  await git(repo, ['checkout', '-q', 'main']);
  const more = person('Emil Mainline');
  await writeEntityFile(repo, 'person', more.frontmatter.id, more);
  await commitAll(repo, 'main again');
  // A remote-tracking ref that must NOT be exported.
  await git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD~1']);
  await git(repo, ['remote', 'add', 'origin', 'https://user:secret-token@example.com/data.git']);
  return repo;
}

/** A blob source/sink pair over a folder of `<sha256>` files. */
function folderBlobs(dir: string): BlobSource & BlobSink {
  return {
    async *list() {
      for (const f of await readdir(dir).catch(() => [])) yield { sha256: f, size: (await stat(path.join(dir, f))).size };
    },
    open: async (sha) => createReadStream(path.join(dir, sha)),
    has: async (sha) => stat(path.join(dir, sha)).then(() => true, () => false),
    write: async (sha, _size, data) => {
      await mkdir(dir, { recursive: true });
      const chunks: Buffer[] = [];
      for await (const c of data) chunks.push(c as Buffer);
      await writeFile(path.join(dir, sha), Buffer.concat(chunks));
    },
  };
}

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

describe('full export and import (Story 26.8)', () => {
  let root: string;
  let repo: string;

  // The synthetic repo is built once; each test works on its own copy (its remote URL is not a path).
  let template: TemplateHandle | undefined;
  beforeAll(async () => {
    template = await buildTemplate('ancestry-backup-template-', async (dir) => {
      await makeRepo(dir);
    });
  });
  afterAll(async () => {
    await template?.dispose();
  });

  beforeEach(async () => {
    root = await copyTemplate(template!.dir, 'ancestry-backup-');
    repo = path.join(root, 'data');
  });

  afterEach(async () => {
    await chmod(root, 0o755).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  });

  it('round-trips refs, tree, binary bytes, counts and the index', async () => {
    const out = path.join(root, 'export');
    const { manifest } = await exportArchive({ repoRoot: repo, outDir: out });

    expect(Object.keys(manifest.refs).sort()).toEqual(['refs/heads/main', 'refs/heads/side', 'refs/tags/v1']);
    expect(manifest.head).toEqual({ ref: 'refs/heads/main', sha: await git(repo, ['rev-parse', 'HEAD']) });
    expect(manifest.entity_counts.person).toBe(4); // at HEAD (main), not side's extra person
    expect(manifest.entity_counts.source).toBe(1);
    expect(manifest.staging_count).toBe(2);
    expect(manifest.remotes).toEqual(['origin']);
    expect(JSON.stringify(manifest)).not.toContain('secret-token');
    expect(manifest.blobs).toEqual([]);
    expect(await readdir(path.join(out, 'blobs'))).toEqual([]);

    const target = path.join(root, 'restored');
    const report = await importArchive({ exportDir: out, targetDir: target });

    expect(report.refs_matched).toBe(3);
    expect(report.index).toMatchObject({ entities: 5, errors: 0, staging_rows: 2 });
    expect(report.remotes_to_readd).toEqual(['origin']);
    for (const ref of ['refs/heads/main', 'refs/heads/side', 'refs/tags/v1']) {
      expect(await git(target, ['rev-parse', ref])).toBe(await git(repo, ['rev-parse', ref]));
    }
    expect(await git(target, ['symbolic-ref', 'HEAD'])).toBe('refs/heads/main');
    expect(await git(target, ['ls-tree', '-r', 'HEAD'])).toBe(await git(repo, ['ls-tree', '-r', 'HEAD']));
    expect(await readFile(path.join(target, 'attachments', 'img', 'scan.png'))).toEqual(BINARY);
    // No remote, no remote-tracking refs, and the restored tree is clean (state folder ignored).
    expect(await git(target, ['remote'])).toBe('');
    expect(await git(target, ['for-each-ref', 'refs/remotes'])).toBe('');
    expect(await git(target, ['status', '--porcelain'])).toBe('');
  });

  it('a detached HEAD is restored as detached', async () => {
    await git(repo, ['checkout', '-q', '--detach', 'side']);
    const out = path.join(root, 'export');
    const { manifest } = await exportArchive({ repoRoot: repo, outDir: out });
    expect(manifest.head).toEqual({ detached: await git(repo, ['rev-parse', 'side']) });
    const target = path.join(root, 'restored');
    await importArchive({ exportDir: out, targetDir: target });
    expect(await git(target, ['rev-parse', 'HEAD'])).toBe(await git(repo, ['rev-parse', 'side']));
    await expect(git(target, ['symbolic-ref', '-q', 'HEAD'])).rejects.toThrow();
  });

  it('import refuses a corrupted bundle, a bad manifest or a newer format, and creates no target', async () => {
    const out = path.join(root, 'export');
    await exportArchive({ repoRoot: repo, outDir: out });
    const target = path.join(root, 'restored');
    const bundle = path.join(out, BUNDLE_FILE);
    const original = await readFile(bundle);

    const flipped = Buffer.from(original);
    const mid = Math.floor(flipped.length / 2);
    flipped[mid] = (flipped[mid] ?? 0) ^ 0xff;
    await writeFile(bundle, flipped);
    await expect(importArchive({ exportDir: out, targetDir: target })).rejects.toMatchObject({ code: 'checksum' });
    await expect(stat(target)).rejects.toThrow();

    // A broken bundle whose checksum was updated to match: `git bundle verify` checks only the
    // header, so the restore's fetch (index-pack) catches it, and the target is removed.
    const manifestPath0 = path.join(out, MANIFEST_FILE);
    const savedManifest = await readFile(manifestPath0, 'utf8');
    const truncated = original.subarray(0, Math.floor(original.length * 0.6));
    await writeFile(bundle, truncated);
    const m0 = JSON.parse(savedManifest) as { bundle: { sha256: string; size: number } };
    m0.bundle = { ...m0.bundle, sha256: sha256(truncated), size: truncated.length };
    await writeFile(manifestPath0, JSON.stringify(m0));
    await expect(importArchive({ exportDir: out, targetDir: target })).rejects.toMatchObject({ code: 'bundle_invalid' });
    await expect(stat(target)).rejects.toThrow();
    await writeFile(manifestPath0, savedManifest);
    await writeFile(bundle, original);

    const manifestPath = path.join(out, MANIFEST_FILE);
    const m = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
    await writeFile(manifestPath, JSON.stringify({ ...m, format_version: 2 }));
    await expect(importArchive({ exportDir: out, targetDir: target })).rejects.toMatchObject({ code: 'bad_manifest' });
    await writeFile(manifestPath, '{ not json');
    await expect(importArchive({ exportDir: out, targetDir: target })).rejects.toMatchObject({ code: 'bad_manifest' });
    await expect(stat(target)).rejects.toThrow();
  });

  it('import refuses a non-empty target and accepts an empty one', async () => {
    const out = path.join(root, 'export');
    await exportArchive({ repoRoot: repo, outDir: out });
    const target = path.join(root, 'restored');
    await mkdir(target);
    await writeFile(path.join(target, 'keep.txt'), 'x');
    await expect(importArchive({ exportDir: out, targetDir: target })).rejects.toMatchObject({ code: 'target_not_empty' });
    expect(await readFile(path.join(target, 'keep.txt'), 'utf8')).toBe('x');
    await rm(path.join(target, 'keep.txt'));
    await expect(importArchive({ exportDir: out, targetDir: target })).resolves.toMatchObject({ refs_matched: 3 });
  });

  it('a content mismatch after restore fails verification and keeps the target', async () => {
    const out = path.join(root, 'export');
    await exportArchive({ repoRoot: repo, outDir: out });
    const manifestPath = path.join(out, MANIFEST_FILE);
    const m = JSON.parse(await readFile(manifestPath, 'utf8')) as { entity_counts: Record<string, number> };
    m.entity_counts.person = 99; // the manifest claims more people than the bundle holds
    await writeFile(manifestPath, JSON.stringify(m));
    const target = path.join(root, 'restored');
    const err = await importArchive({ exportDir: out, targetDir: target }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RestoreVerificationError);
    const report = (err as RestoreVerificationError).report;
    expect(report.problems.join('\n')).toMatch(/person: 4 files, expected 99/);
    expect(report).toMatchObject({ ok: false, target_kept: true, fsck: 'ok' });
    expect((await stat(target)).isDirectory()).toBe(true);
    expect((await stat(path.join(target, IMPORT_MARKER))).isFile()).toBe(true);
    // A retry into the kept folder explains what it is.
    await expect(importArchive({ exportDir: out, targetDir: target })).rejects.toMatchObject({
      code: 'target_not_empty',
      message: expect.stringContaining(IMPORT_MARKER),
    });
  });

  it('export refuses a dirty tree unless allowed, and records it', async () => {
    await writeFile(path.join(repo, 'people', 'stray.md'), 'uncommitted');
    const out = path.join(root, 'export');
    await expect(exportArchive({ repoRoot: repo, outDir: out })).rejects.toMatchObject({ code: 'dirty' });
    await expect(stat(out)).rejects.toThrow();
    const { manifest } = await exportArchive({ repoRoot: repo, outDir: out, allowDirty: true });
    expect(manifest.dirty_at_export).toEqual({ count: 1 });
    expect(manifest.entity_counts.person).toBe(4); // the stray file is not exported
  });

  it('export refuses an empty repo, an existing folder and a folder inside the repo', async () => {
    const empty = path.join(root, 'empty');
    await mkdir(empty);
    await gitInit(empty);
    await expect(exportArchive({ repoRoot: empty, outDir: path.join(root, 'e1') })).rejects.toMatchObject({ code: 'no_commits' });

    const busy = path.join(root, 'busy');
    await mkdir(busy);
    await writeFile(path.join(busy, 'x'), 'x');
    await expect(exportArchive({ repoRoot: repo, outDir: busy })).rejects.toMatchObject({ code: 'out_exists' });
    await expect(exportArchive({ repoRoot: repo, outDir: path.join(repo, 'exports', 'full') })).rejects.toMatchObject({ code: 'usage' });
  });

  it('a failure mid-export leaves neither the folder nor a .partial', async () => {
    const out = path.join(root, 'export');
    const failing: BlobSource = {
      async *list() {
        yield { sha256: sha256(Buffer.from('a')), size: 1 };
      },
      open: async () => {
        throw new Error('blob store unreachable');
      },
    };
    await expect(exportArchive({ repoRoot: repo, outDir: out, blobSource: failing })).rejects.toThrow('blob store unreachable');
    await expect(stat(out)).rejects.toThrow();
    await expect(stat(`${out}.partial`)).rejects.toThrow();
  });

  it('blobs round-trip through a source and a sink; corrupted or unreceivable blobs are refused', async () => {
    const store = path.join(root, 'store');
    await mkdir(store);
    const a = Buffer.from('blob A bytes');
    const b = Buffer.from('blob B, a little longer');
    await writeFile(path.join(store, sha256(a)), a);
    await writeFile(path.join(store, sha256(b)), b);

    const out = path.join(root, 'export');
    const { manifest } = await exportArchive({ repoRoot: repo, outDir: out, blobSource: folderBlobs(store) });
    expect(manifest.blobs.map((x) => x.sha256)).toEqual([sha256(a), sha256(b)].sort());
    expect(await readFile(path.join(out, blobKey(sha256(a))))).toEqual(a);

    // No sink: refused before anything is created.
    const target = path.join(root, 'restored');
    await expect(importArchive({ exportDir: out, targetDir: target })).rejects.toMatchObject({ code: 'no_blob_sink' });
    await expect(stat(target)).rejects.toThrow();

    // With a sink that already has one of them.
    const restoredStore = path.join(root, 'restored-store');
    await mkdir(restoredStore);
    await writeFile(path.join(restoredStore, sha256(a)), a);
    const report = await importArchive({ exportDir: out, targetDir: target, blobSink: folderBlobs(restoredStore) });
    expect(report.blobs).toMatchObject({ written: 1, already_present: 1, total: 2, mode: 'full', skipped: 0, not_in_export: 0 });
    expect(await readFile(path.join(restoredStore, sha256(b)))).toEqual(b);

    // A corrupted or missing blob in the export is refused, and no target is created.
    await writeFile(path.join(out, blobKey(sha256(b))), Buffer.from('tampered'));
    await expect(
      importArchive({ exportDir: out, targetDir: path.join(root, 'restored-2'), blobSink: folderBlobs(path.join(root, 's2')) }),
    ).rejects.toMatchObject({ code: 'checksum' });
    await expect(stat(path.join(root, 'restored-2'))).rejects.toThrow();
    await rm(path.join(out, blobKey(sha256(b))));
    await expect(
      importArchive({ exportDir: out, targetDir: path.join(root, 'restored-3'), blobSink: folderBlobs(path.join(root, 's3')) }),
    ).rejects.toMatchObject({ code: 'checksum', message: expect.stringContaining('missing') });
    await expect(stat(path.join(root, 'restored-3'))).rejects.toThrow();
  });

  it('export refuses a blob whose bytes do not match its name', async () => {
    const lying: BlobSource = {
      async *list() {
        yield { sha256: sha256(Buffer.from('claimed')), size: 7 };
      },
      open: async () => Readable.from([Buffer.from('actual!')]),
    };
    const out = path.join(root, 'export');
    const err = await exportArchive({ repoRoot: repo, outDir: out, blobSource: lying }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BackupError);
    expect((err as BackupError).code).toBe('checksum');
    await expect(stat(out)).rejects.toThrow();
  });

  it('a detached HEAD on a commit no branch or tag reaches is restored', async () => {
    await git(repo, ['checkout', '-q', '--detach']);
    const lone = person('Fritz Detached');
    await writeEntityFile(repo, 'person', lone.frontmatter.id, lone);
    await commitAll(repo, 'detached work');
    const head = await git(repo, ['rev-parse', 'HEAD']);
    const out = path.join(root, 'export');
    await exportArchive({ repoRoot: repo, outDir: out });
    const target = path.join(root, 'restored');
    const report = await importArchive({ exportDir: out, targetDir: target });
    expect(report.ok).toBe(true);
    expect(await git(target, ['rev-parse', 'HEAD'])).toBe(head);
    expect(report.index.entities).toBe(6);
  });

  it('a manifest that disagrees with the bundle is refused before any target exists', async () => {
    const out = path.join(root, 'export');
    await exportArchive({ repoRoot: repo, outDir: out });
    const manifestPath = path.join(out, MANIFEST_FILE);
    const m = JSON.parse(await readFile(manifestPath, 'utf8')) as { refs: Record<string, string> };
    const sideSha = m.refs['refs/heads/side'] ?? '';
    m.refs['refs/heads/extra'] = sideSha; // the bundle has no such branch
    await writeFile(manifestPath, JSON.stringify(m));
    const target = path.join(root, 'restored');
    await expect(importArchive({ exportDir: out, targetDir: target })).rejects.toMatchObject({ code: 'refs_mismatch' });
    await expect(stat(target)).rejects.toThrow();
  });

  it('a staging file that cannot be loaded fails verification and keeps the target', async () => {
    await writeFile(path.join(repo, 'staging', 'B-1', 'broken.md'), '---\nnot: [valid\n---\n');
    await commitAll(repo, 'broken staging file');
    const out = path.join(root, 'export');
    await exportArchive({ repoRoot: repo, outDir: out });
    const target = path.join(root, 'restored');
    const err = (await importArchive({ exportDir: out, targetDir: target }).catch((e: unknown) => e)) as RestoreVerificationError;
    expect(err).toBeInstanceOf(RestoreVerificationError);
    expect(err.report.index.staging_skipped).toBe(1);
    expect(err.report.target_kept).toBe(true);
    expect(err.problems.join('\n')).toMatch(/could not be loaded/);
  });

  it('blobs are not written to the store when the restore fails verification', async () => {
    const store = path.join(root, 'store');
    await mkdir(store);
    const a = Buffer.from('blob A bytes');
    await writeFile(path.join(store, sha256(a)), a);
    const out = path.join(root, 'export');
    await exportArchive({ repoRoot: repo, outDir: out, blobSource: folderBlobs(store) });
    const manifestPath = path.join(out, MANIFEST_FILE);
    const m = JSON.parse(await readFile(manifestPath, 'utf8')) as { staging_count: number };
    m.staging_count = 7;
    await writeFile(manifestPath, JSON.stringify(m));
    const sinkDir = path.join(root, 'sink');
    await expect(importArchive({ exportDir: out, targetDir: path.join(root, 'restored'), blobSink: folderBlobs(sinkDir) })).rejects.toBeInstanceOf(
      RestoreVerificationError,
    );
    await expect(readdir(sinkDir)).rejects.toThrow(); // the sink was never touched
  });

  it('export refuses a symlinked or "..backup" folder inside the repo, a subfolder or a bare repo', async () => {
    await symlink(repo, path.join(root, 'link-to-repo'));
    await expect(exportArchive({ repoRoot: repo, outDir: path.join(root, 'link-to-repo', 'exp') })).rejects.toMatchObject({ code: 'usage' });
    await expect(exportArchive({ repoRoot: repo, outDir: path.join(repo, '..backup') })).rejects.toMatchObject({ code: 'usage' });
    await expect(exportArchive({ repoRoot: path.join(repo, 'people'), outDir: path.join(root, 'e2') })).rejects.toMatchObject({ code: 'usage' });
    const bare = path.join(root, 'bare.git');
    await git(root, ['clone', '-q', '--bare', repo, bare]);
    await expect(exportArchive({ repoRoot: bare, outDir: path.join(root, 'e3') })).rejects.toMatchObject({ code: 'usage' });
  });

  it('an occupied .partial is refused and left alone', async () => {
    const out = path.join(root, 'export');
    await mkdir(`${out}.partial`);
    await writeFile(path.join(`${out}.partial`, 'theirs'), 'another export');
    await expect(exportArchive({ repoRoot: repo, outDir: out })).rejects.toMatchObject({ code: 'out_exists' });
    expect(await readFile(path.join(`${out}.partial`, 'theirs'), 'utf8')).toBe('another export');
  });

  it('import refuses a target inside a git work tree unless allowed', async () => {
    const out = path.join(root, 'export');
    await exportArchive({ repoRoot: repo, outDir: out });
    await expect(importArchive({ exportDir: out, targetDir: path.join(repo, 'nested') })).rejects.toMatchObject({ code: 'usage' });
    await expect(stat(path.join(repo, 'nested'))).rejects.toThrow();
  });

  it('GIT_DIR and GIT_WORK_TREE in the environment do not redirect git', async () => {
    const decoy = path.join(root, 'decoy');
    await mkdir(decoy);
    await gitInit(decoy);
    const saved = { dir: process.env.GIT_DIR, tree: process.env.GIT_WORK_TREE };
    process.env.GIT_DIR = path.join(decoy, '.git');
    process.env.GIT_WORK_TREE = decoy;
    try {
      const out = path.join(root, 'export');
      const { manifest } = await exportArchive({ repoRoot: repo, outDir: out });
      expect(manifest.entity_counts.person).toBe(4);
      const report = await importArchive({ exportDir: out, targetDir: path.join(root, 'restored') });
      expect(report.ok).toBe(true);
    } finally {
      if (saved.dir === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = saved.dir;
      if (saved.tree === undefined) delete process.env.GIT_WORK_TREE;
      else process.env.GIT_WORK_TREE = saved.tree;
    }
    await expect(git(decoy, ['rev-parse', '--verify', '-q', 'HEAD'])).rejects.toThrow(); // the decoy was never written to
  });

  it('duplicate blobs from a source are merged; conflicting sizes are refused', async () => {
    const a = Buffer.from('dup');
    const dup: BlobSource = {
      async *list() {
        yield { sha256: sha256(a), size: 3 };
        yield { sha256: sha256(a), size: 3 };
      },
      open: async () => Readable.from([a]),
    };
    const { manifest } = await exportArchive({ repoRoot: repo, outDir: path.join(root, 'e1'), blobSource: dup });
    expect(manifest.blobs).toHaveLength(1);
    const conflicting: BlobSource = {
      async *list() {
        yield { sha256: sha256(a), size: 3 };
        yield { sha256: sha256(a), size: 4 };
      },
      open: async () => Readable.from([a]),
    };
    await expect(exportArchive({ repoRoot: repo, outDir: path.join(root, 'e2'), blobSource: conflicting })).rejects.toMatchObject({ code: 'checksum' });
  });

  it('the manifest records the object format and a nested .md is not counted as an entity', async () => {
    await mkdir(path.join(repo, 'people', 'notes'), { recursive: true });
    await writeFile(path.join(repo, 'people', 'notes', 'README.md'), '# notes\n');
    await commitAll(repo, 'nested notes');
    const out = path.join(root, 'export');
    const { manifest } = await exportArchive({ repoRoot: repo, outDir: out });
    expect(manifest.object_format).toBe('sha1');
    expect(manifest.entity_counts.person).toBe(4);
    const report = await importArchive({ exportDir: out, targetDir: path.join(root, 'restored') });
    expect(report.index.entities).toBe(5);
  });
});

/** Story 26.7 T10a — an attachment record that names its file by sha256 and size only. */
async function writeRecord(repo: string, bytes: Buffer, storage: 'blob' | 'git' = 'blob'): Promise<string> {
  const id = newAttachmentId();
  await writeEntityFile(repo, 'attachment', id, {
    frontmatter: {
      ...newFrontmatterBase({ id, type: 'attachment', schemaVersion: 2, now: NOW, by: { kind: 'human' } }),
      kind: storage === 'blob' ? 'img' : 'text',
      mime: storage === 'blob' ? 'image/png' : 'text/plain',
      sha256: sha256(bytes),
      size_bytes: bytes.length,
      storage,
      ...(storage === 'git' ? { local_path: 'attachments/text/t.txt' } : {}),
      extraction_status: 'not_applicable',
    } as unknown as EntityFile['frontmatter'],
    body: '',
  });
  return id;
}

describe('export modes: data-only and full with blobs (Story 26.7 T10a)', () => {
  let root: string;
  let repo: string;
  const A = Buffer.from('scan A, a portrait');
  const B = Buffer.from('scan B, a census page — longer');
  const T = Buffer.from('a text transcript kept in git');

  // Built once (the repo plus four blob records); each test works on its own copy.
  let template: TemplateHandle | undefined;
  beforeAll(async () => {
    template = await buildTemplate('ancestry-backup-modes-template-', async (dir) => {
      const r = await makeRepo(dir);
      await writeRecord(r, A);
      await writeRecord(r, A); // two records, one file
      await writeRecord(r, B);
      await writeRecord(r, T, 'git');
      await commitAll(r, 'blob records');
    });
  });
  afterAll(async () => {
    await template?.dispose();
  });

  beforeEach(async () => {
    root = await copyTemplate(template!.dir, 'ancestry-backup-modes-');
    repo = path.join(root, 'data');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function storeWith(...files: Buffer[]): Promise<string> {
    const dir = path.join(root, `store-${files.length}-${Math.random().toString(36).slice(2)}`);
    await mkdir(dir);
    for (const f of files) await writeFile(path.join(dir, sha256(f)), f);
    return dir;
  }

  it('blobRefsAtRev lists each blob the records need once, ignoring git-stored text', async () => {
    expect(await blobRefsAtRev(repo, 'HEAD')).toEqual(
      [{ sha256: sha256(A), size: A.length }, { sha256: sha256(B), size: B.length }].sort((x, y) => (x.sha256 < y.sha256 ? -1 : 1)),
    );
    // Read at the revision, not from the working tree.
    await writeRecord(repo, Buffer.from('uncommitted'));
    expect(await blobRefsAtRev(repo, 'HEAD')).toHaveLength(2);
    expect(await blobRefsAtRev(repo, 'HEAD~1')).toEqual([]);
  });

  it('blobRefsAtRev refuses a blob record without a usable sha256', async () => {
    const id = newAttachmentId();
    await writeEntityFile(repo, 'attachment', id, {
      frontmatter: { ...newFrontmatterBase({ id, type: 'attachment', schemaVersion: 2, now: NOW, by: { kind: 'human' } }), storage: 'blob', sha256: 'nope', size_bytes: 3 } as unknown as EntityFile['frontmatter'],
      body: '',
    });
    await commitAll(repo, 'bad record');
    await expect(blobRefsAtRev(repo, 'HEAD')).rejects.toMatchObject({ code: 'io', message: expect.stringContaining('without a usable sha256') });
  });

  it('data-only (no source): no blobs, the mode and the needed count are recorded, and import says what is missing', async () => {
    const out = path.join(root, 'export');
    const { manifest } = await exportArchive({ repoRoot: repo, outDir: out });
    expect(manifest).toMatchObject({ blobs: [], blobs_mode: 'data-only', blobs_referenced: 2 });
    expect(await readdir(path.join(out, 'blobs'))).toEqual([]);
    const notes: string[] = [];
    const report = await importArchive({ exportDir: out, targetDir: path.join(root, 'restored'), onProgress: (m) => notes.push(m) });
    expect(report.blobs).toEqual({ written: 0, already_present: 0, total: 0, mode: 'data-only', skipped: 0, not_in_export: 2 });
    expect(notes.some((n) => n.includes('2 file(s) the records need are not in it'))).toBe(true);
  });

  it('full: every listed blob is copied, and the export restores into a different, empty store', async () => {
    const extra = Buffer.from('an upload no record names yet (e.g. an open proposal)');
    const source = await storeWith(A, B, extra);
    const out = path.join(root, 'export');
    const { manifest } = await exportArchive({ repoRoot: repo, outDir: out, blobSource: folderBlobs(source) });
    expect(manifest).toMatchObject({ blobs_mode: 'full', blobs_referenced: 2 });
    expect(manifest.blobs).toHaveLength(3);

    // A new system: an empty store of its own, never the source.
    const fresh = path.join(root, 'fresh-store');
    const target = path.join(root, 'restored');
    const report = await importArchive({ exportDir: out, targetDir: target, blobSink: folderBlobs(fresh) });
    expect(report.ok).toBe(true);
    expect(report.blobs).toEqual({ written: 3, already_present: 0, total: 3, mode: 'full', skipped: 0, not_in_export: 0 });
    // Every file the restored records name is in the new store, byte for byte.
    for (const ref of await blobRefsAtRev(target, 'HEAD')) {
      const bytes = await readFile(path.join(fresh, ref.sha256));
      expect(sha256(bytes)).toBe(ref.sha256);
      expect(bytes.length).toBe(ref.size);
    }
    // The records hold no store location: nothing to rewrite on a new system.
    // (Only real store addresses: a bare "s3" also matches random ULIDs and hashes.)
    const records = await git(target, ['grep', '-l', '-i', '-E', 'r2\\.cloudflarestorage|s3://|amazonaws|bucket|https?://', '--', 'attachment-records']).catch(() => '');
    expect(records).toBe('');
  });

  it('full: a file a record needs that is missing from the store (or has another size) refuses the export', async () => {
    const out = path.join(root, 'export');
    const err = await exportArchive({ repoRoot: repo, outDir: out, blobSource: folderBlobs(await storeWith(A)) }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'blobs_incomplete', message: expect.stringContaining('1 of the 2 blob(s)') });
    expect((err as Error).message).toContain(sha256(B));
    await expect(stat(out)).rejects.toThrow();
    await expect(stat(`${out}.partial`)).rejects.toThrow();

    const wrongSize: BlobSource = {
      async *list() {
        yield { sha256: sha256(A), size: A.length };
        yield { sha256: sha256(B), size: B.length + 1 };
      },
      open: async () => Readable.from([A]),
    };
    await expect(exportArchive({ repoRoot: repo, outDir: out, blobSource: wrongSize })).rejects.toMatchObject({ code: 'blobs_incomplete' });
  });

  it('import with skipBlobs restores git only from a full export, verifying but not writing the blobs', async () => {
    const out = path.join(root, 'export');
    await exportArchive({ repoRoot: repo, outDir: out, blobSource: folderBlobs(await storeWith(A, B)) });
    const sink = path.join(root, 'untouched-store');
    const report = await importArchive({ exportDir: out, targetDir: path.join(root, 'restored'), skipBlobs: true });
    expect(report.blobs).toMatchObject({ written: 0, skipped: 2, total: 2, mode: 'full' });
    await expect(stat(sink)).rejects.toThrow();
    // A damaged blob is still refused with skipBlobs.
    await writeFile(path.join(out, blobKey(sha256(A))), Buffer.from('tampered'));
    await expect(importArchive({ exportDir: out, targetDir: path.join(root, 'restored-2'), skipBlobs: true })).rejects.toMatchObject({ code: 'checksum' });
  });

  it('the manifest refuses a bad blobs_mode, a data-only export that lists blobs, and a bad count; old manifests still parse', async () => {
    const out = path.join(root, 'export');
    const { manifest } = await exportArchive({ repoRoot: repo, outDir: out });
    const raw = JSON.parse(JSON.stringify(manifest)) as Record<string, unknown>;
    expect(() => parseManifest({ ...raw, blobs_mode: 'some' })).toThrow(/blobs_mode/);
    expect(() => parseManifest({ ...raw, blobs: [{ sha256: sha256(A), size: A.length }] })).toThrow(/data-only export lists blobs/);
    expect(() => parseManifest({ ...raw, blobs_referenced: -1 })).toThrow(/blobs_referenced/);
    const { blobs_mode: _m, blobs_referenced: _r, ...old } = raw;
    expect(parseManifest(old).blobs_mode).toBeUndefined();
    const report = await importArchive({ exportDir: out, targetDir: path.join(root, 'restored') });
    expect(report.blobs.mode).toBe('data-only');
  });
});
