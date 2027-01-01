import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from './database.js';
import { rebuildIndex } from './rebuild.js';
import { deleteEntity } from './upsert.js';
import { searchAttachments } from './search.js';
import {
  attachmentTextCacheDir,
  backfillAttachmentTextSources,
  markAttachmentTextRestoreFailed,
  readAttachmentTextCache,
  replaceAttachmentTextRows,
  restoreAttachmentText,
  saveAttachmentTextToCache,
  writeAttachmentTextCache,
} from './attachment-text.js';
import { serializeFrontmatter } from '../canonical-store/parse-frontmatter.js';
import type { EntityFile } from '../types/frontmatter.js';
import { initializeDataRepo, gitInit, SchemaValidator, newRequestId } from '../index.js';
import { withTransaction } from '../transaction/index.js';

/** Story 35.8 — PDF text survives an index rebuild. Invented records only. */

const AT1 = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA1A';
const AT2 = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA1B';
const SHA1 = '1'.repeat(64);
const SHA2 = '2'.repeat(64);
const att = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'attachment',
  schema_version: 2,
  created: '2026-12-21T00:00:00.000Z',
  created_by: { kind: 'human' },
  updated: '2026-12-21T00:00:00.000Z',
  updated_by: { kind: 'human' },
  visibility: 'private',
  tags: [],
  kind: 'doc',
  mime: 'application/pdf',
  storage: 'blob',
  sha256: 'a'.repeat(64),
  size_bytes: 10,
  original_filename: 'letter.pdf',
  extraction_status: 'succeeded',
  ...extra,
});
const pages = [
  { page_number: 1, content: 'Dear Otto Reppot, the harvest was good' },
  { page_number: 2, content: 'greetings from Wittenhagen' },
];

describe('attachment text: cache, rebuild restore, prune (Story 35.8)', () => {
  let root: string;
  let repo: string;
  let state: string;
  let dbPath: string;
  let idx: IndexDatabase | undefined;
  const writeAtt = (fm: Record<string, unknown>) =>
    writeFile(path.join(repo, 'attachment-records', `${fm.id as string}.md`), serializeFrontmatter({ frontmatter: fm, body: '' } as unknown as EntityFile));
  const count = (i: IndexDatabase, id: string) => (i.db.prepare('SELECT count(*) AS n FROM attachment_text WHERE attachment_id = ?').get(id) as { n: number }).n;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'am-atttext-'));
    repo = path.join(root, 'repo');
    state = path.join(root, 'state');
    dbPath = path.join(state, 'index.db');
    await mkdir(path.join(repo, 'attachment-records'), { recursive: true });
    await writeAtt(att(AT1, { extracted_text_sha256: SHA1 }));
    await writeAtt(att(AT2, { extracted_text_sha256: SHA2 }));
  });
  afterEach(async () => {
    try {
      idx?.close();
    } catch {
      /* closed */
    }
    idx = undefined;
    await rm(root, { recursive: true, force: true });
  });

  it('cache folder: next to the index, main\'s for a branch index, none in memory; damaged files read as missing', async () => {
    idx = await IndexDatabase.open(dbPath);
    expect(attachmentTextCacheDir(idx)).toBe(path.join(state, 'attachment-text'));
    const branch = await IndexDatabase.open(path.join(state, 'worktrees', 'abc123', 'index.db'));
    try {
      expect(attachmentTextCacheDir(branch)).toBe(path.join(state, 'attachment-text'));
    } finally {
      branch.close();
    }
    const mem = await IndexDatabase.openInMemory();
    expect(attachmentTextCacheDir(mem)).toBeNull();
    mem.close();

    const dir = attachmentTextCacheDir(idx)!;
    await writeAttachmentTextCache(dir, SHA1, { sha256_of_content: SHA1, pages });
    expect(await readAttachmentTextCache(dir, SHA1)).toEqual({ v: 1, sha256_of_content: SHA1, pages });
    await writeFile(path.join(dir, SHA1.slice(0, 2), `${SHA1}.json`), '{"v":1,"pages":[{"page_number":0}]}');
    expect(await readAttachmentTextCache(dir, SHA1)).toBeNull();
    expect(await readAttachmentTextCache(dir, 'not-a-sha')).toBeNull();
    await expect(writeAttachmentTextCache(dir, '../escape', { sha256_of_content: SHA1, pages })).rejects.toThrow();
  });

  it('a deleted index.db gets its PDF text back from the cache on rebuild; the ones with no cache are reported missing', async () => {
    idx = await IndexDatabase.open(dbPath);
    const first = await rebuildIndex(idx, repo);
    expect(first.attachment_text).toMatchObject({ kept: 0, restored: 0, missing: 2 });
    expect(first.attachment_text.missingIds.map((m) => m.attachment_id).sort()).toEqual([AT1, AT2]);
    replaceAttachmentTextRows(idx, AT1, SHA1, pages);
    await saveAttachmentTextToCache(idx, [AT1]);
    idx.close();
    for (const f of ['index.db', 'index.db-wal', 'index.db-shm']) await rm(path.join(state, f), { force: true });

    idx = await IndexDatabase.open(dbPath);
    expect(searchAttachments(idx, 'harvest')).toHaveLength(0);
    const built = await rebuildIndex(idx, repo);
    expect(built.attachment_text).toMatchObject({ kept: 0, restored: 1, pruned: 0, missing: 1 });
    expect(built.attachment_text.missingIds).toEqual([{ attachment_id: AT2, extracted_text_sha256: SHA2 }]);
    const hits = searchAttachments(idx, 'harvest');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ attachmentId: AT1, pageNumber: 1, sha256OfContent: SHA1 });
    expect(searchAttachments(idx, 'Wittenhagen')[0]?.pageNumber).toBe(2);
  });

  it('an index read before 35.8 (rows, no cache) seeds the cache on rebuild; an in-place rebuild keeps rows as they are', async () => {
    idx = await IndexDatabase.open(dbPath);
    await rebuildIndex(idx, repo);
    replaceAttachmentTextRows(idx, AT1, SHA1, pages); // as the old write path did: rows only
    const dir = attachmentTextCacheDir(idx)!;
    expect(existsSync(path.join(dir, SHA1.slice(0, 2), `${SHA1}.json`))).toBe(false);
    const again = await rebuildIndex(idx, repo);
    expect(again.attachment_text).toMatchObject({ kept: 1, restored: 0, missing: 1 });
    expect(count(idx, AT1)).toBe(2);
    expect((await readAttachmentTextCache(dir, SHA1))?.pages).toEqual(pages);
  });

  it('rows of an attachment that is gone are pruned by the rebuild; deleteEntity drops them at once', async () => {
    idx = await IndexDatabase.open(dbPath);
    await rebuildIndex(idx, repo);
    replaceAttachmentTextRows(idx, AT1, SHA1, pages);
    replaceAttachmentTextRows(idx, AT2, SHA2, [{ page_number: 1, content: 'a second letter' }]);
    await unlink(path.join(repo, 'attachment-records', `${AT1}.md`));
    const built = await rebuildIndex(idx, repo);
    expect(built.attachment_text).toMatchObject({ kept: 1, pruned: 1, missing: 0 });
    expect(count(idx, AT1)).toBe(0);
    deleteEntity(idx, AT2);
    expect(count(idx, AT2)).toBe(0);
    expect(idx.db.prepare('SELECT count(*) AS n FROM attachment_text_sources').get()).toEqual({ n: 0 });
  });

  it('a text the server failed to read is not listed again until a rebuild; a record change resets it', async () => {
    idx = await IndexDatabase.open(dbPath);
    await rebuildIndex(idx, repo);
    markAttachmentTextRestoreFailed(idx, AT2, 'NO_TEXT_LAYER');
    const r = await restoreAttachmentText(idx);
    expect(r.missing.map((m) => m.attachment_id)).toEqual([AT1]);
    expect(r.failed_before).toBe(1);
    const rebuilt = await rebuildIndex(idx, repo);
    expect(rebuilt.attachment_text.missing).toBe(2);
    expect(rebuilt.attachment_text.failed_before).toBe(0);
  });

  it('attachments without extracted text are not expected to have any', async () => {
    await writeAtt(att(AT2, { extraction_status: 'pending' }));
    idx = await IndexDatabase.open(dbPath);
    const built = await rebuildIndex(idx, repo);
    expect(built.attachment_text.missingIds.map((m) => m.attachment_id)).toEqual([AT1]);
  });

  it('an older index lists its attachments with text once (backfill), then not again', async () => {
    idx = await IndexDatabase.open(dbPath);
    await rebuildIndex(idx, repo);
    idx.db.exec("DELETE FROM attachment_text_sources; DELETE FROM index_meta WHERE key = 'attachment_text_sources_v1'");
    expect(await backfillAttachmentTextSources(idx, repo)).toEqual({ ran: true, attachments: 2 });
    expect(idx.db.prepare('SELECT count(*) AS n FROM attachment_text_sources').get()).toEqual({ n: 2 });
    expect(await backfillAttachmentTextSources(idx, repo)).toEqual({ ran: false, attachments: 0 });
  });
});

