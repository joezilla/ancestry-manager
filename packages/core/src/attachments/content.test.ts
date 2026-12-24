import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BlobIntegrityError, BlobNotFoundError } from '../blobs/errors.js';
import { blobKey } from '../blobs/keys.js';
import { createLocalBlobStore } from '../blobs/local.js';
import type { BlobStore } from '../blobs/types.js';
import { AttachmentContentError, attachmentContent, openAttachment, readAttachmentBuffer, withAttachmentFile, withAttachmentSource, type AttachmentSource } from './content.js';

/** Story 26.4 — the attachment content accessor on a real repo folder and a real local blob store. */

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
async function readAll(r: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

describe('attachment content accessor (Story 26.4)', () => {
  let root: string;
  let repo: string;
  let store: BlobStore;
  const bytes = Buffer.from('synthetic scan bytes 0123456789');

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ancestry-content-'));
    repo = path.join(root, 'data');
    await mkdir(path.join(repo, 'attachments', 'img'), { recursive: true });
    await writeFile(path.join(repo, 'attachments', 'img', 'scan.jpg'), bytes);
    store = await createLocalBlobStore({ dir: path.join(root, 'blobs') });
    await store.put({ sha256: sha(bytes), size: bytes.length }, Readable.from([bytes]));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const v1 = () => ({ id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X', schema_version: 1, local_path: 'attachments/img/scan.jpg', sha256: sha(bytes), size_bytes: bytes.length });
  const blob = () => ({ id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0Y', schema_version: 2, storage: 'blob', sha256: sha(bytes), size_bytes: bytes.length, original_filename: 'scan.JPG' });

  it('says where the binary lives: v1 and storage git → the repo file; storage blob → the store', () => {
    expect(attachmentContent(v1())).toEqual({ kind: 'git', relPath: 'attachments/img/scan.jpg' });
    expect(attachmentContent({ ...v1(), schema_version: 2, storage: 'git' })).toEqual({ kind: 'git', relPath: 'attachments/img/scan.jpg' });
    expect(attachmentContent(blob())).toEqual({ kind: 'blob', ref: { sha256: sha(bytes), size: bytes.length } });
    for (const bad of [{ ...blob(), sha256: 'nope' }, { ...v1(), local_path: undefined }, { ...blob(), storage: 'cloud' }]) {
      expect(() => attachmentContent(bad)).toThrow(AttachmentContentError);
    }
  });

  it('opens git and blob records, whole and by range', async () => {
    expect((await readAll(await openAttachment({ dataRepoRoot: repo }, v1()))).equals(bytes)).toBe(true);
    expect((await readAll(await openAttachment({ dataRepoRoot: repo, blobStore: store }, blob()))).equals(bytes)).toBe(true);
    expect((await readAll(await openAttachment({ dataRepoRoot: repo }, v1(), { start: 2, end: 5 }))).equals(bytes.subarray(2, 6))).toBe(true);
    expect((await readAll(await openAttachment({ dataRepoRoot: repo, blobStore: store }, blob(), { start: 2, end: 5 }))).equals(bytes.subarray(2, 6))).toBe(true);
  });

  it('a blob record without a store, a missing blob and an unsafe or missing git path are clear errors', async () => {
    await expect(openAttachment({ dataRepoRoot: repo }, blob())).rejects.toMatchObject({ code: 'no_store' });
    const other = Buffer.from('never stored');
    await expect(openAttachment({ dataRepoRoot: repo, blobStore: store }, { ...blob(), sha256: sha(other), size_bytes: other.length })).rejects.toBeInstanceOf(BlobNotFoundError);
    await expect(openAttachment({ dataRepoRoot: repo }, { ...v1(), local_path: 'attachments/img/missing.jpg' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(openAttachment({ dataRepoRoot: repo }, { ...v1(), local_path: 'attachments/../secret.txt' })).rejects.toMatchObject({ code: 'unsafe_path' });
    await writeFile(path.join(root, 'outside.txt'), 'outside');
    await symlink(path.join(root, 'outside.txt'), path.join(repo, 'attachments', 'img', 'link.jpg'));
    await expect(openAttachment({ dataRepoRoot: repo }, { ...v1(), local_path: 'attachments/img/link.jpg' })).rejects.toMatchObject({ code: 'unsafe_path' });
  });

  it('readAttachmentBuffer refuses files over the limit before reading', async () => {
    expect((await readAttachmentBuffer({ dataRepoRoot: repo, blobStore: store }, blob(), { maxBytes: 1000 })).equals(bytes)).toBe(true);
    expect((await readAttachmentBuffer({ dataRepoRoot: repo }, v1(), { maxBytes: 1000 })).equals(bytes)).toBe(true);
    await expect(readAttachmentBuffer({ dataRepoRoot: repo, blobStore: store }, blob(), { maxBytes: 4 })).rejects.toMatchObject({ code: 'too_large' });
    await expect(readAttachmentBuffer({ dataRepoRoot: repo }, v1(), { maxBytes: 4 })).rejects.toMatchObject({ code: 'too_large' });
  });

  it('readAttachmentBuffer verifies blob bytes: a same-size damaged blob is BlobIntegrityError', async () => {
    const damaged = Buffer.from(bytes);
    damaged[0] = damaged[0]! ^ 0xff;
    await writeFile(path.join(root, 'blobs', blobKey(sha(bytes))), damaged);
    await expect(readAttachmentBuffer({ dataRepoRoot: repo, blobStore: store }, blob(), { maxBytes: 1000 })).rejects.toBeInstanceOf(BlobIntegrityError);
  });

  it('Story 26.5: withAttachmentSource gives the store\'s own file (no copy), a signed URL when only the remote has it, a copy as a last resort', async () => {
    const seen: AttachmentSource[] = [];
    const record = (fn: (s: AttachmentSource) => Promise<void>) => fn;
    // Local driver: its blob file, no temp copy.
    await withAttachmentSource({ dataRepoRoot: repo, blobStore: store }, blob(), record(async (s) => void seen.push(s)));
    expect(seen[0]?.kind).toBe('path');
    expect(seen[0]?.kind === 'path' && seen[0].path.endsWith(path.join('blobs', blobKey(sha(bytes))))).toBe(true);
    await expect(readdir(path.join(repo, '.ancestry-manager-state', 'tmp'))).rejects.toThrow();
    // git: the repo file.
    await withAttachmentSource({ dataRepoRoot: repo }, v1(), record(async (s) => void seen.push(s)));
    expect(seen[1]).toMatchObject({ kind: 'path' });
    // A remote-only store that can sign: a URL (asked as an attachment, never logged by the caller).
    const signing: BlobStore = { ...store, localPath: async () => null, signedUrl: async (_s, o) => `https://r2.example.test/x?d=${o.disposition}` };
    await withAttachmentSource({ dataRepoRoot: repo, blobStore: signing }, blob(), record(async (s) => void seen.push(s)), { signedUrlSeconds: 60 });
    expect(seen[2]).toEqual({ kind: 'url', url: 'https://r2.example.test/x?d=attachment' });
    // Neither: the verified temporary copy (removed afterwards).
    const neither: BlobStore = { ...store, localPath: async () => null, signedUrl: async () => null };
    let copied = '';
    await withAttachmentSource({ dataRepoRoot: repo, blobStore: neither }, blob(), async (s) => {
      copied = s.kind === 'path' ? s.path : '';
    });
    expect(copied).toContain(path.join('.ancestry-manager-state', 'tmp'));
  });

  it('Story 26.5 review: a local copy that disappears while the tool reads it falls back to a private verified copy', async () => {
    const vanishing = path.join(root, 'vanishing-copy');
    await writeFile(vanishing, bytes);
    const flaky: BlobStore = { ...store, localPath: async () => vanishing };
    const seenPaths: string[] = [];
    await withAttachmentSource({ dataRepoRoot: repo, blobStore: flaky }, blob(), async (s) => {
      if (s.kind !== 'path') throw new Error('expected a path');
      seenPaths.push(s.path);
      if (s.path === vanishing) {
        await rm(vanishing);
        throw new Error('ENOENT: no such file');
      }
    });
    expect(seenPaths[0]).toBe(vanishing);
    expect(seenPaths[1]).toContain(path.join('.ancestry-manager-state', 'tmp'));
  });

  it('withAttachmentFile gives a real path (git) or a verified temp copy (blob) that is always removed', async () => {
    const gitPath = await withAttachmentFile({ dataRepoRoot: repo }, v1(), async (p) => p);
    expect(gitPath.endsWith(path.join('attachments', 'img', 'scan.jpg'))).toBe(true);
    let seen = '';
    await withAttachmentFile({ dataRepoRoot: repo, blobStore: store }, blob(), async (p) => {
      seen = p;
      expect(path.extname(p)).toBe('.jpg');
      expect((await readAll(Readable.from([await (await import('node:fs/promises')).readFile(p)]))).equals(bytes)).toBe(true);
    });
    expect(seen).toContain(path.join('.ancestry-manager-state', 'tmp'));
    await expect(withAttachmentFile({ dataRepoRoot: repo, blobStore: store }, blob(), async () => {
      throw new Error('tool crashed');
    })).rejects.toThrow('tool crashed');
    expect(await readdir(path.join(repo, '.ancestry-manager-state', 'tmp'))).toEqual([]);
  });
});

describe('sweepAttachmentTemp (Story 26.4)', () => {
  it('removes old temp entries and keeps recent ones', async () => {
    const { sweepAttachmentTemp } = await import('./content.js');
    const { utimes } = await import('node:fs/promises');
    const repo = await mkdtemp(path.join(tmpdir(), 'ancestry-sweep-'));
    try {
      const up = path.join(repo, '.ancestry-manager-state', 'upload-tmp');
      const tmp = path.join(repo, '.ancestry-manager-state', 'tmp', 'att-old');
      await mkdir(up, { recursive: true });
      await mkdir(tmp, { recursive: true });
      await writeFile(path.join(up, '.old.uploading'), 'x');
      await writeFile(path.join(up, '.new.uploading'), 'y');
      const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
      await utimes(path.join(up, '.old.uploading'), old, old);
      await utimes(tmp, old, old);
      expect(await sweepAttachmentTemp(repo)).toBe(2);
      expect(await readdir(up)).toEqual(['.new.uploading']);
      expect(await readdir(path.join(repo, '.ancestry-manager-state', 'tmp'))).toEqual([]);
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });
});
