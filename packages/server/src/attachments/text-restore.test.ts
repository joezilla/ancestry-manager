import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  BlobUnavailableError,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  attachmentTextCacheDir,
  createLocalBlobStore,
  gitInit,
  indexDatabasePath,
  initializeDataRepo,
  rebuildIndex,
  replaceAttachmentTextRows,
  searchAttachments,
  type BlobStore,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ExtractionQueue } from './extraction-queue.js';
import { extractPdfText } from './extract-pdf-text.js';
import { buildMinimalPdf } from './test-pdf-fixture.js';
import { errorCode, isPdfMime, restoreAttachmentTextOnOpen, type TextRestoreOutcome } from './text-restore.js';
import { ExtractError } from './extract-pdf-text.js';

/**
 * Story 35.8 — the server reads again only the PDFs whose text the rebuilt
 * index lacks, once; counts-only logging. Local blob store, invented records.
 */

const AT_TEXT = 'AT-01HX5K3J9P0E2VKQ8M2NWNZB1A';
const AT_SCAN = 'AT-01HX5K3J9P0E2VKQ8M2NWNZB1B';

function record(id: string, bytes: Buffer, textSha: string): string {
  const sha = createHash('sha256').update(bytes).digest('hex');
  return [
    '---',
    `id: ${id}`,
    'type: attachment',
    'schema_version: 2',
    'visibility: private',
    "created: '2026-12-21T00:00:00.000Z'",
    "updated: '2026-12-21T00:00:00.000Z'",
    'created_by:',
    '  kind: human',
    'updated_by:',
    '  kind: human',
    'kind: doc',
    'mime: application/pdf',
    'storage: blob',
    `sha256: ${sha}`,
    `size_bytes: ${bytes.length}`,
    'original_filename: reppot-letter.pdf',
    'extraction_status: succeeded',
    `extracted_text_sha256: ${textSha}`,
    '---',
    '',
  ].join('\n');
}