describe('withTransaction saves indexed PDF text to the cache (Story 35.8)', () => {
  let validator: SchemaValidator;
  let root: string;
  let idx: IndexDatabase;
  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'am-atttext-tx-'));
    await initializeDataRepo(root);
    await gitInit(root);
    idx = await IndexDatabase.open(path.join(root, '.ancestry-manager-state', 'index.db'));
  });
  afterEach(async () => {
    idx.close();
    await rm(root, { recursive: true, force: true });
  });

  it('the pages land in the cache under the text sha; a fresh index restores them', async () => {
    const r = await withTransaction(
      {
        dataRepoRoot: root,
        index: idx,
        validator,
        meta: { operation: 'complete_attachment_extraction', summary: 'extract', requestId: newRequestId(), provenance: { kind: 'human' } },
        identity: { name: 't', email: 't@example.invalid' },
        now: () => '2026-12-21T00:00:00.000Z',
      },
      (tx) => {
        tx.deleteAttachmentText(AT1);
        for (const p of pages) tx.upsertAttachmentText({ attachment_id: AT1, page_number: p.page_number, content: p.content, sha256_of_content: SHA1 });
        tx.writeEntity('attachment', { frontmatter: att(AT1, { extracted_text_sha256: SHA1 }) as never, body: '' });
      },
    );
    expect(r.ok).toBe(true);
    const dir = attachmentTextCacheDir(idx)!;
    const cached = JSON.parse(await readFile(path.join(dir, SHA1.slice(0, 2), `${SHA1}.json`), 'utf8'));
    expect(cached).toEqual({ v: 1, sha256_of_content: SHA1, pages });

    const fresh = await IndexDatabase.open(path.join(root, '.ancestry-manager-state', 'fresh', 'index.db'));
    try {
      // A different folder: its own (empty) cache — copy the entry over as a restore would find it.
      await writeAttachmentTextCache(attachmentTextCacheDir(fresh)!, SHA1, cached);
      const built = await rebuildIndex(fresh, root);
      expect(built.attachment_text).toMatchObject({ restored: 1, missing: 0 });
      expect(searchAttachments(fresh, 'Wittenhagen')).toHaveLength(1);
    } finally {
      fresh.close();
    }
  });
});
