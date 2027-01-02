import { randomBytes } from 'node:crypto';
import { link as fsLink, mkdir, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { realpathDeep } from '../backup/repo-facts.js';
import { BlobError, BlobIntegrityError, BlobNotFoundError, BlobUnavailableError, isPermanentRefusal, safeBlobErrorText } from './errors.js';
import { assertSha256, blobKey, isSha256 } from './keys.js';
import { createLocalBlobStore } from './local.js';
import { verifyingStream } from './streams.js';
import type { BlobListing, BlobRef, BlobStore } from './types.js';

/**
 * The read-through cache and offline outbox around a remote
 * blob store (spec `docs/design/blob-storage-spec.md` §3, ADR-P1).
 *
 * - Reads: outbox, then cache, then the remote (a verified fill into the
 *   cache). With the remote unreachable, local copies are still served.
 * - Writes go to the outbox first (verified, fsynced). In `background` mode
 *   (the server) `put` returns right there and the drainer sends the file to
 *   the remote later; in `sync` mode (scripts, older tests) `put` also waits
 *   for that first upload. A source stream can't be replayed, a file can:
 *   every upload is retryable. Only a blob whose bytes no longer match
 *   (BlobIntegrityError) is set aside in `failed/`; nothing queued is ever
 *   deleted without having reached the remote.
 * - The drainer sends up to `uploadConcurrency` blobs at once, oldest first.
 *   A failed send backs off that blob only; the whole queue pauses (and the
 *   store counts as offline) only when a cheap reachability probe fails too.
 *   A blob the remote refuses for good, or that failed 10 times in a row, is
 *   "stuck": still queued, still served, retried at the backoff cap.
 * - Derived files (thumbnails) of local blobs are written locally first and
 *   sent to the remote in the background; for a blob still in the outbox they
 *   never touch the remote until the blob itself is there.
 * - The cache is LRU-evicted down to 90 % of `maxBytes`; outbox entries are
 *   never counted or evicted.
 *
 * Cache and outbox are both local-driver folders (atomic, verified writes).
 * Local-driver-only setups use no CachedBlobStore.
 */

/** Pino-compatible logger subset. */
export interface BlobLogger {
  info?(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface OutboxStatus {
  /** Blobs waiting to upload (stuck ones included). */
  pending: number;
  bytes: number;
  /** When the oldest waiting blob was queued (ISO). */
  oldest?: string | undefined;
  /** Blobs set aside because their bytes no longer match (in `blob-outbox/failed/`); need the owner's attention. */
  failed: number;
  /** The last remote failure (never secrets or paths). */
  last_error?: string | undefined;
  /** When the drainer tries again (ISO), while the whole queue is paused. */
  next_attempt?: string | undefined;
  /** Last known reachability of the remote (from any remote call). */
  online: boolean;
  /** Blobs being sent right now. */
  in_flight: number;
  /** Queued blobs the remote refused for good or that failed many times in a row (still queued and retried). */
  stuck: number;
  /** Why the oldest stuck blob is stuck (no secrets or paths). */
  stuck_reason?: string | undefined;
  /** Blobs that reached the remote in the last 10 minutes. */
  sent_last_10_min: number;
  /** Free space on the outbox volume (the state folder), when it can be read. */
  free_bytes?: number | undefined;
}

/** One queued blob, for the upload list. */
export interface QueuedBlob {
  sha256: string;
  size: number;
  /** When it was queued (ISO). */
  since: string;
  state: 'waiting' | 'sending' | 'stuck';
  /** Failed sends in a row. */
  attempts: number;
  /** The last failure (no secrets or paths). */
  last_error?: string | undefined;
  /** Next try (ISO), while backing off. */
  next_attempt?: string | undefined;
}

export interface CachedBlobStoreOptions {
  /** Absolute cache folder. */
  cacheDir: string;
  /** Absolute outbox folder. */
  outboxDir: string;
  /** Cache cap in bytes; 0 disables caching (the outbox still works). */
  maxBytes: number;
  logger?: BlobLogger | undefined;
  /** Clock (ms since epoch) for timestamps (queued at, cache access times), for tests. */
  now?: (() => number) | undefined;
  /** Backoff: first delay and cap (default 1 s and 5 min); per blob and for the whole queue. */
  backoff?: { initialMs: number; maxMs: number } | undefined;
  /** Index flush debounce (default 2 s). */
  indexFlushMs?: number | undefined;
  /** How long `outboxStatus()` reuses its last answer (default 2 s). */
  statusTtlMs?: number | undefined;
  /**
   * `sync` (default): `put` waits for the first upload attempt.
   * `background`: `put` returns once the blob is safely in the outbox; the drainer sends it.
   */
  uploadMode?: 'sync' | 'background' | undefined;
  /** Blobs sent at once by the drainer (default 1, 1–16). */
  uploadConcurrency?: number | undefined;
  /** How long `stop()` lets sends in progress finish before aborting them (default 5 s). */
  stopWaitMs?: number | undefined;
  /** Hard-link a file (tests stub it to exercise the copy fallback). */
  linkFile?: ((from: string, to: string) => Promise<void>) | undefined;
  /** Free bytes on a folder's volume (tests stub it). */
  freeSpace?: ((dir: string) => Promise<number>) | undefined;
}

export interface CachedBlobStore extends BlobStore {
  readonly driver: 'cached';
  readonly remoteDriver: BlobStore['driver'];
  readonly uploadMode: 'sync' | 'background';
  outboxStatus(): Promise<OutboxStatus>;
  /** Start the background drainer (uploads what is queued, now and later). */
  start(): void;
  /** Stop the drainer: no new uploads start; waits (bounded) for the ones in progress, then aborts them. */
  stop(): Promise<void>;
  /** stop() + wait (bounded) for uploads and fills + write the cache index. */
  close(): Promise<void>;
  /** Try every queued blob once now (ignoring backoff) and wait for it (tests, ops). */
  drainNow(): Promise<void>;
  /** The blobs waiting in the outbox, read from the folder (GC treats them as referenced; they exist only here). */
  listQueued(): AsyncIterable<BlobListing>;
  /** The queue as the drainer sees it (in memory), oldest first. */
  queueSnapshot(): QueuedBlob[];
  /** True while the blob waits in the outbox (the remote does not have it yet). No I/O. */
  isQueued(sha256: string): boolean;
  /** Free bytes on the outbox volume, or null when unknown. */
  freeBytes(): Promise<number | null>;
  /** Read a blob without filling the read cache (outbox copy, else the remote), for `blobs:audit --verify`. */
  getUncached(sha256: string): Promise<Readable>;
  /** The last known reachability of the remote (no network call). */
  reachable(): boolean;
}

const INDEX_FILE = 'cache-index.json';
const META_DIR = 'meta';
const FAILED_DIR = 'failed';
const EVICT_TO = 0.9;
const CLOSE_WAIT_MS = 5_000;
const ABORT_SETTLE_MS = 2_000;
/** Consecutive failures after which a blob counts as stuck. */
export const STUCK_AFTER_FAILURES = 10;
const SENT_WINDOW_MS = 10 * 60 * 1000;
/** Local filesystem failures: reported as themselves, never as "remote unreachable". */
const LOCAL_FS_CODES = new Set(['ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'EIO', 'EMFILE', 'ENFILE', 'EDQUOT', 'EISDIR', 'ENOTDIR']);

interface IndexEntry {
  size: number;
  atime: number;
}

/** The meta file next to a queued blob. Fields after `queuedAt` are optional (older files lack them). */
interface OutboxMeta {
  contentType: string;
  queuedAt: string;
  attempts?: number | undefined;
  lastError?: string | undefined;
  /** ISO. */
  nextAttemptAt?: string | undefined;
  /** Why it is stuck. */
  stuck?: string | undefined;
}

interface QueueEntry {
  sha256: string;
  size: number;
  contentType: string;
  queuedAt: string;
  attempts: number;
  lastError?: string | undefined;
  /** Wall-clock ms. */
  nextAttemptAt?: number | undefined;
  stuck?: string | undefined;
}

const noopLogger: BlobLogger = { warn: () => undefined, error: () => undefined };
const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const tmpSuffix = (): string => randomBytes(6).toString('hex');
const isLocalFsError = (err: unknown): boolean => LOCAL_FS_CODES.has((err as NodeJS.ErrnoException)?.code ?? '');
const errCode = (err: unknown): string | undefined => (err as NodeJS.ErrnoException)?.code;

/**
 * - done: the remote has it;
 * - integrity: the queued bytes no longer match (set aside, never uploaded);
 * - failed: the send failed (`unavailable`: a network or store failure, maybe an outage);
 * - aborted: stopped by shutdown (kept queued, not counted as a failure).
 */
type UploadOutcome =
  | { kind: 'done'; result: 'stored' | 'existed' }
  | { kind: 'integrity'; error: BlobIntegrityError }
  | { kind: 'failed'; error: unknown }
  | { kind: 'aborted' };

function parseMeta(text: string): OutboxMeta | null {
  try {
    const m = JSON.parse(text) as Record<string, unknown>;
    if (typeof m.contentType !== 'string' || typeof m.queuedAt !== 'string') return null;
    const out: OutboxMeta = { contentType: m.contentType, queuedAt: m.queuedAt };
    if (typeof m.attempts === 'number' && Number.isSafeInteger(m.attempts) && m.attempts >= 0) out.attempts = m.attempts;
    if (typeof m.lastError === 'string') out.lastError = m.lastError.slice(0, 200);
    if (typeof m.nextAttemptAt === 'string' && !Number.isNaN(Date.parse(m.nextAttemptAt))) out.nextAttemptAt = m.nextAttemptAt;
    if (typeof m.stuck === 'string') out.stuck = m.stuck.slice(0, 200);
    return out;
  } catch {
    return null;
  }
}

/** Best-guess content type of a derived file from its variant name. */
function derivedContentType(variant: string): string {
  if (variant.endsWith('.png')) return 'image/png';
  if (variant.endsWith('.jpg') || variant.endsWith('.jpeg')) return 'image/jpeg';
  if (variant.endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}

async function defaultFreeSpace(dir: string): Promise<number> {
  const s = await statfs(dir);
  return Number(s.bavail) * Number(s.bsize);
}

export async function createCachedBlobStore(remote: BlobStore, opts: CachedBlobStoreOptions): Promise<CachedBlobStore> {
  const log = opts.logger ?? noopLogger;
  const now = opts.now ?? Date.now;
  const backoff = opts.backoff ?? { initialMs: 1000, maxMs: 5 * 60 * 1000 };
  const flushMs = opts.indexFlushMs ?? 2000;
  const statusTtlMs = opts.statusTtlMs ?? 2000;
  const mode = opts.uploadMode ?? 'sync';
  const concurrency = Math.max(1, Math.min(16, Math.floor(opts.uploadConcurrency ?? 1)));
  const stopWaitMs = opts.stopWaitMs ?? 5_000;
  const linkFile = opts.linkFile ?? fsLink;
  const freeSpace = opts.freeSpace ?? defaultFreeSpace;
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

  const invalidateStatus = (): void => {
    statusCache = undefined;
  };

  function setOffline(err: BlobUnavailableError): void {
    online = false;
    lastError = safeBlobErrorText(err);
    invalidateStatus();
  }

  function setOnline(): void {
    if (online) return;
    online = true;
    invalidateStatus();
    // The remote answered again: stop waiting out the pause.
    if (pausedUntil !== undefined) resume();
  }

  /** Run a remote call, recording reachability. */
  async function viaRemote<T>(f: () => Promise<T>): Promise<T> {
    try {
      const r = await f();
      setOnline();
      return r;
    } catch (err) {
      if (err instanceof BlobUnavailableError && !isPermanentRefusal(err)) setOffline(err);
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

  /**
   * Evict least-recently-used blobs (with their derived files) down to 90 % of the cap.
   * `keep` is about to be served. A blob that is also queued keeps its cache entry (and
   * derived files) until it has been sent.
   */
  async function evict(keep?: string): Promise<void> {
    if (cachedBytes <= opts.maxBytes) return;
    const target = opts.maxBytes * EVICT_TO;
    const byAge = [...index.entries()].sort((a, b) => a[1].atime - b[1].atime);
    for (const [sha256] of byAge) {
      if (cachedBytes <= target) break;
      if (sha256 === keep || fills.has(sha256) || queue.has(sha256)) continue;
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
   * Download a blob into the cache. A `background` fill
   * (started by a ranged read on a miss): skipped for blobs larger than the
   * cache cap (they could never stay, and would be fetched again on every
   * seek), not started once the store is closing, and never changes the
   * store's reachability (nobody is waiting on it).
   */
  function fill(sha256: string, o: { background?: boolean } = {}): Promise<void> {
    const runningFill = fills.get(sha256);
    if (runningFill) return runningFill;
    const call = <T>(f: () => Promise<T>): Promise<T> => (o.background ? f() : viaRemote(f));
    const p = (async () => {
      const ref = await call(() => remote.stat(sha256));
      if (!ref) throw new BlobNotFoundError(sha256);
      if (o.background && ref.size > opts_.maxBytes) return;
      try {
        // The local driver verifies while it writes: a mismatch throws BlobIntegrityError and caches nothing.
        await cache.put(ref, await call(() => remote.get(sha256)));
      } catch (err) {
        if (err instanceof BlobError || err instanceof RangeError) throw err;
        if (isLocalFsError(err)) throw err; // the cache disk, not the remote
        const e = new BlobUnavailableError(`blob store download of ${sha256} was interrupted`, { cause: err });
        if (!o.background) setOffline(e);
        throw e;
      }
      indexAdd(ref);
      await evict(sha256);
    })().finally(() => fills.delete(sha256));
    fills.set(sha256, p);
    return p;
  }

  // ---- outbox and its in-memory queue -------------------------------------
  /** Every blob in the outbox, as the drainer sees it. Rebuilt from the folder at start. */
  const queue = new Map<string, QueueEntry>();
  let queuedBytes = 0;

  function queueSet(e: QueueEntry): void {
    const prev = queue.get(e.sha256);
    if (prev) queuedBytes -= prev.size;
    queue.set(e.sha256, e);
    queuedBytes += e.size;
    invalidateStatus();
  }

  function queueDrop(sha256: string): void {
    const prev = queue.get(sha256);
    if (!prev) return;
    queuedBytes -= prev.size;
    queue.delete(sha256);
    invalidateStatus();
  }

  function entryFromMeta(b: BlobRef & { modified?: string | undefined }, meta: OutboxMeta | null): QueueEntry {
    const nextAt = meta?.nextAttemptAt ? Date.parse(meta.nextAttemptAt) : undefined;
    return {
      sha256: b.sha256,
      size: b.size,
      contentType: meta?.contentType ?? 'application/octet-stream',
      queuedAt: meta?.queuedAt ?? b.modified ?? new Date(0).toISOString(),
      attempts: meta?.attempts ?? 0,
      ...(meta?.lastError ? { lastError: meta.lastError } : {}),
      // Never wait longer than the cap after a restart (the clock may have moved).
      ...(nextAt !== undefined ? { nextAttemptAt: Math.min(nextAt, Date.now() + backoff.maxMs) } : {}),
      ...(meta?.stuck ? { stuck: meta.stuck } : {}),
    };
  }

  /** Rebuild the queue from the outbox folder (at start, and after an unexpected error). */
  async function loadQueue(): Promise<void> {
    const fresh = new Map<string, QueueEntry>();
    for await (const b of outbox.list()) fresh.set(b.sha256, entryFromMeta(b, await readMeta(b.sha256)));
    queue.clear();
    queuedBytes = 0;
    for (const e of fresh.values()) queueSet(e);
  }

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
    try {
      await writeFile(tmp, JSON.stringify(meta));
      await rename(tmp, metaPath(sha256));
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  function metaOf(e: QueueEntry): OutboxMeta {
    return {
      contentType: e.contentType,
      queuedAt: e.queuedAt,
      ...(e.attempts > 0 ? { attempts: e.attempts } : {}),
      ...(e.lastError ? { lastError: e.lastError } : {}),
      ...(e.nextAttemptAt !== undefined ? { nextAttemptAt: new Date(e.nextAttemptAt).toISOString() } : {}),
      ...(e.stuck ? { stuck: e.stuck } : {}),
    };
  }

  async function removeFailedCopy(sha256: string): Promise<void> {
    await rm(path.join(failedDir, sha256), { force: true });
    await rm(path.join(failedDir, `${sha256}.reason.txt`), { force: true });
  }

  /** After a successful upload: move the outbox file into the cache (or drop it when not caching). */
  async function promote(ref: BlobRef): Promise<void> {
    const from = path.join(outboxRoot, blobKey(ref.sha256));
    if (caching) {
      const to = path.join(cacheRoot, blobKey(ref.sha256));
      const cachedCopy = index.get(ref.sha256);
      const sameInCache = cachedCopy !== undefined && cachedCopy.size === ref.size && (await cache.stat(ref.sha256))?.size === ref.size;
      if (sameInCache) {
        // Re-queued from the cache (a hard link): the cache copy stays, the outbox name goes.
        await rm(from, { force: true });
      } else {
        await mkdir(path.dirname(to), { recursive: true });
        try {
          await rename(from, to);
          // A rename between two links of one file does nothing: make sure the outbox name is gone.
          await rm(from, { force: true });
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
          // Different filesystems: copy with verification, then drop the outbox copy.
          await cache.put(ref, await outbox.get(ref.sha256));
          await outbox.delete(ref.sha256);
        }
      }
      indexAdd(ref);
    } else {
      await outbox.delete(ref.sha256);
    }
    await rm(metaPath(ref.sha256), { force: true });
    await removeFailedCopy(ref.sha256);
    queueDrop(ref.sha256);
    sent.push(Date.now());
    // Its derived files (drawn while it waited) can go up now.
    await queueLocalDerived(ref.sha256);
    if (caching) await evict(ref.sha256);
  }

  /** Remove a queued blob (only when its bytes failed verification during the caller's own put, or GC deletes it). */
  async function dropQueued(sha256: string): Promise<void> {
    await outbox.delete(sha256);
    await rm(metaPath(sha256), { force: true });
    queueDrop(sha256);
  }

  /** Set aside a queued blob whose bytes no longer match, with the reason. Never deleted silently. */
  async function parkFailed(ref: BlobRef, reason: unknown): Promise<void> {
    await mkdir(failedDir, { recursive: true });
    await rename(path.join(outboxRoot, blobKey(ref.sha256)), path.join(failedDir, ref.sha256));
    await writeFile(path.join(failedDir, `${ref.sha256}.reason.txt`), `${new Date(now()).toISOString()} ${safeBlobErrorText(reason)}\n`);
    await rm(metaPath(ref.sha256), { force: true });
    queueDrop(ref.sha256);
    log.error({ sha256: ref.sha256, err: safeBlobErrorText(reason) }, 'blob outbox: a queued blob no longer matches its checksum; moved to blob-outbox/failed');
  }

  /**
   * Put a cached blob back in the outbox without reading the caller's bytes or
   * asking the remote: hard-link the cache copy (copy with verification across
   * filesystems). The drainer then checks whether the remote still has it (the
   * S3 driver's HEAD) and uploads it if not. False when the cache copy vanished
   * meanwhile (evicted): the caller then streams its own bytes.
   */
  async function requeueFromCache(ref: BlobRef): Promise<boolean> {
    const dest = path.join(outboxRoot, blobKey(ref.sha256));
    const dir = path.dirname(dest);
    await mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `.tmp-${tmpSuffix()}`);
    try {
      await linkFile(path.join(cacheRoot, blobKey(ref.sha256)), tmp);
    } catch (err) {
      if (errCode(err) === 'ENOENT') return false;
      if (errCode(err) !== 'EXDEV' && errCode(err) !== 'EPERM' && errCode(err) !== 'ENOTSUP') throw err;
      try {
        await outbox.put(ref, await cache.get(ref.sha256));
        return true;
      } catch (copyErr) {
        if (copyErr instanceof BlobNotFoundError) return false;
        throw copyErr;
      }
    }
    try {
      const s = await stat(tmp);
      if (s.size !== ref.size) return false;
      await rename(tmp, dest);
      return true;
    } finally {
      await rm(tmp, { force: true }).catch(() => undefined);
    }
  }

  // One upload per blob at a time (a caller's put and the drainer never upload the same entry together).
  const uploads = new Map<string, Promise<UploadOutcome>>();
  const controllers = new Map<string, AbortController>();
  /** Blobs being deleted: the drainer starts no send for them. */
  const deleting = new Set<string>();
  /** When blobs reached the remote (wall-clock ms), for the 10-minute rate. */
  const sent: number[] = [];

  function upload(ref: BlobRef, contentType: string): Promise<UploadOutcome> {
    const runningUpload = uploads.get(ref.sha256);
    if (runningUpload) return runningUpload;
    const controller = new AbortController();
    const signal = controller.signal;
    const p = (async (): Promise<UploadOutcome> => {
      let source: Readable;
      try {
        source = await outbox.get(ref.sha256);
      } catch (err) {
        if (err instanceof BlobNotFoundError) {
          // Gone from the outbox: uploaded and promoted earlier, or removed by hand.
          await rm(metaPath(ref.sha256), { force: true });
          queueDrop(ref.sha256);
          if (!(await cacheHit(ref.sha256))) log.warn({ sha256: ref.sha256 }, 'blob outbox: a queued blob is no longer in the outbox');
          return { kind: 'done', result: 'existed' };
        }
        return { kind: 'failed', error: err };
      }
      // Verify the bytes as they are read for sending: a damaged outbox copy fails before it ends.
      const body = verifyingStream(ref.sha256, ref.size);
      source.on('error', (e) => body.destroy(e));
      source.pipe(body);
      let result: 'stored' | 'existed';
      try {
        result = await remote.put(ref, body, { contentType, signal });
        // An 'existed' answer may not read the body: close the file either way.
        source.destroy();
        setOnline();
      } catch (err) {
        source.destroy();
        body.destroy();
        if (signal.aborted) return { kind: 'aborted' };
        if (err instanceof BlobIntegrityError) return { kind: 'integrity', error: err };
        return { kind: 'failed', error: err };
      }
      try {
        await promote(ref);
      } catch (err) {
        // The remote has it; the entry stays queued and the next attempt finishes the move ('existed' upload).
        log.warn({ sha256: ref.sha256, err: safeBlobErrorText(err) }, 'blob outbox: uploaded, but could not move the file into the cache; will retry');
        const e = queue.get(ref.sha256);
        if (e) e.nextAttemptAt = Date.now() + backoff.initialMs;
      }
      return { kind: 'done', result };
    })().finally(() => {
      uploads.delete(ref.sha256);
      controllers.delete(ref.sha256);
    });
    uploads.set(ref.sha256, p);
    controllers.set(ref.sha256, controller);
    return p;
  }

  // ---- reachability probe and backoff ------------------------------------
  let probing: Promise<boolean> | undefined;

  /** Is the remote reachable? A `stat` of a random absent key (cheap). Shared by concurrent callers. */
  function probe(): Promise<boolean> {
    probing ??= (async () => {
      try {
        await viaRemote(() => remote.stat(randomBytes(32).toString('hex')));
        return true;
      } catch (err) {
        return !(err instanceof BlobUnavailableError) || isPermanentRefusal(err);
      }
    })().finally(() => (probing = undefined));
    return probing;
  }

  const jitter = (ms: number): number => Math.round(Math.min(backoff.maxMs, ms * (0.8 + Math.random() * 0.4)));
  const blobDelay = (attempts: number): number => jitter(backoff.initialMs * 2 ** Math.min(Math.max(0, attempts - 1), 30));

  /** Global pause (the remote is unreachable): counts up while the outage lasts. */
  let pauseAttempt = 0;
  let pausedUntil: number | undefined;
  let pauseTimer: NodeJS.Timeout | undefined;

  function pause(): void {
    const delay = jitter(backoff.initialMs * 2 ** Math.min(pauseAttempt, 30));
    pauseAttempt += 1;
    pausedUntil = Date.now() + delay;
    if (pauseTimer) clearTimeout(pauseTimer);
    pauseTimer = setTimeout(resume, delay);
    pauseTimer.unref();
    invalidateStatus();
    log.warn({ retry_in_ms: delay, err: lastError }, 'blob outbox: file storage unreachable; uploads paused, will retry');
  }

  function resume(): void {
    if (pauseTimer) clearTimeout(pauseTimer);
    pauseTimer = undefined;
    pausedUntil = undefined;
    invalidateStatus();
    pump();
  }

  /** A send failed: back off this blob, or pause everything when the remote is unreachable. */
  async function recordFailure(sha256: string, error: unknown): Promise<void> {
    const permanent = isPermanentRefusal(error);
    if (error instanceof BlobUnavailableError && !permanent && !(await probe())) {
      // An outage, not this blob's fault: don't count it against the blob.
      setOffline(error);
      // The pause belongs to the running drainer (a stopped one, or a script, just keeps the blob queued).
      if (running && pausedUntil === undefined) pause();
      return;
    }
    const e = queue.get(sha256);
    if (!e) return;
    const text = safeBlobErrorText(error);
    e.attempts += 1;
    e.lastError = text;
    if (!online) invalidateStatus();
    if (permanent) e.stuck = `refused by file storage: ${text}`;
    else if (e.attempts >= STUCK_AFTER_FAILURES) e.stuck = `failed ${e.attempts} times in a row: ${text}`;
    e.nextAttemptAt = Date.now() + (e.stuck ? backoff.maxMs : blobDelay(e.attempts));
    invalidateStatus();
    await writeMeta(sha256, metaOf(e)).catch((err: unknown) => log.warn({ sha256, err: errMessage(err) }, 'blob outbox: could not save the retry state'));
    if (e.stuck && (permanent ? e.attempts === 1 : e.attempts === STUCK_AFTER_FAILURES)) {
      log.error({ sha256, attempts: e.attempts, err: text }, 'blob outbox: an upload is stuck; kept queued and retried every few minutes');
    } else {
      log.warn({ sha256, attempts: e.attempts, retry_in_ms: e.nextAttemptAt - Date.now(), err: text }, 'blob outbox: upload failed; kept queued, will retry');
    }
  }

  /** Something went through: the next outage starts its pause from the first step again. */
  function resetPause(): void {
    pauseAttempt = 0;
  }

  /** Act on an upload's outcome. */
  async function settle(ref: BlobRef, outcome: UploadOutcome): Promise<void> {
    switch (outcome.kind) {
      case 'done':
        resetPause();
        return;
      case 'integrity':
        await parkFailed(ref, outcome.error);
        return;
      case 'aborted':
        return;
      case 'failed':
        await recordFailure(ref.sha256, outcome.error);
        return;
    }
  }

  // ---- drainer -----------------------------------------------------------
  let running = false;
  let wakeTimer: NodeJS.Timeout | undefined;
  let wakeAt: number | undefined;
  /** Sends started by the drainer (by sha). */
  const sending = new Map<string, Promise<void>>();

  /** Sends in progress: the drainer's and callers' (sync mode), each blob once. */
  function inFlight(): number {
    let n = sending.size;
    for (const sha of uploads.keys()) if (!sending.has(sha)) n += 1;
    return n;
  }

  /** Entries the drainer may send now, oldest first. `ignoreBackoff` for a manual pass. */
  function readyEntries(ignoreBackoff: boolean): QueueEntry[] {
    const t = Date.now();
    const out: QueueEntry[] = [];
    for (const e of queue.values()) {
      if (sending.has(e.sha256) || uploads.has(e.sha256) || deleting.has(e.sha256)) continue;
      if (!ignoreBackoff && e.nextAttemptAt !== undefined && e.nextAttemptAt > t) continue;
      out.push(e);
    }
    return out.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  }

  /** Send one queued blob and act on the outcome. Never rejects. */
  function sendOne(e: QueueEntry): Promise<void> {
    const runningSend = sending.get(e.sha256);
    if (runningSend) return runningSend;
    const ref = { sha256: e.sha256, size: e.size };
    const p = (async () => {
      try {
        await settle(ref, await upload(ref, e.contentType));
      } catch (err) {
        // One bad entry never blocks the others.
        log.error({ sha256: e.sha256, err: safeBlobErrorText(err) }, 'blob outbox: could not process a queued blob; will retry');
        const q = queue.get(e.sha256);
        if (q) q.nextAttemptAt = Date.now() + blobDelay(Math.max(1, q.attempts));
        await loadQueueSafe();
      }
    })().finally(() => {
      sending.delete(e.sha256);
      invalidateStatus();
      pump();
    });
    sending.set(e.sha256, p);
    invalidateStatus();
    return p;
  }

  async function loadQueueSafe(): Promise<void> {
    try {
      // Keep the retry state of entries still present (the folder has no newer truth for it).
      const before = new Map(queue);
      await loadQueue();
      for (const [sha, e] of queue) {
        const old = before.get(sha);
        if (old) queueSet({ ...e, attempts: Math.max(e.attempts, old.attempts), nextAttemptAt: old.nextAttemptAt, lastError: old.lastError ?? e.lastError, stuck: old.stuck ?? e.stuck });
      }
    } catch (err) {
      log.error({ err: safeBlobErrorText(err) }, 'blob outbox: could not re-read the upload queue');
    }
  }

  function scheduleWake(at: number): void {
    if (wakeTimer && wakeAt !== undefined && wakeAt <= at) return;
    if (wakeTimer) clearTimeout(wakeTimer);
    wakeAt = at;
    wakeTimer = setTimeout(() => {
      wakeTimer = undefined;
      wakeAt = undefined;
      pump();
    }, Math.max(0, at - Date.now()));
    wakeTimer.unref();
  }

  /** Start sends up to the concurrency limit; then derived uploads; then sleep until the next blob is due. */
  function pump(): void {
    if (!running || closing || pausedUntil !== undefined) return;
    for (const e of readyEntries(false)) {
      if (inFlight() >= concurrency) break;
      void sendOne(e);
    }
    if (inFlight() === 0) void runDerived();
    let next: number | undefined;
    for (const e of queue.values()) {
      if (sending.has(e.sha256) || e.nextAttemptAt === undefined || e.nextAttemptAt <= Date.now()) continue;
      next = next === undefined ? e.nextAttemptAt : Math.min(next, e.nextAttemptAt);
    }
    if (next !== undefined) scheduleWake(next);
  }

  /** A blob was queued: send it when a slot is free (unless the queue is paused). */
  function wake(): void {
    if (!running) return;
    // Let the caller's answer go out first.
    setImmediate(pump);
  }

  // ---- derived files: local first, then the remote in the background ------
  const derivedQueue = new Map<string, { sha256: string; variant: string; contentType: string }>();
  const derivedTypes = new Map<string, string>();
  let derivedRunning: Promise<void> | undefined;

  function queueDerived(sha256: string, variant: string, contentType: string): void {
    derivedQueue.set(`${sha256}/${variant}`, { sha256, variant, contentType });
    if (running) setImmediate(pump);
  }

  /** The derived files a blob got while it waited in the outbox: queue their uploads. */
  async function queueLocalDerived(sha256: string): Promise<void> {
    let names: string[];
    try {
      names = await readdir(path.join(cacheRoot, 'derived', sha256));
    } catch {
      return;
    }
    for (const variant of names) {
      if (variant.startsWith('.')) continue;
      queueDerived(sha256, variant, derivedTypes.get(`${sha256}/${variant}`) ?? derivedContentType(variant));
    }
  }

  /** Upload queued derived files one at a time, behind blob uploads. Best effort: a failure is logged and dropped. */
  function runDerived(): Promise<void> {
    if (derivedRunning || derivedQueue.size === 0 || closing) return derivedRunning ?? Promise.resolve();
    derivedRunning = (async () => {
      while (derivedQueue.size > 0 && !closing && online) {
        if (readyEntries(false).length > 0 && running) break; // blob uploads first
        const [key, d] = derivedQueue.entries().next().value as [string, { sha256: string; variant: string; contentType: string }];
        derivedQueue.delete(key);
        if (queue.has(d.sha256)) continue; // queued again meanwhile: goes up after its blob
        try {
          const r = await cache.getDerived(d.sha256, d.variant);
          if (!r) continue;
          const chunks: Buffer[] = [];
          for await (const c of r) chunks.push(c as Buffer);
          await remote.putDerived(d.sha256, d.variant, Buffer.concat(chunks), d.contentType);
          // Not caching: the local copy was only kept until the remote had it.
          if (!index.has(d.sha256)) await rm(path.join(cacheRoot, 'derived', d.sha256, d.variant), { force: true });
        } catch (err) {
          log.warn({ sha256: d.sha256, variant: d.variant, err: safeBlobErrorText(err) }, 'blob cache: could not upload a derived file; kept locally');
        }
      }
    })().finally(() => {
      derivedRunning = undefined;
    });
    return derivedRunning;
  }

  // ---- status ------------------------------------------------------------
  async function failedCount(): Promise<number> {
    try {
      return (await readdir(failedDir)).filter((n) => !n.endsWith('.reason.txt') && !n.startsWith('.')).length;
    } catch {
      return 0;
    }
  }

  async function freeBytes(): Promise<number | null> {
    try {
      const n = await freeSpace(outboxRoot);
      return Number.isFinite(n) ? n : null;
    } catch {
      return null;
    }
  }

  async function computeStatus(): Promise<OutboxStatus> {
    let oldest: string | undefined;
    let stuck = 0;
    let stuckReason: { at: string; reason: string } | undefined;
    for (const e of queue.values()) {
      if (oldest === undefined || e.queuedAt < oldest) oldest = e.queuedAt;
      if (e.stuck) {
        stuck += 1;
        if (!stuckReason || e.queuedAt < stuckReason.at) stuckReason = { at: e.queuedAt, reason: e.stuck };
      }
    }
    const cutoff = Date.now() - SENT_WINDOW_MS;
    while (sent.length > 0 && (sent[0] ?? 0) < cutoff) sent.shift();
    const free = await freeBytes();
    return {
      pending: queue.size,
      bytes: queuedBytes,
      oldest,
      failed: await failedCount(),
      last_error: online ? undefined : lastError,
      next_attempt: pausedUntil !== undefined ? new Date(pausedUntil).toISOString() : undefined,
      online,
      in_flight: uploads.size,
      stuck,
      ...(stuckReason ? { stuck_reason: stuckReason.reason } : {}),
      sent_last_10_min: sent.length,
      ...(free !== null ? { free_bytes: free } : {}),
    };
  }

  async function settleWithin(promises: Array<Promise<unknown>>, ms: number): Promise<boolean> {
    if (promises.length === 0) return true;
    let t: NodeJS.Timeout | undefined;
    let done = false;
    await Promise.race([
      Promise.allSettled(promises).then(() => {
        done = true;
      }),
      new Promise<void>((r) => (t = setTimeout(r, ms))),
    ]);
    if (t) clearTimeout(t);
    return done;
  }

  await loadIndex();
  await sweepStartup();
  await loadQueue();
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
    uploadMode: mode,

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
      // A byte range (a video seek, a pdf.js page) must not wait for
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
          if (!queue.has(ref.sha256)) queueSet(entryFromMeta(queuedCopy, await readMeta(ref.sha256)));
          return 'existed';
        }
        const contentType = putOpts?.contentType ?? 'application/octet-stream';
        const meta: OutboxMeta = { contentType, queuedAt: new Date(now()).toISOString() };
        const cachedCopy = await cacheHit(ref.sha256);
        if (cachedCopy && cachedCopy.size === ref.size) {
          if (mode === 'background') {
            // No round trip on the request path: re-queue the cache copy; the drainer checks the remote.
            await writeMeta(ref.sha256, meta);
            let requeued = false;
            try {
              requeued = await requeueFromCache(ref);
            } finally {
              if (!requeued) await rm(metaPath(ref.sha256), { force: true }).catch(() => undefined);
            }
            if (requeued) {
              data.destroy();
              queueSet({ sha256: ref.sha256, size: ref.size, contentType, queuedAt: meta.queuedAt, attempts: 0 });
              wake();
              return 'existed';
            }
          } else {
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
        }
        // 1. Meta first (so the drainer never sees the blob without it), then the blob, verified and fsynced.
        await writeMeta(ref.sha256, meta);
        try {
          await outbox.put(ref, data);
        } catch (err) {
          await rm(metaPath(ref.sha256), { force: true }).catch(() => undefined);
          throw err;
        }
        queueSet({ sha256: ref.sha256, size: ref.size, contentType, queuedAt: meta.queuedAt, attempts: 0 });
        if (mode === 'background') {
          wake();
          return 'stored';
        }
        // 2. sync: upload from the file, unless an outage is known and a retry is already scheduled.
        if (!online && pausedUntil !== undefined) return 'stored';
        const outcome = await upload(ref, contentType);
        if (outcome.kind === 'done') {
          resetPause();
          return outcome.result;
        }
        if (outcome.kind === 'integrity') {
          // The bytes we just verified no longer read back correctly (local disk): don't keep them.
          await dropQueued(ref.sha256);
          throw outcome.error;
        }
        // failed / aborted: it is safely queued; the drainer uploads it.
        if (outcome.kind === 'failed') await recordFailure(ref.sha256, outcome.error);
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
      deleting.add(sha256);
      try {
        // Let an upload or fill of this blob finish first, so it can't bring the blob back afterwards.
        await uploads.get(sha256)?.catch(() => undefined);
        await sending.get(sha256)?.catch(() => undefined);
        await fills.get(sha256)?.catch(() => undefined);
        await viaRemote(() => remote.delete(sha256));
        await cache.delete(sha256);
        indexDrop(sha256);
        await dropQueued(sha256);
        await removeFailedCopy(sha256);
        for (const k of [...derivedQueue.keys()]) if (k.startsWith(`${sha256}/`)) derivedQueue.delete(k);
      } finally {
        deleting.delete(sha256);
      }
    },

    async signedUrl(sha256, o) {
      assertSha256(sha256);
      // Not uploaded yet: only this machine has it, so it must be served locally.
      if (await outbox.stat(sha256)) return null;
      // Presigning is a local computation, not a sign of reachability.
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
      // Still waiting in the outbox: the remote can't have derived files of it yet.
      if (queue.has(sha256)) return null;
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
      const pending = queue.has(sha256);
      if (pending || (caching && index.has(sha256))) {
        // Local first; the remote gets it in the background (after its blob, when that is still queued).
        await cache.putDerived(sha256, variant, data, contentType);
        derivedTypes.set(`${sha256}/${variant}`, contentType);
        if (!queue.has(sha256)) queueDerived(sha256, variant, contentType);
        return;
      }
      await viaRemote(() => remote.putDerived(sha256, variant, data, contentType));
    },

    async outboxStatus() {
      if (statusCache && now() - statusCache.at < statusTtlMs) return statusCache.value;
      const value = computeStatus();
      statusCache = { at: now(), value };
      value.catch(() => invalidateStatus());
      return value;
    },

    queueSnapshot() {
      return [...queue.values()]
        .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt))
        .map((e) => ({
          sha256: e.sha256,
          size: e.size,
          since: e.queuedAt,
          state: uploads.has(e.sha256) ? ('sending' as const) : e.stuck ? ('stuck' as const) : ('waiting' as const),
          attempts: e.attempts,
          ...(e.stuck || e.lastError ? { last_error: e.stuck ?? e.lastError } : {}),
          ...(e.nextAttemptAt !== undefined && e.nextAttemptAt > Date.now() ? { next_attempt: new Date(e.nextAttemptAt).toISOString() } : {}),
        }));
    },

    isQueued(sha256) {
      return isSha256(sha256) && queue.has(sha256);
    },

    freeBytes,

    start() {
      if (running || closing) return;
      running = true;
      setImmediate(pump);
    },

    async stop() {
      running = false;
      if (wakeTimer) clearTimeout(wakeTimer);
      wakeTimer = undefined;
      wakeAt = undefined;
      if (pauseTimer) clearTimeout(pauseTimer);
      pauseTimer = undefined;
      pausedUntil = undefined;
      // Let the sends in progress finish (bounded), then abort the rest: they resume on the next start.
      if (!(await settleWithin([...uploads.values(), ...sending.values()], stopWaitMs))) {
        for (const c of controllers.values()) c.abort();
        await settleWithin([...uploads.values(), ...sending.values()], ABORT_SETTLE_MS);
      }
    },

    async close() {
      closing = true;
      await store.stop();
      await settleWithin([...uploads.values(), ...fills.values(), ...(derivedRunning ? [derivedRunning] : [])], CLOSE_WAIT_MS);
      await writeIndex().catch((err: unknown) => log.warn({ err: errMessage(err) }, 'blob cache: could not write the index'));
    },

    async drainNow() {
      // Every queued blob once, ignoring backoff and pause, N at a time; then the derived files.
      await Promise.allSettled([...sending.values(), ...uploads.values()]);
      const todo = readyEntries(true);
      const workers = Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
        for (let e = todo.shift(); e; e = todo.shift()) {
          if (!queue.has(e.sha256)) continue;
          await sendOne(e);
        }
      });
      await Promise.all(workers);
      if (online) await runDerived();
      invalidateStatus();
    },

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
