import { mkdir, mkdtemp, readFile, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises';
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
  noteAttachmentTextRestoreAttempt,
  pruneAttachmentTextCache,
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
    const branch = await IndexDatabase.open(path.join(state, 'worktrees', '0123456789ab', 'index.db'));
    try {
      expect(attachmentTextCacheDir(branch)).toBe(path.join(state, 'attachment-text'));
    } finally {
      branch.close();
    }
    // Review 35.8: only the exact branch shape counts — a main state folder that merely sits in a
    // folder named `worktrees` keeps its cache inside itself.
    const lookalike = await IndexDatabase.open(path.join(root, 'worktrees', 'state', 'index.db'));
    try {
      expect(attachmentTextCacheDir(lookalike)).toBe(path.join(root, 'worktrees', 'state', 'attachment-text'));
    } finally {
      lookalike.close();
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
    expect(built.attachment_text.missingIds).toEqual([{ attachment_id: AT2, extracted_text_sha256: SHA2, row_sha256: null }]);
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

  it('review 35.8: cache folders are 0700 and files 0600 (family text)', async () => {
    idx = await IndexDatabase.open(dbPath);
    const dir = attachmentTextCacheDir(idx)!;
    await writeAttachmentTextCache(dir, SHA1, { sha256_of_content: SHA1, pages });
    expect((await stat(path.join(dir, SHA1.slice(0, 2)))).mode & 0o777).toBe(0o700);
    expect((await stat(path.join(dir, SHA1.slice(0, 2), `${SHA1}.json`))).mode & 0o777).toBe(0o600);
  });

  it('review 35.8: outdated rows (another text sha than the record) are replaced from the cache, or kept searchable and listed', async () => {
    idx = await IndexDatabase.open(dbPath);
    await rebuildIndex(idx, repo);
    const OLD = '9'.repeat(64);
    replaceAttachmentTextRows(idx, AT1, OLD, [{ page_number: 1, content: 'an old reading of the letter' }]);
    replaceAttachmentTextRows(idx, AT2, OLD, [{ page_number: 1, content: 'an old reading of the second letter' }]);
    const dir = attachmentTextCacheDir(idx)!;
    await writeAttachmentTextCache(dir, SHA1, { sha256_of_content: SHA1, pages });
    const r = await restoreAttachmentText(idx);
    expect(r).toMatchObject({ kept: 0, restored: 1 });
    expect(searchAttachments(idx, 'harvest')[0]).toMatchObject({ attachmentId: AT1, sha256OfContent: SHA1 });
    expect(searchAttachments(idx, 'reading').map((h) => h.attachmentId)).toEqual([AT2]);
    expect(r.missing).toEqual([{ attachment_id: AT2, extracted_text_sha256: SHA2, row_sha256: OLD }]);
    // The outdated cache entry is never written under the record's key.
    expect(existsSync(path.join(dir, SHA2.slice(0, 2), `${SHA2}.json`))).toBe(false);
    // A rebuild no longer keeps them as they are either.
    const rebuilt = await rebuildIndex(idx, repo);
    expect(rebuilt.attachment_text).toMatchObject({ kept: 1, missing: 1 });
  });

  it('review 35.8: text the server read again under another sha (cached under the record key) counts as current', async () => {
    idx = await IndexDatabase.open(dbPath);
    await rebuildIndex(idx, repo);
    const NEW = '7'.repeat(64);
    replaceAttachmentTextRows(idx, AT1, NEW, pages);
    await writeAttachmentTextCache(attachmentTextCacheDir(idx)!, SHA1, { sha256_of_content: NEW, pages });
    const r = await restoreAttachmentText(idx);
    expect(r).toMatchObject({ kept: 1, restored: 0 });
    expect(r.missing.map((m) => m.attachment_id)).toEqual([AT2]);
    // No second file under the body's sha.
    expect(existsSync(path.join(attachmentTextCacheDir(idx)!, NEW.slice(0, 2), `${NEW}.json`))).toBe(false);
  });

  it('review 35.8: a fill never overwrites text written while the cache was read', async () => {
    idx = await IndexDatabase.open(dbPath);
    await rebuildIndex(idx, repo);
    const dir = attachmentTextCacheDir(idx)!;
    await writeAttachmentTextCache(dir, SHA1, { sha256_of_content: SHA1, pages: [{ page_number: 1, content: 'stale cached words' }] });
    const i = idx;
    // A writer indexes fresh text for AT1 (same record sha) after the cache was read, before the fill.
    const r = await restoreAttachmentText(i, {
      beforeFill: () => replaceAttachmentTextRows(i, AT1, SHA1, [{ page_number: 1, content: 'fresh words' }]),
    });
    expect(r.restored).toBe(0);
    expect(searchAttachments(i, 'fresh')).toHaveLength(1);
    expect(searchAttachments(i, 'stale')).toHaveLength(0);
  });

  it('review 35.8: a large archive is restored in chunks, all of it', async () => {
    const ids: string[] = [];
    for (let n = 0; n < 250; n++) {
      const id = `AT-01HX5K3J9P0E2VKQ8M2N${n.toString(36).toUpperCase().padStart(6, '0')}`;
      ids.push(id);
      await writeAtt(att(id, { extracted_text_sha256: n.toString(16).padStart(64, 'a') }));
    }
    idx = await IndexDatabase.open(dbPath);
    await rebuildIndex(idx, repo);
    const dir = attachmentTextCacheDir(idx)!;
    for (let n = 0; n < 250; n++) {
      await writeAttachmentTextCache(dir, n.toString(16).padStart(64, 'a'), { sha256_of_content: n.toString(16).padStart(64, 'a'), pages: [{ page_number: 1, content: `letter number ${n}` }] });
    }
    const r = await restoreAttachmentText(idx);
    expect(r.restored).toBe(250);
    expect((idx.db.prepare('SELECT count(DISTINCT attachment_id) AS n FROM attachment_text').get() as { n: number }).n).toBe(250);
  });

  it('review 35.8: passing failures are recorded after a few attempts; a record change resets them', async () => {
    idx = await IndexDatabase.open(dbPath);
    await rebuildIndex(idx, repo);
    expect(noteAttachmentTextRestoreAttempt(idx, AT1, 'TIMEOUT', 3)).toBe(false);
    expect(noteAttachmentTextRestoreAttempt(idx, AT1, 'TIMEOUT', 3)).toBe(false);
    expect(noteAttachmentTextRestoreAttempt(idx, AT1, 'TIMEOUT', 3)).toBe(true);
    expect(idx.db.prepare('SELECT restore_failed, restore_attempts FROM attachment_text_sources WHERE attachment_id = ?').get(AT1)).toEqual({ restore_failed: 'TIMEOUT', restore_attempts: 3 });
    await rebuildIndex(idx, repo);
    expect(idx.db.prepare('SELECT restore_failed, restore_attempts FROM attachment_text_sources WHERE attachment_id = ?').get(AT1)).toEqual({ restore_failed: null, restore_attempts: 0 });
  });

  it('review 35.8: an index made before the review gains restore_attempts on open', async () => {
    idx = await IndexDatabase.open(dbPath);
    idx.db.exec('DROP TABLE attachment_text_sources; CREATE TABLE attachment_text_sources (attachment_id TEXT PRIMARY KEY, extracted_text_sha256 TEXT NOT NULL, restore_failed TEXT)');
    idx.close();
    idx = await IndexDatabase.open(dbPath);
    const cols = (idx.db.prepare('PRAGMA table_info(attachment_text_sources)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols).toContain('restore_attempts');
  });

  it('review 35.8: the start removes cache entries no index refers to (old files only; branch references kept; tmp leftovers swept)', async () => {
    idx = await IndexDatabase.open(dbPath);
    await rebuildIndex(idx, repo);
    const dir = attachmentTextCacheDir(idx)!;
    const GONE = '3'.repeat(64);
    const BRANCH_ONLY = '4'.repeat(64);
    const YOUNG = '5'.repeat(64);
    for (const k of [SHA1, GONE, BRANCH_ONLY, YOUNG]) await writeAttachmentTextCache(dir, k, { sha256_of_content: k, pages });
    const tmp = path.join(dir, GONE.slice(0, 2), `${GONE}.json.123.abc.tmp`);
    await writeFile(tmp, '{}');
    await writeFile(path.join(dir, 'not-ours.txt'), 'x');
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    for (const k of [SHA1, GONE, BRANCH_ONLY]) await utimes(path.join(dir, k.slice(0, 2), `${k}.json`), old, old);
    await utimes(tmp, old, old);
    // A branch index that refers to BRANCH_ONLY.
    const branch = await IndexDatabase.open(path.join(state, 'worktrees', '0123456789ab', 'index.db'));
    branch.db.prepare('INSERT INTO attachment_text_sources (attachment_id, extracted_text_sha256) VALUES (?, ?)').run(AT1, BRANCH_ONLY);
    branch.db.prepare("INSERT INTO index_meta (key, value) VALUES ('attachment_text_sources_v1', 'x')").run();
    branch.close();

    const r = await pruneAttachmentTextCache(idx);
    expect(r).toMatchObject({ ran: true, removed: 2 });
    expect(existsSync(path.join(dir, GONE.slice(0, 2), `${GONE}.json`))).toBe(false);
    expect(existsSync(tmp)).toBe(false);
    for (const k of [SHA1, BRANCH_ONLY, YOUNG]) expect(existsSync(path.join(dir, k.slice(0, 2), `${k}.json`))).toBe(true);
    expect(existsSync(path.join(dir, 'not-ours.txt'))).toBe(true);

    // A branch index that has not listed its attachments yet: nothing is removed.
    const other = await IndexDatabase.open(path.join(state, 'worktrees', 'ba9876543210', 'index.db'));
    other.close();
    await unlink(path.join(state, 'worktrees', '0123456789ab', 'index.db'));
    expect(await pruneAttachmentTextCache(idx)).toMatchObject({ ran: false, removed: 0 });
    expect(existsSync(path.join(dir, BRANCH_ONLY.slice(0, 2), `${BRANCH_ONLY}.json`))).toBe(true);
    // A branch index never prunes.
    const b = await IndexDatabase.open(path.join(state, 'worktrees', 'ba9876543210', 'index.db'));
    try {
      expect(await pruneAttachmentTextCache(b)).toMatchObject({ ran: false });
    } finally {
      b.close();
    }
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

describe('a web delete drops the PDF text from search (Story 35.8 AC7, review)', () => {
  let validator: SchemaValidator;
  let root: string;
  let idx: IndexDatabase;
  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'am-atttext-del-'));
    await initializeDataRepo(root);
    await gitInit(root);
    idx = await IndexDatabase.open(path.join(root, '.ancestry-manager-state', 'index.db'));
  });
  afterEach(async () => {
    idx.close();
    await rm(root, { recursive: true, force: true });
  });

  const tx = (summary: string, fn: Parameters<typeof withTransaction>[1]) =>
    withTransaction(
      {
        dataRepoRoot: root,
        index: idx,
        validator,
        meta: { operation: 'complete_attachment_extraction', summary, requestId: newRequestId(), provenance: { kind: 'human' } },
        identity: { name: 't', email: 't@example.invalid' },
        now: () => '2026-12-21T00:00:00.000Z',
      },
      fn,
    );

  it('tx.deleteEntity removes the rows and the sources row; search no longer finds it', async () => {
    const made = await tx('extract', (t) => {
      for (const p of pages) t.upsertAttachmentText({ attachment_id: AT1, page_number: p.page_number, content: p.content, sha256_of_content: SHA1 });
      t.writeEntity('attachment', { frontmatter: att(AT1, { extracted_text_sha256: SHA1 }) as never, body: '' });
    });
    expect(made.ok).toBe(true);
    expect(searchAttachments(idx, 'harvest')).toHaveLength(1);
    const gone = await tx('delete', (t) => {
      t.deleteEntity('attachment', AT1);
    });
    expect(gone.ok).toBe(true);
    expect(searchAttachments(idx, 'harvest')).toHaveLength(0);
    expect(idx.db.prepare('SELECT count(*) AS n FROM attachment_text_sources').get()).toEqual({ n: 0 });
  });
});