describe('PDF text restore after a rebuild (Story 35.8)', () => {
  let root: string;
  let repo: string;
  let store: BlobStore;
  let gets: number;
  let unavailable: boolean;
  let failWith: Error | undefined;
  let lines: string[];
  let ctx: ServerContext;
  let queue: ExtractionQueue;
  let textSha: string;

  const counting = (inner: BlobStore): BlobStore =>
    new Proxy(inner, {
      get(target, prop, recv) {
        if (prop === 'get') {
          return async (...args: Parameters<BlobStore['get']>) => {
            gets++;
            if (unavailable) throw new BlobUnavailableError('store offline (test)');
            if (failWith) throw failWith;
            return target.get(...args);
          };
        }
        const v = Reflect.get(target, prop, recv) as unknown;
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });

  const putBlob = async (bytes: Buffer) => {
    await store.put({ sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }, Readable.from(bytes));
  };

  const openIndex = async (): Promise<IndexDatabase> => {
    const idx = await IndexDatabase.open(indexDatabasePath(repo));
    await rebuildIndex(idx, repo);
    return idx;
  };

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'am-35-8-restore-'));
    repo = path.join(root, 'repo');
    await mkdir(repo);
    await initializeDataRepo(repo);
    await gitInit(repo);
    store = await createLocalBlobStore({ dir: path.join(root, 'blobs') });
    gets = 0;
    unavailable = false;
    failWith = undefined;
    lines = [];
    const textPdf = buildMinimalPdf(['Otto Reppot sold the mill in Wittenhagen']);
    textSha = (await extractPdfText(textPdf)).textSha256;
    await putBlob(textPdf);
    await mkdir(path.join(repo, 'attachment-records'), { recursive: true });
    await writeFile(path.join(repo, 'attachment-records', `${AT_TEXT}.md`), record(AT_TEXT, textPdf, textSha));
    const validator = new SchemaValidator();
    await validator.init();
    const sink = new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk));
        cb();
      },
    });
    ctx = {
      dataRepoRoot: repo,
      index: await openIndex(),
      validator,
      eventHub: new StagedWritesEventHub(),
      batchCommitBuffer: new BatchCommitBuffer(),
      identity: { name: 'Test', email: 'test@example.invalid' },
      port: 0,
      logger: pino({ level: 'info' }, sink),
      now: () => '2026-12-21T00:00:00.000Z',
      blobStore: counting(store),
    };
    queue = new ExtractionQueue(ctx, { textRestoreBackoffMs: 1 });
  });

  afterEach(async () => {
    try {
      ctx.index.close();
    } catch {
      /* closed */
    }
    await rm(root, { recursive: true, force: true });
  });

  it('reads the missing PDF once; a later rebuild from a deleted index restores from the cache without the store', async () => {
    const run = await restoreAttachmentTextOnOpen(ctx, queue);
    expect(run.tally).toMatchObject({ queued: 1, restored_from_cache: 0 });
    await run.done;
    expect(run.tally).toMatchObject({ re_read: 1, failed: 0, failed_transient: 0 });
    expect(gets).toBe(1);
    expect(searchAttachments(ctx.index, 'Wittenhagen')[0]).toMatchObject({ attachmentId: AT_TEXT, pageNumber: 1, sha256OfContent: textSha });
    const dir = attachmentTextCacheDir(ctx.index)!;
    expect(existsSync(path.join(dir, textSha.slice(0, 2), `${textSha}.json`))).toBe(true);

    // The index is lost: a new one is built from the files.
    ctx.index.close();
    for (const f of ['index.db', 'index.db-wal', 'index.db-shm']) await rm(path.join(path.dirname(indexDatabasePath(repo)), f), { force: true });
    ctx.index = await IndexDatabase.open(indexDatabasePath(repo));
    const built = await rebuildIndex(ctx.index, repo);
    expect(built.attachment_text).toMatchObject({ restored: 1, missing: 0 });
    const again = await restoreAttachmentTextOnOpen(ctx, queue);
    await again.done;
    expect(again.tally).toMatchObject({ queued: 0, kept: 1 });
    expect(gets).toBe(1);
    expect(searchAttachments(ctx.index, 'mill')).toHaveLength(1);
  });

  it('an image-only PDF is a recorded failure, not retried at the next start', async () => {
    const scan = buildMinimalPdf(['']);
    await putBlob(scan);
    await writeFile(path.join(repo, 'attachment-records', `${AT_SCAN}.md`), record(AT_SCAN, scan, 'f'.repeat(64)));
    ctx.index.close();
    ctx.index = await openIndex();
    const run = await restoreAttachmentTextOnOpen(ctx, queue);
    await run.done;
    expect(run.tally).toMatchObject({ queued: 2, re_read: 1, failed: 1 });
    const row = ctx.index.db.prepare('SELECT restore_failed FROM attachment_text_sources WHERE attachment_id = ?').get(AT_SCAN);
    expect(row).toEqual({ restore_failed: 'NO_TEXT_LAYER' });
    const next = await restoreAttachmentTextOnOpen(ctx, queue);
    await next.done;
    expect(next.tally).toMatchObject({ queued: 0, failed_before: 1 });
  });

  it('an unreachable store is transient: nothing recorded, tried again at the next start', async () => {
    unavailable = true;
    const run = await restoreAttachmentTextOnOpen(ctx, queue);
    await run.done;
    expect(run.tally).toMatchObject({ queued: 1, failed_transient: 1, failed: 0 });
    // Review 35.8: tried again after a pause within the run (4 tries by default), then left for the next start.
    expect(gets).toBe(4);
    expect(ctx.index.db.prepare('SELECT restore_failed FROM attachment_text_sources').get()).toEqual({ restore_failed: null });
    unavailable = false;
    const next = await restoreAttachmentTextOnOpen(ctx, queue);
    await next.done;
    expect(next.tally).toMatchObject({ queued: 1, re_read: 1 });
  });

  it('a text sha on a file that is not a PDF is a recorded failure without a fetch', async () => {
    const img = Buffer.from('not a pdf at all');
    await putBlob(img);
    await writeFile(path.join(repo, 'attachment-records', `${AT_SCAN}.md`), record(AT_SCAN, img, 'e'.repeat(64)).replace('mime: application/pdf', 'mime: image/png').replace('kind: doc', 'kind: img'));
    ctx.index.close();
    ctx.index = await openIndex();
    const outcomes: TextRestoreOutcome[] = [];
    queue.enqueueTextRestore({ attachment_id: AT_SCAN, extracted_text_sha256: 'e'.repeat(64) }, (o) => outcomes.push(o));
    await queue.drain();
    expect(outcomes).toEqual(['failed']);
    expect(gets).toBe(0);
    expect(ctx.index.db.prepare('SELECT restore_failed FROM attachment_text_sources WHERE attachment_id = ?').get(AT_SCAN)).toEqual({ restore_failed: 'not_pdf' });
  });

  it('a job whose text arrived meanwhile is skipped (no read)', async () => {
    const outcomes: TextRestoreOutcome[] = [];
    replaceAttachmentTextRows(ctx.index, AT_TEXT, textSha, [{ page_number: 1, content: 'already here' }]);
    queue.enqueueTextRestore({ attachment_id: AT_TEXT, extracted_text_sha256: textSha }, (o) => outcomes.push(o));
    await queue.drain();
    expect(outcomes).toEqual(['skipped']);
    expect(gets).toBe(0);
  });

  it('logs one summary of counts: no names, ids or paths', async () => {
    const scan = buildMinimalPdf(['']);
    await putBlob(scan);
    await writeFile(path.join(repo, 'attachment-records', `${AT_SCAN}.md`), record(AT_SCAN, scan, 'f'.repeat(64)));
    ctx.index.close();
    ctx.index = await openIndex();
    const run = await restoreAttachmentTextOnOpen(ctx, queue);
    await run.done;
    const all = lines.join('');
    const summary = lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.msg === 'attachment_text_restore');
    expect(summary).toHaveLength(1);
    expect(summary[0]).toMatchObject({ where: 'start', queued: 2, re_read: 1, failed: 1 });
    expect(all).not.toContain('01HX5K3J9P0E2VKQ8M2NWNZB1');
    expect(all).not.toContain('Reppot');
    expect(all).not.toContain('reppot');
    expect(all).not.toContain(root);
  });

  const addScan = async (id: string, textShaOf: string, opts: { mime?: string } = {}) => {
    const scan = buildMinimalPdf([`page of ${id.slice(-2)}`]);
    await putBlob(scan);
    let rec = record(id, scan, textShaOf);
    if (opts.mime) rec = rec.replace('mime: application/pdf', `mime: ${opts.mime}`);
    await writeFile(path.join(repo, 'attachment-records', `${id}.md`), rec);
  };
  const reopen = async () => {
    ctx.index.close();
    ctx.index = await openIndex();
  };
  const sources = (id: string) => ctx.index.db.prepare('SELECT restore_failed, restore_attempts FROM attachment_text_sources WHERE attachment_id = ?').get(id);

  it('review 35.8: when the store stays down, the rest of the run is not fetched (no storm), and nothing is recorded', async () => {
    await addScan(AT_SCAN, 'f'.repeat(64));
    await reopen();
    unavailable = true;
    const run = await restoreAttachmentTextOnOpen(ctx, queue);
    await run.done;
    expect(run.tally).toMatchObject({ queued: 2, failed_transient: 2, failed: 0 });
    expect(gets).toBe(4); // the first job's tries only
    expect(sources(AT_SCAN)).toEqual({ restore_failed: null, restore_attempts: 0 });
  });

  it('review 35.8: an unknown read error (socket reset) is not recorded at once; after three starts it is', async () => {
    failWith = Object.assign(new Error('read ECONNRESET /somewhere/private'), { code: 'ECONNRESET' });
    for (let n = 1; n <= 3; n++) {
      const run = await restoreAttachmentTextOnOpen(ctx, queue);
      await run.done;
      expect(run.tally).toMatchObject(n < 3 ? { failed_transient: 1, failed: 0 } : { failed: 1 });
    }
    expect(sources(AT_TEXT)).toEqual({ restore_failed: 'read_ECONNRESET', restore_attempts: 3 });
    const next = await restoreAttachmentTextOnOpen(ctx, queue);
    await next.done;
    expect(next.tally).toMatchObject({ queued: 0, failed_before: 1 });
  });

  it('review 35.8: an extraction timeout counts as an attempt, not a failure for good', async () => {
    const q = new ExtractionQueue(ctx, { textRestoreBackoffMs: 1, textRestoreDeps: { extract: () => Promise.reject(new ExtractError('TIMEOUT', 'slow')) } });
    const run = await restoreAttachmentTextOnOpen(ctx, q);
    await run.done;
    expect(run.tally).toMatchObject({ failed_transient: 1, failed: 0 });
    expect(gets).toBe(1);
    expect(sources(AT_TEXT)).toEqual({ restore_failed: null, restore_attempts: 1 });
  });

  it('review 35.8: a read that never answers times out and is tried again', async () => {
    const q = new ExtractionQueue(ctx, { textRestoreBackoffMs: 1, textRestoreMaxTries: 2, textRestoreDeps: { readTimeoutMs: 20 } });
    ctx.blobStore = new Proxy(store, {
      get(target, prop, recv) {
        if (prop === 'get') {
          return () => {
            gets++;
            return new Promise(() => undefined);
          };
        }
        const v = Reflect.get(target, prop, recv) as unknown;
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    const run = await restoreAttachmentTextOnOpen(ctx, q);
    await run.done;
    expect(run.tally).toMatchObject({ failed_transient: 1 });
    expect(gets).toBe(2);
  });

  it('review 35.8: a PDF mime with parameters or capitals is read; the same job is not queued twice', async () => {
    await addScan(AT_SCAN, 'e'.repeat(64), { mime: "'Application/PDF; charset=binary'" });
    await reopen();
    expect(isPdfMime('application/x-pdf')).toBe(true);
    expect(isPdfMime('image/png')).toBe(false);
    const item = { attachment_id: AT_SCAN, extracted_text_sha256: 'e'.repeat(64), row_sha256: null };
    const outcomes: TextRestoreOutcome[] = [];
    expect(queue.enqueueTextRestore(item, (o) => outcomes.push(o))).toBe(true);
    expect(queue.enqueueTextRestore(item, (o) => outcomes.push(o))).toBe(false);
    await queue.drain();
    expect(outcomes).toEqual(['re_read']);
    expect(gets).toBe(1);
  });

  it('review 35.8: restore jobs wait for user extractions queued meanwhile', async () => {
    await addScan(AT_SCAN, 'f'.repeat(64));
    await reopen();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const order: string[] = [];
    const q = new ExtractionQueue(ctx, {
      textRestoreDeps: {
        extract: async (b) => {
          order.push(`restore:${lines.some((l) => l.includes('extraction_queue')) ? 'after-user' : 'before-user'}`);
          if (order.length === 1) await gate;
          return extractPdfText(b);
        },
      },
    });
    const run = await restoreAttachmentTextOnOpen(ctx, q);
    // While the first restore job runs, a user extraction is queued (for a record that is gone: it logs and skips).
    // Story 35.15 — wait until that job is running (was: a 20 ms sleep).
    await vi.waitFor(() => expect(order).toHaveLength(1), { timeout: 10_000, interval: 5 });
    q.enqueue('AT-01HX5K3J9P0E2VKQ8M2NWNZB1Z');
    release();
    await run.done;
    expect(order).toEqual(['restore:before-user', 'restore:after-user']);
  });

  it('review 35.8: a cache that cannot be written is counted; the text is still indexed', async () => {
    const dir = attachmentTextCacheDir(ctx.index)!;
    await rm(dir, { recursive: true, force: true });
    await writeFile(dir, 'a file where the cache folder should be');
    const run = await restoreAttachmentTextOnOpen(ctx, queue);
    await run.done;
    expect(run.tally).toMatchObject({ re_read: 1, cache_failed: 1 });
    expect(searchAttachments(ctx.index, 'Wittenhagen')).toHaveLength(1);
    const summary = lines.map((l) => JSON.parse(l) as Record<string, unknown>).find((l) => l.msg === 'attachment_text_restore');
    expect(summary).toMatchObject({ cache_failed: 1 });
  });

  it('review 35.8: errors are logged by code or class only, never by message', () => {
    expect(errorCode(Object.assign(new Error("ENOENT: no such file, open '/private/x/AT-01.md'"), { code: 'ENOENT' }))).toBe('ENOENT');
    expect(errorCode(new TypeError('/private/path'))).toBe('TypeError');
    expect(errorCode('oops')).toBe('Error');
  });
});
