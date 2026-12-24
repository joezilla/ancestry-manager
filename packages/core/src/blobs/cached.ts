import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { realpathDeep } from '../backup/repo-facts.js';
import { BlobError, BlobNotFoundError, BlobUnavailableError } from './errors.js';
import { assertSha256, blobKey } from './keys.js';
import { createLocalBlobStore } from './local.js';
import type { BlobRef, BlobStore } from './types.js';

/**
 * Story 26.3 — the read-through cache and offline outbox around a remote
 * blob store (spec `docs/design/blob-storage-spec.md` §3, ADR-P1).
 *
 * - Reads: outbox, then cache, then the remote (a verified fill into the
 *   cache). With the remote unreachable, local copies are still served.
 * - Writes go to the outbox first (verified, fsynced), then up from that
 *   file. If the remote is unreachable the blob stays queued and the
 *   drainer retries with backoff. A source stream can't be replayed, a file
 *   can: every upload is retryable.
 * - The cache is LRU-evicted down to 90 % of `maxBytes`; outbox entries are
 *   never counted or evicted.
 *
 * Cache and outbox are both 26.2 local-driver folders (atomic, verified
 * writes). Local-driver-only setups use no CachedBlobStore.
 */

/** Pino-compatible logger subset. */
export interface BlobLogger {
  info?(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface OutboxStatus {
  /** Blobs waiting to upload. */
  pending: number;
  bytes: number;
  /** When the oldest waiting blob was queued (ISO). */
  oldest?: string | undefined;
  /** Blobs the remote refused for good (in `blob-outbox/failed/`); need the owner's attention. */
  failed: number;
  /** The last upload failure (never secrets or paths). */
  last_error?: string | undefined;
  /** When the drainer tries again (ISO), while backing off. */
  next_attempt?: string | undefined;
  /** The drainer's last known reachability of the remote. */
  online: boolean;
}

export interface CachedBlobStoreOptions {
  /** Absolute cache folder. */
  cacheDir: string;
  /** Absolute outbox folder. */
  outboxDir: string;
  /** Cache cap in bytes; 0 disables caching (the outbox still works). */
  maxBytes: number;
  logger?: BlobLogger | undefined;
  /** Clock (ms since epoch), for tests. */
  now?: (() => number) | undefined;
  /** Drainer backoff: first delay and cap (default 1 s and 5 min). */
  backoff?: { initialMs: number; maxMs: number } | undefined;
  /** Index flush debounce (default 2 s). */
  indexFlushMs?: number | undefined;
}

export interface CachedBlobStore extends BlobStore {
  readonly driver: 'cached';
  readonly remoteDriver: BlobStore['driver'];
  outboxStatus(): Promise<OutboxStatus>;
  /** Start the background drainer (uploads what is queued, now and later). */
  start(): void;
  /** Stop the drainer, waiting (bounded) for an upload in progress. */
  stop(): Promise<void>;
  /** stop() + write the cache index. */
  close(): Promise<void>;
  /** Run one drain pass now and wait for it (tests, ops). */
  drainNow(): Promise<void>;
}

const INDEX_FILE = 'cache-index.json';
const META_DIR = 'meta';
const FAILED_DIR = 'failed';
const EVICT_TO = 0.9;
const STOP_WAIT_MS = 10_000;

interface IndexEntry {
  size: number;
  atime: number;
}

interface OutboxMeta {
  contentType: string;
  queuedAt: string;
}

const noopLogger: BlobLogger = { warn: () => undefined, error: () => undefined };
const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

type UploadOutcome = { kind: 'done'; result: 'stored' | 'existed' } | { kind: 'offline'; error: BlobUnavailableError } | { kind: 'refused'; error: unknown };

export async function createCachedBlobStore(remote: BlobStore, opts: CachedBlobStoreOptions): Promise<CachedBlobStore> {
  const log = opts.logger ?? noopLogger;
  const now = opts.now ?? Date.now;
  const backoff = opts.backoff ?? { initialMs: 1000, maxMs: 5 * 60 * 1000 };
  const flushMs = opts.indexFlushMs ?? 2000;
  const caching = opts.maxBytes > 0;

  const cache = await createLocalBlobStore({ dir: opts.cacheDir });
  const outbox = await createLocalBlobStore({ dir: opts.outboxDir });
  const cacheRoot = await realpathDeep(opts.cacheDir);
  const outboxRoot = await realpathDeep(opts.outboxDir);
  const metaPath = (sha256: string): string => path.join(outboxRoot, META_DIR, `${sha256}.json`);

  // ---- cache index (LRU) -------------------------------------------------
  const index = new Map<string, IndexEntry>();
  let cachedBytes = 0;
  let flushTimer: NodeJS.Timeout | undefined;

  async function loadIndex(): Promise<void> {
    let saved: Record<string, IndexEntry> = {};
    try {
      const parsed = JSON.parse(await readFile(path.join(cacheRoot, INDEX_FILE), 'utf8')) as { version?: number; entries?: Record<string, IndexEntry> };
      if (parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') saved = parsed.entries;
      else log.warn({}, 'blob cache: index has an unknown format; rebuilding it from the cache folder');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn({ err: errMessage(err) }, 'blob cache: index unreadable; rebuilding it from the cache folder');
    }
    // The folder is the truth (a crash may have skipped a flush); the saved index only supplies access times.
    for await (const b of cache.list()) {
      let atime = saved[b.sha256]?.atime;
      if (typeof atime !== 'number') atime = (await stat(path.join(cacheRoot, blobKey(b.sha256))).catch(() => null))?.mtimeMs ?? now();
      index.set(b.sha256, { size: b.size, atime });
      cachedBytes += b.size;
    }
  }

  async function writeIndex(): Promise<void> {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = undefined;
    const body = JSON.stringify({ version: 1, entries: Object.fromEntries(index) });
    const tmp = path.join(cacheRoot, `.tmp-index-${process.pid}-${now()}`);
    await writeFile(tmp, body);
    await rename(tmp, path.join(cacheRoot, INDEX_FILE));
  }

  function scheduleFlush(): void {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = undefined;
      writeIndex().catch((err: unknown) => log.warn({ err: errMessage(err) }, 'blob cache: could not write the index'));
    }, flushMs);
    flushTimer.unref();
  }

  function indexAdd(ref: BlobRef): void {
    const prev = index.get(ref.sha256);
    if (prev) cachedBytes -= prev.size;
    index.set(ref.sha256, { size: ref.size, atime: now() });
    cachedBytes += ref.size;
    scheduleFlush();
  }

  function indexDrop(sha256: string): void {
    const prev = index.get(sha256);
    if (!prev) return;
    cachedBytes -= prev.size;
    index.delete(sha256);
    scheduleFlush();
  }

  /** Evict least-recently-used blobs (with their derived files) down to 90 % of the cap. `keep` is about to be served. */
  async function evict(keep?: string): Promise<void> {
    if (cachedBytes <= opts.maxBytes) return;
    const target = opts.maxBytes * EVICT_TO;
    const byAge = [...index.entries()].sort((a, b) => a[1].atime - b[1].atime);
    for (const [sha256] of byAge) {
      if (cachedBytes <= target) break;
      if (sha256 === keep) continue;
      await cache.delete(sha256);
      indexDrop(sha256);
    }
  }

  /** A cache copy whose size still matches the index; a damaged one is removed (then it's a miss). */
  async function cacheHit(sha256: string): Promise<BlobRef | null> {
    if (!caching) return null;
    const entry = index.get(sha256);
    if (!entry) return null;
    const s = await cache.stat(sha256);
    if (!s || s.size !== entry.size) {
      log.warn({ sha256 }, 'blob cache: cached copy missing or of the wrong size; refetching');
      await cache.delete(sha256);
      indexDrop(sha256);
      return null;
    }
    entry.atime = now();
    scheduleFlush();
    return s;
  }

  // ---- fills -------------------------------------------------------------
  const fills = new Map<string, Promise<void>>();

  function fill(sha256: string): Promise<void> {
    const running = fills.get(sha256);
    if (running) return running;
    const p = (async () => {
      const ref = await remote.stat(sha256);
      if (!ref) throw new BlobNotFoundError(sha256);
      try {
        // The local driver verifies while it writes: a mismatch throws BlobIntegrityError and caches nothing.
        await cache.put(ref, await remote.get(sha256));
      } catch (err) {
        if (err instanceof BlobError || err instanceof TypeError || err instanceof RangeError) throw err;
        throw new BlobUnavailableError(`blob store download of ${sha256} was interrupted`, { cause: err });
      }
      indexAdd(ref);
      await evict(sha256);
    })().finally(() => fills.delete(sha256));
    fills.set(sha256, p);
    return p;
  }

  // ---- outbox ------------------------------------------------------------
  async function readMeta(sha256: string): Promise<OutboxMeta | null> {
    try {
      return JSON.parse(await readFile(metaPath(sha256), 'utf8')) as OutboxMeta;
    } catch {
      return null;
    }
  }

  async function writeMeta(sha256: string, meta: OutboxMeta): Promise<void> {
    await mkdir(path.dirname(metaPath(sha256)), { recursive: true });
    const tmp = `${metaPath(sha256)}.tmp`;
    await writeFile(tmp, JSON.stringify(meta));
    await rename(tmp, metaPath(sha256));
  }

  async function outboxCopy(sha256: string): Promise<BlobRef | null> {
    return outbox.stat(sha256);
  }

  /** After a successful upload: move the outbox file into the cache (or drop it when not caching). */
  async function promote(ref: BlobRef): Promise<void> {
    if (caching) {
      const from = path.join(outboxRoot, blobKey(ref.sha256));
      const to = path.join(cacheRoot, blobKey(ref.sha256));
      await mkdir(path.dirname(to), { recursive: true });
      try {
        await rename(from, to);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
        // Different filesystems: copy with verification, then drop the outbox copy.
        await cache.put(ref, await outbox.get(ref.sha256));
        await outbox.delete(ref.sha256);
      }
      indexAdd(ref);
      await evict(ref.sha256);
    } else {
      await outbox.delete(ref.sha256);
    }
    await rm(metaPath(ref.sha256), { force: true });
  }

  /** Remove a queued blob (refused by the remote during a caller's put). */
  async function dropQueued(sha256: string): Promise<void> {
    await outbox.delete(sha256);
    await rm(metaPath(sha256), { force: true });
  }

  /** Park a blob the remote refused for good, with the reason. Never deleted silently. */
  async function parkFailed(ref: BlobRef, reason: unknown): Promise<void> {
    const dir = path.join(outboxRoot, FAILED_DIR);
    await mkdir(dir, { recursive: true });
    await rename(path.join(outboxRoot, blobKey(ref.sha256)), path.join(dir, ref.sha256));
    await writeFile(path.join(dir, `${ref.sha256}.reason.txt`), `${new Date(now()).toISOString()} ${errMessage(reason)}\n`);
    await rm(metaPath(ref.sha256), { force: true });
    log.error({ sha256: ref.sha256, err: errMessage(reason) }, 'blob outbox: the remote refused a queued blob; moved to blob-outbox/failed');
  }

  // One upload per blob at a time (a caller's put and the drainer never upload the same entry together).
  const uploads = new Map<string, Promise<UploadOutcome>>();

  function upload(ref: BlobRef, contentType: string): Promise<UploadOutcome> {
    const running = uploads.get(ref.sha256);
    if (running) return running;
    const p = (async (): Promise<UploadOutcome> => {
      let result: 'stored' | 'existed';
      let body: Readable;
      try {
        body = await outbox.get(ref.sha256);
      } catch (err) {
        // Already uploaded and promoted by an earlier upload: nothing left to do.
        if (err instanceof BlobNotFoundError) return { kind: 'done', result: 'existed' };
        throw err;
      }
      try {
        result = await remote.put(ref, body, { contentType });
      } catch (err) {
        body.destroy();
        if (err instanceof BlobUnavailableError) {
          markOffline(err);
          return { kind: 'offline', error: err };
        }
        return { kind: 'refused', error: err };
      }
      markOnline();
      await promote(ref);
      return { kind: 'done', result };
    })().finally(() => uploads.delete(ref.sha256));
    uploads.set(ref.sha256, p);
    return p;
  }

  // ---- drainer -----------------------------------------------------------
  let running = false;
  let online = true;
  let lastError: string | undefined;
  let attempt = 0;
  let nextAttemptAt: number | undefined;
  let timer: NodeJS.Timeout | undefined;
  let pass: Promise<void> | undefined;

  function markOffline(err: BlobUnavailableError): void {
    online = false;
    lastError = err.message;
  }

  function markOnline(): void {
    online = true;
    lastError = undefined;
    attempt = 0;
    nextAttemptAt = undefined;
  }

  function schedule(delayMs: number): void {
    if (!running) return;
    if (timer) clearTimeout(timer);
    nextAttemptAt = delayMs > 0 ? now() + delayMs : undefined;
    timer = setTimeout(() => {
      timer = undefined;
      void drainNow();
    }, delayMs);
    timer.unref();
  }

  function backoffDelay(): number {
    const base = Math.min(backoff.maxMs, backoff.initialMs * 2 ** attempt);
    attempt += 1;
    return Math.round(base * (0.8 + Math.random() * 0.4));
  }

  async function queuedInOrder(): Promise<Array<BlobRef & { meta: OutboxMeta | null }>> {
    const out: Array<BlobRef & { meta: OutboxMeta | null }> = [];
    for await (const b of outbox.list()) out.push({ ...b, meta: await readMeta(b.sha256) });
    return out.sort((a, b) => (a.meta?.queuedAt ?? '').localeCompare(b.meta?.queuedAt ?? ''));
  }

  async function runPass(): Promise<void> {
    let wentOffline = false;
    for (const entry of await queuedInOrder()) {
      const outcome = await upload({ sha256: entry.sha256, size: entry.size }, entry.meta?.contentType ?? 'application/octet-stream');
      if (outcome.kind === 'offline') {
        wentOffline = true;
        break;
      }
      if (outcome.kind === 'refused') {
        await parkFailed(entry, outcome.error).catch((err: unknown) => log.error({ err: errMessage(err) }, 'blob outbox: could not park a refused blob'));
      }
    }
    if (wentOffline) {
      const delay = backoffDelay();
      log.warn({ retry_in_ms: delay, err: lastError }, 'blob outbox: remote unreachable; will retry');
      schedule(delay);
    }
  }

  function drainNow(): Promise<void> {
    if (pass) return pass;
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    nextAttemptAt = undefined;
    pass = runPass()
      .catch((err: unknown) => {
        log.error({ err: errMessage(err) }, 'blob outbox: drain pass failed');
        schedule(backoffDelay());
      })
      .finally(() => {
        pass = undefined;
      });
    return pass;
  }

  function wake(): void {
    if (running && !pass) schedule(0);
  }

  async function failedCount(): Promise<number> {
    try {
      return (await readdir(path.join(outboxRoot, FAILED_DIR))).filter((n) => !n.endsWith('.reason.txt') && !n.startsWith('.')).length;
    } catch {
      return 0;
    }
  }

  await loadIndex();

  // ---- the store ---------------------------------------------------------
  const store: CachedBlobStore = {
    driver: 'cached',
    remoteDriver: remote.driver,

    async has(sha256) {
      return (await store.stat(sha256)) !== null;
    },

    async stat(sha256) {
      assertSha256(sha256);
      return (await outboxCopy(sha256)) ?? (await cacheHit(sha256)) ?? remote.stat(sha256);
    },

    async get(sha256, range) {
      assertSha256(sha256);
      try {
        if (await outboxCopy(sha256)) return await outbox.get(sha256, range);
      } catch (err) {
        if (!(err instanceof BlobNotFoundError)) throw err; // promoted meanwhile: fall through
      }
      if (!caching) return remote.get(sha256, range);
      if (!(await cacheHit(sha256))) await fill(sha256);
      return cache.get(sha256, range);
    },

    async open(sha256) {
      return store.get(sha256);
    },

    async put(ref, data, putOpts) {
      // A source error before the pipeline is attached must not crash the process.
      data.on('error', () => undefined);
      try {
        assertSha256(ref.sha256);
        if (!Number.isSafeInteger(ref.size) || ref.size < 0) throw new TypeError(`invalid blob size ${ref.size}`);
        const local = (await outboxCopy(ref.sha256)) ?? (await cacheHit(ref.sha256));
        if (local && local.size === ref.size) {
          data.destroy();
          return 'existed';
        }
        const contentType = putOpts?.contentType ?? 'application/octet-stream';
        // 1. Durably queued and verified before anything else (throws BlobIntegrityError on a mismatch).
        await outbox.put(ref, data);
        await writeMeta(ref.sha256, { contentType, queuedAt: new Date(now()).toISOString() });
        // 2. Upload from the file.
        const outcome = await upload(ref, contentType);
        if (outcome.kind === 'done') return outcome.result;
        if (outcome.kind === 'offline') {
          wake();
          return 'stored';
        }
        await dropQueued(ref.sha256);
        throw outcome.error;
      } catch (err) {
        data.destroy();
        throw err;
      }
    },

    async write(sha256, size, data) {
      await store.put({ sha256, size }, data);
    },

    async *list() {
      const seen = new Set<string>();
      for await (const b of remote.list()) {
        seen.add(b.sha256);
        yield b;
      }
      for await (const b of outbox.list()) if (!seen.has(b.sha256)) yield b;
    },

    async delete(sha256) {
      assertSha256(sha256);
      await remote.delete(sha256);
      await cache.delete(sha256);
      indexDrop(sha256);
      await dropQueued(sha256);
    },

    async signedUrl(sha256, o) {
      assertSha256(sha256);
      // Not uploaded yet: only this machine has it, so it must be served locally.
      if (await outboxCopy(sha256)) return null;
      return remote.signedUrl(sha256, o);
    },

    async getDerived(sha256, variant) {
      const local = await cache.getDerived(sha256, variant);
      if (local) return local;
      const r = await remote.getDerived(sha256, variant);
      if (!r || !caching) return r;
      const chunks: Buffer[] = [];
      for await (const c of r) chunks.push(c as Buffer);
      const buf = Buffer.concat(chunks);
      await cache.putDerived(sha256, variant, buf, 'application/octet-stream');
      return Readable.from([buf]);
    },

    async putDerived(sha256, variant, data, contentType) {
      if (caching) await cache.putDerived(sha256, variant, data, contentType);
      try {
        await remote.putDerived(sha256, variant, data, contentType);
      } catch (err) {
        if (!caching) throw err;
        // Derived files can be re-rendered; not queued.
        log.warn({ sha256, variant, err: errMessage(err) }, 'blob cache: could not upload a derived file; kept in the cache only');
      }
    },

    async outboxStatus() {
      const queued = await queuedInOrder();
      const oldest = queued.find((q) => q.meta)?.meta?.queuedAt;
      return {
        pending: queued.length,
        bytes: queued.reduce((s, q) => s + q.size, 0),
        oldest,
        failed: await failedCount(),
        last_error: lastError,
        next_attempt: nextAttemptAt !== undefined ? new Date(nextAttemptAt).toISOString() : undefined,
        online,
      };
    },

    start() {
      if (running) return;
      running = true;
      schedule(0);
    },

    async stop() {
      running = false;
      if (timer) clearTimeout(timer);
      timer = undefined;
      nextAttemptAt = undefined;
      const current = pass;
      if (current) {
        let t: NodeJS.Timeout | undefined;
        await Promise.race([current, new Promise<void>((r) => (t = setTimeout(r, STOP_WAIT_MS)))]);
        if (t) clearTimeout(t);
      }
    },

    async close() {
      await store.stop();
      await Promise.allSettled([...uploads.values(), ...fills.values()]);
      await writeIndex().catch((err: unknown) => log.warn({ err: errMessage(err) }, 'blob cache: could not write the index'));
    },

    drainNow,
  };
  return store;
}
