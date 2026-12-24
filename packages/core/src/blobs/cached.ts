import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { realpathDeep } from '../backup/repo-facts.js';
import { BlobError, BlobIntegrityError, BlobNotFoundError, BlobUnavailableError } from './errors.js';
import { assertSha256, blobKey } from './keys.js';
import { createLocalBlobStore } from './local.js';
import type { BlobListing, BlobRef, BlobStore } from './types.js';

/**
 * Story 26.3 — the read-through cache and offline outbox around a remote
 * blob store (spec `docs/design/blob-storage-spec.md` §3, ADR-P1).
 *
 * - Reads: outbox, then cache, then the remote (a verified fill into the
 *   cache). With the remote unreachable, local copies are still served.
 * - Writes go to the outbox first (verified, fsynced), then up from that
 *   file. If the upload doesn't succeed the blob stays queued and the
 *   drainer retries with backoff. A source stream can't be replayed, a file
 *   can: every upload is retryable. Only a blob whose bytes no longer match
 *   (BlobIntegrityError) is set aside in `failed/`; nothing queued is ever
 *   deleted without having reached the remote.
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
  /** Blobs set aside because their bytes no longer match (in `blob-outbox/failed/`); need the owner's attention. */
  failed: number;
  /** The last remote failure (never secrets or paths). */
  last_error?: string | undefined;
  /** When the drainer tries again (ISO), while backing off. */
  next_attempt?: string | undefined;
  /** Last known reachability of the remote (from any remote call). */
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
  /** How long `outboxStatus()` reuses its last answer (default 2 s). */
  statusTtlMs?: number | undefined;
}

export interface CachedBlobStore extends BlobStore {
  readonly driver: 'cached';
  readonly remoteDriver: BlobStore['driver'];
  outboxStatus(): Promise<OutboxStatus>;
  /** Start the background drainer (uploads what is queued, now and later). */
  start(): void;
  /** Stop the drainer: no new uploads start; waits (bounded) for the one in progress. */
  stop(): Promise<void>;
  /** stop() + wait (bounded) for uploads and fills + write the cache index. */
  close(): Promise<void>;
  /** Run one drain pass now and wait for it (tests, ops). */
  drainNow(): Promise<void>;
  /** Story 26.4 — the blobs waiting in the outbox (GC treats them as referenced; they exist only here). */
  listQueued(): AsyncIterable<BlobListing>;
  /** Story 26.4 review — read a blob without filling the read cache (outbox copy, else the remote), for `blobs:audit --verify`. */
  getUncached(sha256: string): Promise<Readable>;
  /** Story 26.5 review — the last known reachability of the remote (no network call). */
  reachable(): boolean;
}

const INDEX_FILE = 'cache-index.json';
const META_DIR = 'meta';
const FAILED_DIR = 'failed';
const EVICT_TO = 0.9;
const STOP_WAIT_MS = 10_000;
/** Local filesystem failures: reported as themselves, never as "remote unreachable". */
const LOCAL_FS_CODES = new Set(['ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'EIO', 'EMFILE', 'ENFILE', 'EDQUOT', 'EISDIR', 'ENOTDIR']);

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
const tmpSuffix = (): string => randomBytes(6).toString('hex');
const isLocalFsError = (err: unknown): boolean => LOCAL_FS_CODES.has((err as NodeJS.ErrnoException)?.code ?? '');

/**
 * - done: the remote has it;
 * - offline: the remote is unreachable (retry later);
 * - integrity: the queued bytes no longer match (set aside, never uploaded);
 * - transient: any other failure (kept queued, retried later).
 */
type UploadOutcome =
  | { kind: 'done'; result: 'stored' | 'existed' }
  | { kind: 'offline'; error: BlobUnavailableError }
  | { kind: 'integrity'; error: BlobIntegrityError }
  | { kind: 'transient'; error: unknown };

function parseMeta(text: string): OutboxMeta | null {
  try {
    const m = JSON.parse(text) as Partial<OutboxMeta>;
    return typeof m.contentType === 'string' && typeof m.queuedAt === 'string' ? { contentType: m.contentType, queuedAt: m.queuedAt } : null;
  } catch {
    return null;
  }
}

export async function createCachedBlobStore(remote: BlobStore, opts: CachedBlobStoreOptions): Promise<CachedBlobStore> {
  const log = opts.logger ?? noopLogger;
  const now = opts.now ?? Date.now;
  const backoff = opts.backoff ?? { initialMs: 1000, maxMs: 5 * 60 * 1000 };
  const flushMs = opts.indexFlushMs ?? 2000;
  const statusTtlMs = opts.statusTtlMs ?? 2000;
  const caching = opts.maxBytes > 0;
  const opts_ = opts;
  let closing = false;

  const cache = await createLocalBlobStore({ dir: opts.cacheDir });
  const outbox = await createLocalBlobStore({ dir: opts.outboxDir });
  const cacheRoot = await realpathDeep(opts.cacheDir);
  const outboxRoot = await realpathDeep(opts.outboxDir);
  const metaDir = path.join(outboxRoot, META_DIR);
  const failedDir = path.join(outboxRoot, FAILED_DIR);
  const metaPath = (sha256: string): string => path.join(metaDir, `${sha256}.json`);

  // ---- reachability (from every remote call) -----------------------------
  let online = true;
  let lastError: string | undefined;
  let statusCache: { at: number; value: Promise<OutboxStatus> } | undefined;

  function setOffline(err: BlobUnavailableError): void {
    online = false;
    lastError = err.message;
    statusCache = undefined;
  }

  /** Run a remote call, recording reachability. */
  async function viaRemote<T>(f: () => Promise<T>): Promise<T> {
    try {
      const r = await f();
      if (!online) statusCache = undefined;
      online = true;
      return r;
    } catch (err) {
      if (err instanceof BlobUnavailableError) setOffline(err);
      throw err;
    }
  }

  // ---- cache index (LRU) -------------------------------------------------
  const index = new Map<string, IndexEntry>();
  let cachedBytes = 0;
  let flushTimer: NodeJS.Timeout | undefined;
  let indexWrites: Promise<void> = Promise.resolve();

  async function loadIndex(): Promise<void> {
    let saved: Record<string, IndexEntry> = {};
    let hadIndex = false;
    try {
      const parsed = JSON.parse(await readFile(path.join(cacheRoot, INDEX_FILE), 'utf8')) as { version?: number; entries?: Record<string, IndexEntry> };
      hadIndex = true;
      if (parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') saved = parsed.entries;
      else log.warn({}, 'blob cache: index has an unknown format; rebuilding it from the cache folder');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        hadIndex = true;
        log.warn({ err: errMessage(err) }, 'blob cache: index unreadable; rebuilding it from the cache folder');
      }
    }
    // The folder is the truth (a crash may have skipped a flush); the saved index only supplies access times.
    for await (const b of cache.list()) {
      let atime = saved[b.sha256]?.atime;
      if (typeof atime !== 'number') atime = (await stat(path.join(cacheRoot, blobKey(b.sha256))).catch(() => null))?.mtimeMs ?? now();
      index.set(b.sha256, { size: b.size, atime });
      cachedBytes += b.size;
    }
    if (!hadIndex && index.size > 0) log.warn({ blobs: index.size }, 'blob cache: no index found; rebuilt it from the cache folder');
  }

  /** Remove temp files a crash left (index, meta) and meta files whose blob is gone. Single process: nothing else writes now. */
  async function sweepStartup(): Promise<void> {
    for (const name of await readdir(cacheRoot).catch(() => [] as string[])) {
      if (name.startsWith('.tmp-index-')) await rm(path.join(cacheRoot, name), { force: true });
    }
    for (const name of await readdir(metaDir).catch(() => [] as string[])) {
      const p = path.join(metaDir, name);
      if (name.includes('.tmp-')) await rm(p, { force: true });
      else if (name.endsWith('.json') && !(await outbox.stat(name.slice(0, -5)).catch(() => null))) await rm(p, { force: true });
    }
  }

  function writeIndex(): Promise<void> {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = undefined;
    // Serialized: overlapping writes never race on the rename, and the newest snapshot always lands last.
    indexWrites = indexWrites
      .catch(() => undefined)
      .then(async () => {
        const body = JSON.stringify({ version: 1, entries: Object.fromEntries(index) });
        const tmp = path.join(cacheRoot, `.tmp-index-${tmpSuffix()}`);
        try {
          await writeFile(tmp, body);
          await rename(tmp, path.join(cacheRoot, INDEX_FILE));
        } catch (err) {
          await rm(tmp, { force: true }).catch(() => undefined);
          throw err;
        }
      });
    return indexWrites;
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
      if (sha256 === keep || fills.has(sha256)) continue;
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

  /**
   * Download a blob into the cache. Story 26.5 review — a `background` fill
   * (started by a ranged read on a miss): skipped for blobs larger than the
   * cache cap (they could never stay, and would be fetched again on every
   * seek), not started once the store is closing, and never changes the
   * store's reachability (nobody is waiting on it).
   */
  function fill(sha256: string, opts: { background?: boolean } = {}): Promise<void> {
    const running = fills.get(sha256);
    if (running) return running;
    const call = <T>(f: () => Promise<T>): Promise<T> => (opts.background ? f() : viaRemote(f));
    const p = (async () => {
      const ref = await call(() => remote.stat(sha256));
      if (!ref) throw new BlobNotFoundError(sha256);
      if (opts.background && ref.size > opts_.maxBytes) return;
      try {
        // The local driver verifies while it writes: a mismatch throws BlobIntegrityError and caches nothing.
        await cache.put(ref, await call(() => remote.get(sha256)));
      } catch (err) {
        if (err instanceof BlobError || err instanceof RangeError) throw err;
        if (isLocalFsError(err)) throw err; // the cache disk, not the remote
        const e = new BlobUnavailableError(`blob store download of ${sha256} was interrupted`, { cause: err });
        if (!opts.background) setOffline(e);
        throw e;
      }
      indexAdd(ref);
      await evict(sha256);
    })().finally(() => fills.delete(sha256));
    fills.set(sha256, p);
    return p;
  }

  // ---- outbox ------------------------------------------------------------
  const invalidateStatus = (): void => {
    statusCache = undefined;
  };

  async function readMeta(sha256: string): Promise<OutboxMeta | null> {
    try {
      return parseMeta(await readFile(metaPath(sha256), 'utf8'));
    } catch {
      return null;
    }
  }

  async function writeMeta(sha256: string, meta: OutboxMeta): Promise<void> {
    await mkdir(metaDir, { recursive: true });
    const tmp = `${metaPath(sha256)}.tmp-${tmpSuffix()}`;
    await writeFile(tmp, JSON.stringify(meta));
    await rename(tmp, metaPath(sha256));
  }

  async function removeFailedCopy(sha256: string): Promise<void> {
    await rm(path.join(failedDir, sha256), { force: true });
    await rm(path.join(failedDir, `${sha256}.reason.txt`), { force: true });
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
    await removeFailedCopy(ref.sha256);
    invalidateStatus();
  }

  /** Remove a queued blob (only when its bytes failed verification during the caller's own put). */
  async function dropQueued(sha256: string): Promise<void> {
    await outbox.delete(sha256);
    await rm(metaPath(sha256), { force: true });
    invalidateStatus();
  }

  /** Set aside a queued blob whose bytes no longer match, with the reason. Never deleted silently. */
  async function parkFailed(ref: BlobRef, reason: unknown): Promise<void> {
    await mkdir(failedDir, { recursive: true });
    await rename(path.join(outboxRoot, blobKey(ref.sha256)), path.join(failedDir, ref.sha256));
    await writeFile(path.join(failedDir, `${ref.sha256}.reason.txt`), `${new Date(now()).toISOString()} ${errMessage(reason)}\n`);
    await rm(metaPath(ref.sha256), { force: true });
    invalidateStatus();
    log.error({ sha256: ref.sha256, err: errMessage(reason) }, 'blob outbox: a queued blob no longer matches its checksum; moved to blob-outbox/failed');
  }

  // One upload per blob at a time (a caller's put and the drainer never upload the same entry together).
  const uploads = new Map<string, Promise<UploadOutcome>>();

  function upload(ref: BlobRef, contentType: string): Promise<UploadOutcome> {
    const running = uploads.get(ref.sha256);
    if (running) return running;
    const p = (async (): Promise<UploadOutcome> => {
      let body: Readable;
      try {
        body = await outbox.get(ref.sha256);
      } catch (err) {
        if (err instanceof BlobNotFoundError) {
          // Gone from the outbox: uploaded and promoted earlier, or removed by hand.
          await rm(metaPath(ref.sha256), { force: true });
          invalidateStatus();
          if (!(await cacheHit(ref.sha256))) log.warn({ sha256: ref.sha256 }, 'blob outbox: a queued blob is no longer in the outbox');
          return { kind: 'done', result: 'existed' };
        }
        return { kind: 'transient', error: err };
      }
      let result: 'stored' | 'existed';
      try {
        result = await viaRemote(() => remote.put(ref, body, { contentType }));
      } catch (err) {
        body.destroy();
        if (err instanceof BlobUnavailableError) return { kind: 'offline', error: err };
        if (err instanceof BlobIntegrityError) return { kind: 'integrity', error: err };
        lastError = errMessage(err);
        return { kind: 'transient', error: err };
      }
      try {
        await promote(ref);
      } catch (err) {
        // The remote has it; the entry stays queued and the next pass finishes the move ('existed' upload).
        log.warn({ sha256: ref.sha256, err: errMessage(err) }, 'blob outbox: uploaded, but could not move the file into the cache; will retry');
      }
      return { kind: 'done', result };
    })().finally(() => uploads.delete(ref.sha256));
    uploads.set(ref.sha256, p);
    return p;
  }

  // ---- drainer -----------------------------------------------------------
  let running = false;
  let attempt = 0;
  let nextAttemptAt: number | undefined;
  let timer: NodeJS.Timeout | undefined;
  let pass: Promise<void> | undefined;
  let rerun = false;

  function schedule(delayMs: number): void {
    if (!running) return;
    if (timer) clearTimeout(timer);
    nextAttemptAt = delayMs > 0 ? now() + delayMs : undefined;
    timer = setTimeout(() => {
      timer = undefined;
      void startPass(false);
    }, delayMs);
    timer.unref();
  }

  function backoffDelay(): number {
    const base = backoff.initialMs * 2 ** Math.min(attempt, 30);
    attempt += 1;
    return Math.round(Math.min(backoff.maxMs, base * (0.8 + Math.random() * 0.4)));
  }

  async function queuedInOrder(): Promise<Array<BlobRef & { meta: OutboxMeta | null }>> {
    const out: Array<BlobRef & { meta: OutboxMeta | null }> = [];
    for await (const b of outbox.list()) out.push({ ...b, meta: await readMeta(b.sha256) });
    return out.sort((a, b) => (a.meta?.queuedAt ?? '').localeCompare(b.meta?.queuedAt ?? ''));
  }

  async function runPass(manual: boolean): Promise<void> {
    let retryLater = false;
    const queued = await queuedInOrder();
    for (const entry of queued) {
      if (!running && !manual) break; // stopped: start no new uploads
      try {
        const outcome = await upload({ sha256: entry.sha256, size: entry.size }, entry.meta?.contentType ?? 'application/octet-stream');
        if (outcome.kind === 'offline') {
          retryLater = true;
          break;
        }
        if (outcome.kind === 'integrity') await parkFailed(entry, outcome.error);
        if (outcome.kind === 'transient') {
          retryLater = true;
          log.warn({ sha256: entry.sha256, err: errMessage(outcome.error) }, 'blob outbox: upload failed; kept queued, will retry');
        }
      } catch (err) {
        // One bad entry never blocks the others.
        retryLater = true;
        log.error({ sha256: entry.sha256, err: errMessage(err) }, 'blob outbox: could not process a queued blob; will retry');
      }
    }
    if (retryLater) {
      const delay = backoffDelay();
      log.warn({ retry_in_ms: delay, err: lastError }, 'blob outbox: uploads pending; will retry');
      schedule(delay);
    } else {
      attempt = 0;
      nextAttemptAt = undefined;
    }
    invalidateStatus();
  }

  function startPass(manual: boolean): Promise<void> {
    if (pass) {
      rerun = true;
      return pass;
    }
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    nextAttemptAt = undefined;
    rerun = false;
    pass = runPass(manual)
      .catch((err: unknown) => {
        log.error({ err: errMessage(err) }, 'blob outbox: drain pass failed');
        schedule(backoffDelay());
      })
      .finally(() => {
        pass = undefined;
        // Something was queued while this pass ran (its snapshot predates it): go again.
        if (rerun && running && !timer) schedule(0);
        rerun = false;
      });
    return pass;
  }

  /** A blob was queued: drain now, unless a backoff is already waiting (respect it) or a pass is running (it reruns). */
  function wake(): void {
    if (!running) return;
    if (pass) {
      rerun = true;
      return;
    }
    if (timer && nextAttemptAt !== undefined) return;
    schedule(0);
  }

  async function failedCount(): Promise<number> {
    try {
      return (await readdir(failedDir)).filter((n) => !n.endsWith('.reason.txt') && !n.startsWith('.')).length;
    } catch {
      return 0;
    }
  }

  async function computeStatus(): Promise<OutboxStatus> {
    const queued = await queuedInOrder();
    const oldest = queued.find((q) => q.meta)?.meta?.queuedAt;
    return {
      pending: queued.length,
      bytes: queued.reduce((s, q) => s + q.size, 0),
      oldest,
      failed: await failedCount(),
      last_error: online ? undefined : lastError,
      next_attempt: nextAttemptAt !== undefined ? new Date(nextAttemptAt).toISOString() : undefined,
      online,
    };
  }

  async function settleWithin(promises: Array<Promise<unknown>>, ms: number): Promise<void> {
    if (promises.length === 0) return;
    let t: NodeJS.Timeout | undefined;
    await Promise.race([Promise.allSettled(promises), new Promise<void>((r) => (t = setTimeout(r, ms)))]);
    if (t) clearTimeout(t);
  }

  await loadIndex();
  await sweepStartup();
  if (!caching && index.size > 0) {
    // Caching switched off: the old cache is just disk space now.
    for (const sha256 of [...index.keys()]) {
      await cache.delete(sha256);
      indexDrop(sha256);
    }
  } else {
    await evict(); // the cap may have been lowered since the last run
  }

  // ---- the store ---------------------------------------------------------
  const store: CachedBlobStore = {
    driver: 'cached',
    remoteDriver: remote.driver,

    async has(sha256) {
      return (await store.stat(sha256)) !== null;
    },

    async stat(sha256) {
      assertSha256(sha256);
      return (await outbox.stat(sha256)) ?? (await cacheHit(sha256)) ?? viaRemote(() => remote.stat(sha256));
    },

    async get(sha256, range) {
      assertSha256(sha256);
      try {
        if (await outbox.stat(sha256)) return await outbox.get(sha256, range);
      } catch (err) {
        if (!(err instanceof BlobNotFoundError)) throw err; // promoted meanwhile: fall through
      }
      if (!caching) return viaRemote(() => remote.get(sha256, range));
      // Story 26.5: a byte range (a video seek, a pdf.js page) must not wait for
      // the whole blob to download. Read the range from the remote and fill the
      // cache in the background (deduplicated; nobody awaits it).
      if (range && !(await cacheHit(sha256))) {
        if (!closing) fill(sha256, { background: true }).catch((err: unknown) => log.warn({ sha256, err: errMessage(err) }, 'blob cache: background fill failed'));
        return viaRemote(() => remote.get(sha256, range));
      }
      for (let tries = 0; ; tries++) {
        if (!(await cacheHit(sha256))) await fill(sha256);
        try {
          return await cache.get(sha256, range);
        } catch (err) {
          // Evicted by a concurrent fill between the check and the read: fetch it again (once).
          if (!(err instanceof BlobNotFoundError) || tries > 0) throw err;
          indexDrop(sha256);
        }
      }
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
        const queuedCopy = await outbox.stat(ref.sha256);
        if (queuedCopy && queuedCopy.size === ref.size) {
          data.destroy();
          return 'existed';
        }
        const cachedCopy = await cacheHit(ref.sha256);
        if (cachedCopy && cachedCopy.size === ref.size) {
          // A cached copy proves the remote had it once; check it still does (bucket switched, object removed).
          let remoteHas = true;
          try {
            remoteHas = await viaRemote(() => remote.has(ref.sha256));
          } catch (err) {
            if (!(err instanceof BlobUnavailableError)) throw err; // offline: trust the cache
          }
          if (remoteHas) {
            data.destroy();
            return 'existed';
          }
        }
        const contentType = putOpts?.contentType ?? 'application/octet-stream';
        // 1. Meta first (so the drainer never sees the blob without it), then the blob, verified and fsynced.
        await writeMeta(ref.sha256, { contentType, queuedAt: new Date(now()).toISOString() });
        try {
          await outbox.put(ref, data);
        } catch (err) {
          await rm(metaPath(ref.sha256), { force: true }).catch(() => undefined);
          throw err;
        }
        invalidateStatus();
        // 2. Upload from the file, unless an outage is known and a retry is already scheduled.
        if (!online && timer && nextAttemptAt !== undefined) return 'stored';
        const outcome = await upload(ref, contentType);
        if (outcome.kind === 'done') return outcome.result;
        if (outcome.kind === 'integrity') {
          // The bytes we just verified no longer read back correctly (local disk): don't keep them.
          await dropQueued(ref.sha256);
          throw outcome.error;
        }
        // offline / transient: it is safely queued; the drainer uploads it.
        wake();
        return 'stored';
      } catch (err) {
        data.destroy();
        throw err;
      }
    },

    async write(sha256, size, data) {
      await store.put({ sha256, size }, data);
    },

    async *list() {
      // Snapshot the outbox first: a blob uploaded and promoted during the remote listing is then still listed.
      const queued: BlobListing[] = [];
      for await (const b of outbox.list()) queued.push(b);
      const seen = new Set<string>();
      try {
        for await (const b of remote.list()) {
          seen.add(b.sha256);
          yield b;
        }
      } catch (err) {
        if (err instanceof BlobUnavailableError) setOffline(err);
        throw err;
      }
      for (const b of queued) if (!seen.has(b.sha256)) yield b;
    },

    async delete(sha256) {
      assertSha256(sha256);
      // Let an upload or fill of this blob finish first, so it can't bring the blob back afterwards.
      await uploads.get(sha256)?.catch(() => undefined);
      await fills.get(sha256)?.catch(() => undefined);
      await viaRemote(() => remote.delete(sha256));
      await cache.delete(sha256);
      indexDrop(sha256);
      await dropQueued(sha256);
      await removeFailedCopy(sha256);
    },

    async signedUrl(sha256, o) {
      assertSha256(sha256);
      // Not uploaded yet: only this machine has it, so it must be served locally.
      if (await outbox.stat(sha256)) return null;
      // Story 26.5 review: presigning is a local computation, not a sign of reachability.
      return remote.signedUrl(sha256, o);
    },

    reachable() {
      return online;
    },

    async localPath(sha256) {
      assertSha256(sha256);
      // The outbox copy (not uploaded yet), else the cache copy. Read-only.
      const queued = await outbox.localPath?.(sha256);
      if (queued) return queued;
      if (!(await cacheHit(sha256))) return null;
      return (await cache.localPath?.(sha256)) ?? null;
    },

    async getDerived(sha256, variant) {
      const local = await cache.getDerived(sha256, variant);
      if (local) return local;
      const r = await viaRemote(() => remote.getDerived(sha256, variant));
      // Cache derived files only with their source blob, so eviction removes them together.
      if (!r || !caching || !index.has(sha256)) return r;
      const chunks: Buffer[] = [];
      for await (const c of r) chunks.push(c as Buffer);
      const buf = Buffer.concat(chunks);
      await cache.putDerived(sha256, variant, buf, 'application/octet-stream');
      return Readable.from([buf]);
    },

    async putDerived(sha256, variant, data, contentType) {
      const keepLocal = caching && index.has(sha256);
      if (keepLocal) await cache.putDerived(sha256, variant, data, contentType);
      try {
        await viaRemote(() => remote.putDerived(sha256, variant, data, contentType));
      } catch (err) {
        if (!keepLocal || !(err instanceof BlobUnavailableError)) throw err;
        // Offline: kept in the cache; derived files can be re-rendered, so not queued.
        log.warn({ sha256, variant, err: errMessage(err) }, 'blob cache: could not upload a derived file; kept in the cache only');
      }
    },

    async outboxStatus() {
      if (statusCache && now() - statusCache.at < statusTtlMs) return statusCache.value;
      const value = computeStatus();
      statusCache = { at: now(), value };
      value.catch(() => invalidateStatus());
      return value;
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
      if (pass) await settleWithin([pass], STOP_WAIT_MS);
    },

    async close() {
      closing = true;
      await store.stop();
      await settleWithin([...uploads.values(), ...fills.values()], STOP_WAIT_MS);
      await writeIndex().catch((err: unknown) => log.warn({ err: errMessage(err) }, 'blob cache: could not write the index'));
    },

    drainNow: () => startPass(true),

    listQueued: () => outbox.list(),

    async getUncached(sha256) {
      assertSha256(sha256);
      try {
        if (await outbox.stat(sha256)) return await outbox.get(sha256);
      } catch (err) {
        if (!(err instanceof BlobNotFoundError)) throw err;
      }
      return viaRemote(() => remote.get(sha256));
    },
  };
  return store;
}
