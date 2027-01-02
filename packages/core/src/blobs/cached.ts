import { randomBytes } from 'node:crypto';
import { link as fsLink, mkdir, open, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { realpathDeep } from '../backup/repo-facts.js';
import { BlobError, BlobIntegrityError, BlobNotFoundError, BlobUnavailableError, isPermanentRefusal, safeBlobErrorText } from './errors.js';
import { assertSha256, blobKey, isSha256 } from './keys.js';
import { createLocalBlobStore } from './local.js';
import { sha256File, verifyingStream } from './streams.js';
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
 *   never touch the remote until the blob itself is there. The intent to send
 *   each one is a small marker file (`blob-outbox/derived-pending/`), so a
 *   restart or an outage never forgets it; the local copy is kept (never
 *   evicted) until the remote has it.
 * - The queue is kept in memory for dispatch and status, and merged with the
 *   outbox folder every `rescanMs` (another writer, such as a script sharing
 *   the state folder or the store replaced by a settings change, may have
 *   queued files meanwhile).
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
  /** Blobs being sent right now (stuck ones being retried are counted under `stuck`). */
  in_flight: number;
  /** Queued blobs the remote refused for good or that failed many times in a row (still queued and retried). */
  stuck: number;
  /** Queued blobs (not stuck, not being sent) backing off after a failed send. */
  retrying: number;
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
  /** Free bytes on a folder's volume (tests stub it). 0, negative or non-finite means "unknown". */
  freeSpace?: ((dir: string) => Promise<number>) | undefined;
  /** How often the running drainer merges the outbox folder into its queue (default 60 s). */
  rescanMs?: number | undefined;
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
  /**
   * Merge the folders into the in-memory state: outbox entries another writer
   * queued (never drops one that is still there), and with `cache` the cache
   * index too (another instance may have filled or evicted meanwhile).
   */
  rescan(o?: { cache?: boolean }): Promise<void>;
  /** True when this machine already holds these bytes (outbox or cache): storing them again needs no new space. */
  holdsLocally(sha256: string, size: number): Promise<boolean>;
  /** Read a blob without filling the read cache (outbox copy, else the remote), for `blobs:audit --verify`. */
  getUncached(sha256: string): Promise<Readable>;
  /** The last known reachability of the remote (no network call). */
  reachable(): boolean;
}

const INDEX_FILE = 'cache-index.json';
const META_DIR = 'meta';
const FAILED_DIR = 'failed';
const DERIVED_PENDING_DIR = 'derived-pending';
/** Temp and orphan meta files younger than this may belong to a write in progress (another instance): the startup sweep leaves them. */
const STALE_META_MS = 24 * 60 * 60 * 1000;
/** A permanent refusal must repeat this often in a row before the blob counts as stuck (one odd answer is not enough). */
const PERMANENT_CONFIRMATIONS = 2;
/** Most send times kept for the 10-minute rate. */
const SENT_HISTORY_MAX = 100_000;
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
  /** Failed permanent refusals in a row (stuck only once confirmed). */
  refusals?: number | undefined;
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
  // FUSE, SMB, NFS and virtiofs mounts (Unraid user shares among them) may answer zeros: unknown, not full.
  if (Number(s.blocks) === 0) return Number.NaN;
  return Number(s.bavail) * Number(s.bsize);
}

/** Write a small file durably: temp, fsync, rename, fsync the folder. */
async function writeFileDurably(file: string, body: string): Promise<void> {
  const tmp = `${file}.tmp-${tmpSuffix()}`;
  try {
    const fh = await open(tmp, 'wx');
    try {
      await fh.writeFile(body);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
  try {
    const dh = await open(path.dirname(file), 'r');
    try {
      await dh.sync();
    } finally {
      await dh.close();
    }
  } catch {
    // Not every platform allows fsync on a directory; best effort.
  }
}

export async function createCachedBlobStore(remote: BlobStore, opts: CachedBlobStoreOptions): Promise<CachedBlobStore> {
  const log = opts.logger ?? noopLogger;
  const now = opts.now ?? Date.now;
  const backoff = opts.backoff ?? { initialMs: 1000, maxMs: 5 * 60 * 1000 };
  const flushMs = opts.indexFlushMs ?? 2000;
  const statusTtlMs = opts.statusTtlMs ?? 2000;
  const mode = opts.uploadMode ?? 'sync';
  const concurrency = Number.isFinite(opts.uploadConcurrency) ? Math.max(1, Math.min(16, Math.floor(opts.uploadConcurrency ?? 1))) : 1;
  const rescanMs = opts.rescanMs ?? 60_000;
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
  const derivedPendingDir = path.join(outboxRoot, DERIVED_PENDING_DIR);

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
    // The remote answered again: stop waiting out the pause (and send derived files that waited for it).
    if (pausedUntil !== undefined) resume();
    else if (running) setImmediate(pump);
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
  /** Changed since the last write (a store that changed nothing doesn't overwrite another instance's newer index on close). */
  let indexDirty = false;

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

  /**
   * Remove temp files a crash left (index, meta) and meta files whose blob is
   * gone. Only old ones: another instance on the same folders (the store a
   * settings change is replacing, a script) may be writing right now, and its
   * meta file exists before its blob does.
   */
  async function sweepStartup(): Promise<void> {
    const stale = async (p: string): Promise<boolean> => {
      const s = await stat(p).catch(() => null);
      return s !== null && Date.now() - s.mtimeMs > STALE_META_MS;
    };
    for (const name of await readdir(cacheRoot).catch(() => [] as string[])) {
      const p = path.join(cacheRoot, name);
      if (name.startsWith('.tmp-index-') && (await stale(p))) await rm(p, { force: true });
    }
    for (const name of await readdir(metaDir).catch(() => [] as string[])) {
      const p = path.join(metaDir, name);
      if (!(await stale(p))) continue;
      if (name.includes('.tmp-')) await rm(p, { force: true });
      else if (name.endsWith('.json') && isSha256(name.slice(0, -5)) && !(await outbox.stat(name.slice(0, -5)).catch(() => null))) await rm(p, { force: true });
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
        indexDirty = false;
      });
    return indexWrites;
  }

  function scheduleFlush(): void {
    indexDirty = true;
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
    // Derived files the remote doesn't have yet stay, with their blob, until they are sent.
    const derivedWaiting = new Set([...derivedPending.values()].map((d) => d.sha256));
    for (const [sha256] of byAge) {
      if (cachedBytes <= target) break;
      if (sha256 === keep || fills.has(sha256) || queue.has(sha256) || derivedWaiting.has(sha256)) continue;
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
  /**
   * Every blob in the outbox, as the drainer sees it: loaded from the folder at
   * start, merged with it every `rescanMs`. Kept in send order (oldest first):
   * a Map iterates in insertion order and `queueSet` on a present key keeps its
   * place, so dispatch never sorts.
   */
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

  /** Entries for outbox listings, their meta files read a few at a time. */
  async function entriesFor(listed: Array<BlobRef & { modified?: string | undefined }>): Promise<QueueEntry[]> {
    const out: QueueEntry[] = [];
    for (let i = 0; i < listed.length; i += 32) {
      const chunk = listed.slice(i, i + 32);
      out.push(...(await Promise.all(chunk.map(async (b) => entryFromMeta(b, await readMeta(b.sha256))))));
    }
    return out;
  }

  /** Build the queue from the outbox folder, oldest first (at start, before anything else touches it). */
  async function loadQueue(): Promise<void> {
    const listed: BlobListing[] = [];
    for await (const b of outbox.list()) listed.push(b);
    const entries = await entriesFor(listed);
    entries.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
    for (const e of entries) queueSet(e);
  }

  let rescanning: Promise<void> | undefined;

  /**
   * Merge the outbox folder into the queue: add what another writer queued,
   * drop what is really gone. Never clears and rebuilds (an entry a put adds
   * while the folder is being listed would be lost); a listed-but-missing
   * entry is checked on its own before it is dropped.
   */
  function rescanQueue(): Promise<void> {
    rescanning ??= (async () => {
      const listed: BlobListing[] = [];
      const seen = new Set<string>();
      for await (const b of outbox.list()) {
        seen.add(b.sha256);
        if (!queue.has(b.sha256) && !deleting.has(b.sha256)) listed.push(b);
      }
      let added = 0;
      for (const e of await entriesFor(listed)) {
        if (queue.has(e.sha256) || deleting.has(e.sha256)) continue;
        if (!(await outbox.stat(e.sha256).catch(() => null))) continue; // sent and moved meanwhile
        queueSet(e);
        added += 1;
      }
      for (const sha of [...queue.keys()]) {
        if (seen.has(sha) || uploads.has(sha) || sending.has(sha)) continue;
        if (await outbox.stat(sha).catch(() => true)) continue; // queued after the listing passed it (or unreadable): keep
        queueDrop(sha);
      }
      if (added > 0) {
        log.warn({ blobs: added }, 'blob outbox: found queued files this process did not know about; sending them');
        wake();
      }
    })().finally(() => (rescanning = undefined));
    return rescanning;
  }

  /** Merge the cache folder into the index: files another instance added (kept with their access time), entries whose file is gone (dropped). */
  async function rescanCache(): Promise<void> {
    const present = new Set<string>();
    for await (const b of cache.list()) {
      present.add(b.sha256);
      const e = index.get(b.sha256);
      if (e && e.size === b.size) continue;
      indexAdd(b);
    }
    for (const sha of [...index.keys()]) if (!present.has(sha) && !fills.has(sha)) indexDrop(sha);
    scheduleFlush();
  }

  async function readMeta(sha256: string): Promise<OutboxMeta | null> {
    try {
      return parseMeta(await readFile(metaPath(sha256), 'utf8'));
    } catch {
      return null;
    }
  }

  /** Durable (fsynced with its folder): a crash must not leave the blob without its content type and retry state. */
  async function writeMeta(sha256: string, meta: OutboxMeta): Promise<void> {
    await mkdir(metaDir, { recursive: true });
    await writeFileDurably(metaPath(sha256), JSON.stringify(meta));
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

  /** The remote has the blob now: forget the queue entry and send its derived files. */
  async function finishSent(ref: BlobRef): Promise<void> {
    await rm(metaPath(ref.sha256), { force: true });
    await removeFailedCopy(ref.sha256);
    queueDrop(ref.sha256);
    noteSent();
    if (running) setImmediate(pump); // its derived files (drawn while it waited) can go up now
  }

  function noteSent(): void {
    const t = Date.now();
    sent.push(t);
    const cutoff = t - SENT_WINDOW_MS;
    let drop = 0;
    while (drop < sent.length && (sent[drop] ?? 0) < cutoff) drop += 1;
    if (sent.length - drop > SENT_HISTORY_MAX) drop = sent.length - SENT_HISTORY_MAX;
    if (drop > 0) sent.splice(0, drop);
  }

  /**
   * After a successful upload: move the outbox file into the cache (or drop it
   * when not caching). `verified`: the send read every byte through the
   * verifying stream. When the remote answered "already there" without reading
   * the body, the local copy is checked before it becomes the cache copy; a
   * damaged one is dropped (the remote has good bytes), together with a cache
   * copy of the same name.
   *
   * The outbox copy replaces a cache copy of the same name (after a re-queue
   * from the cache both are one file: the rename is then a no-op and only the
   * outbox name goes).
   */
  async function promote(ref: BlobRef, verified: boolean): Promise<void> {
    const from = path.join(outboxRoot, blobKey(ref.sha256));
    if (caching) {
      let good = verified;
      if (!good) {
        const got = await sha256File(from).catch((err: unknown) => {
          if (errCode(err) === 'ENOENT') throw new BlobNotFoundError(ref.sha256);
          throw err;
        });
        good = got.sha256 === ref.sha256 && got.size === ref.size;
      }
      if (!good) {
        log.warn({ sha256: ref.sha256 }, 'blob outbox: file storage already had this blob, but the local copy no longer matches its checksum; dropped the local copy');
        await outbox.delete(ref.sha256);
        await cache.delete(ref.sha256);
        indexDrop(ref.sha256);
      } else {
        const to = path.join(cacheRoot, blobKey(ref.sha256));
        await mkdir(path.dirname(to), { recursive: true });
        try {
          await rename(from, to);
          // A rename between two links of one file does nothing: make sure the outbox name is gone.
          await rm(from, { force: true });
        } catch (err) {
          if (errCode(err) !== 'EXDEV') throw err;
          // Different filesystems: copy with verification, then drop the outbox copy.
          await cache.put(ref, await outbox.get(ref.sha256));
          await outbox.delete(ref.sha256);
        }
        indexAdd(ref);
      }
    } else {
      await outbox.delete(ref.sha256);
    }
    await finishSent(ref);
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
   * Put a cached blob back in the outbox without asking the remote: hard-link
   * the cache copy into the outbox, after checking its sha256 (reading a local
   * file, no round trip). The drainer then checks whether the remote still has
   * it (the S3 driver's HEAD) and uploads it if not. False when the caller must
   * stream its own bytes instead: the cache copy vanished (evicted), can't be
   * linked (another filesystem, link limits, permissions), or no longer
   * matches its checksum. A damaged cache copy is removed from the cache and
   * its index, so the caller's good bytes take its place.
   */
  async function requeueFromCache(ref: BlobRef): Promise<boolean> {
    const dest = path.join(outboxRoot, blobKey(ref.sha256));
    const dir = path.dirname(dest);
    await mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `.tmp-${tmpSuffix()}`);
    try {
      await linkFile(path.join(cacheRoot, blobKey(ref.sha256)), tmp);
    } catch (err) {
      if (errCode(err) !== 'ENOENT') log.info?.({ sha256: ref.sha256, code: errCode(err) }, 'blob outbox: could not link the cache copy; storing the uploaded bytes instead');
      await rm(tmp, { force: true }).catch(() => undefined);
      return false;
    }
    try {
      // The linked name is the cache file itself: what is checked is what gets queued.
      const got = await sha256File(tmp);
      if (got.sha256 !== ref.sha256 || got.size !== ref.size) {
        log.warn({ sha256: ref.sha256 }, 'blob cache: the cached copy no longer matches its checksum; removed it, storing the uploaded bytes instead');
        await cache.delete(ref.sha256).catch(() => undefined);
        indexDrop(ref.sha256);
        return false;
      }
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
          if (running) setImmediate(pump); // its derived files no longer wait for it
          return { kind: 'done', result: 'existed' };
        }
        return { kind: 'failed', error: err };
      }
      // Verify the bytes as they are read for sending: a damaged outbox copy fails before it ends.
      const body = verifyingStream(ref.sha256, ref.size);
      // Every byte went through the check (an "already there" answer may read none).
      let verified = false;
      body.once('end', () => (verified = true));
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
        await promote(ref, verified);
      } catch (err) {
        if (err instanceof BlobNotFoundError) {
          await finishSent(ref); // moved or removed meanwhile; the remote has it
          return { kind: 'done', result };
        }
        // The cache can't take it (cache volume full, permissions): the remote has it, so just drop the outbox copy.
        try {
          await outbox.delete(ref.sha256);
          await finishSent(ref);
          log.warn({ sha256: ref.sha256, err: safeBlobErrorText(err) }, 'blob outbox: uploaded, but could not move the file into the cache; removed the local copy (file storage has it)');
        } catch (dropErr) {
          // Not even that: keep it queued, back off, and say so (the next attempt is an "already there" upload).
          await recordFinishFailure(ref.sha256, dropErr);
        }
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

  /** Uploaded, but the outbox copy could not be moved or removed: back off like a failed send, and surface it when it keeps failing. */
  async function recordFinishFailure(sha256: string, error: unknown): Promise<void> {
    const e = queue.get(sha256);
    if (!e) return;
    const text = `uploaded, but the local copy could not be moved or removed: ${safeBlobErrorText(error)}`;
    e.attempts += 1;
    e.lastError = text;
    if (e.attempts >= STUCK_AFTER_FAILURES) e.stuck = text;
    e.nextAttemptAt = Date.now() + (e.stuck ? jitter(backoff.maxMs) : blobDelay(e.attempts));
    invalidateStatus();
    await writeMeta(sha256, metaOf(e)).catch(() => undefined);
    if (e.attempts === STUCK_AFTER_FAILURES) log.error({ sha256, attempts: e.attempts, err: text }, 'blob outbox: an upload is stuck; kept queued and retried every few minutes');
    else log.warn({ sha256, attempts: e.attempts, err: text }, 'blob outbox: will retry');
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
    const wasStuck = e.stuck !== undefined;
    e.attempts += 1;
    e.lastError = text;
    e.refusals = permanent ? (e.refusals ?? 0) + 1 : 0;
    if (permanent && e.refusals >= PERMANENT_CONFIRMATIONS) e.stuck = `refused by file storage: ${text}`;
    else if (e.attempts >= STUCK_AFTER_FAILURES) e.stuck = `failed ${e.attempts} times in a row: ${text}`;
    e.nextAttemptAt = Date.now() + (e.stuck ? jitter(backoff.maxMs) : blobDelay(e.attempts));
    invalidateStatus();
    await writeMeta(sha256, metaOf(e)).catch((err: unknown) => log.warn({ sha256, err: errMessage(err) }, 'blob outbox: could not save the retry state'));
    if (e.stuck && !wasStuck) {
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
  let rescanTimer: NodeJS.Timeout | undefined;
  /** Sends started by the drainer (by sha). */
  const sending = new Map<string, Promise<void>>();

  /** Sends in progress: the drainer's and callers' (sync mode), each blob once. */
  function inFlight(): number {
    let n = sending.size;
    for (const sha of uploads.keys()) if (!sending.has(sha)) n += 1;
    return n;
  }

  /**
   * When an entry is due. A wall clock stepped back (an NTP fix on a box that
   * booted with a wrong time) would otherwise push every backoff out by the
   * size of the jump: nothing waits longer than the cap from now.
   */
  function dueAt(e: { nextAttemptAt?: number | undefined }, t: number): number | undefined {
    if (e.nextAttemptAt !== undefined && e.nextAttemptAt > t + backoff.maxMs) e.nextAttemptAt = t + backoff.maxMs;
    return e.nextAttemptAt;
  }

  const busy = (sha: string): boolean => sending.has(sha) || uploads.has(sha) || deleting.has(sha);

  /** Entries the drainer may send now, oldest first, stuck ones after the rest; at most `limit`. `ignoreBackoff` for a manual pass. */
  function readyEntries(ignoreBackoff: boolean, limit = Number.POSITIVE_INFINITY): QueueEntry[] {
    const t = Date.now();
    const out: QueueEntry[] = [];
    const stuck: QueueEntry[] = [];
    for (const e of queue.values()) {
      if (out.length >= limit) break;
      if (busy(e.sha256)) continue;
      const due = dueAt(e, t);
      if (!ignoreBackoff && due !== undefined && due > t) continue;
      if (e.stuck) {
        if (stuck.length < limit) stuck.push(e);
      } else out.push(e);
    }
    for (const e of stuck) {
      if (out.length >= limit) break;
      out.push(e);
    }
    return out;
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
        await rescanQueue().catch((rescanErr: unknown) => log.error({ err: safeBlobErrorText(rescanErr) }, 'blob outbox: could not re-read the upload queue'));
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

  /** The next time a waiting blob or derived file is due (none: undefined). */
  function nextDue(): number | undefined {
    const t = Date.now();
    let next: number | undefined;
    for (const e of queue.values()) {
      if (busy(e.sha256)) continue;
      const due = dueAt(e, t);
      if (due === undefined || due <= t) continue;
      next = next === undefined ? due : Math.min(next, due);
    }
    for (const d of derivedPending.values()) {
      const due = dueAt(d, t);
      if (due === undefined || due <= t || queue.has(d.sha256)) continue;
      next = next === undefined ? due : Math.min(next, due);
    }
    return next;
  }

  /** Start sends up to the concurrency limit; then derived uploads; then sleep until the next blob is due. */
  function pump(): void {
    if (!running || closing || pausedUntil !== undefined) return;
    const free = concurrency - inFlight();
    if (free <= 0) return; // a finishing send pumps again
    const ready = readyEntries(false, free);
    for (const e of ready) void sendOne(e);
    if (inFlight() === 0) void runDerived();
    // Slots left over: nothing else is due now, so sleep until something is.
    if (ready.length < free) {
      const next = nextDue();
      if (next !== undefined) scheduleWake(next);
    }
  }

  /** A blob was queued: send it when a slot is free (unless the queue is paused). */
  function wake(): void {
    if (!running) return;
    // Let the caller's answer go out first.
    setImmediate(pump);
  }

  function scheduleRescan(): void {
    if (rescanTimer || rescanMs <= 0) return;
    rescanTimer = setInterval(() => {
      if (!running || closing) return;
      rescanQueue().catch((err: unknown) => log.warn({ err: safeBlobErrorText(err) }, 'blob outbox: could not re-read the upload queue'));
      loadDerivedPending().catch(() => undefined);
    }, rescanMs);
    rescanTimer.unref();
  }

  // ---- derived files: local first, then the remote in the background ------
  interface DerivedPending {
    sha256: string;
    variant: string;
    contentType: string;
    failures: number;
    nextAttemptAt?: number | undefined;
  }
  /** Derived files the remote doesn't have yet (mirrors the marker files in `derived-pending/`). */
  const derivedPending = new Map<string, DerivedPending>();
  let derivedRunning: Promise<void> | undefined;
  const derivedMarker = (sha256: string, variant: string): string => path.join(derivedPendingDir, sha256, variant);
  const safeVariant = (variant: string): boolean => variant.length > 0 && !variant.startsWith('.') && !/[\\/]/.test(variant) && variant !== '..';

  /** Remember (durably) that a derived file still has to go to the remote. */
  async function markDerived(sha256: string, variant: string, contentType: string): Promise<void> {
    const key = `${sha256}/${variant}`;
    if (!safeVariant(variant)) return;
    await mkdir(path.join(derivedPendingDir, sha256), { recursive: true });
    await writeFileDurably(derivedMarker(sha256, variant), contentType);
    derivedPending.set(key, { sha256, variant, contentType, failures: 0 });
    if (running) setImmediate(pump);
  }

  async function unmarkDerived(sha256: string, variant: string): Promise<void> {
    derivedPending.delete(`${sha256}/${variant}`);
    await rm(derivedMarker(sha256, variant), { force: true });
    await rm(path.join(derivedPendingDir, sha256)).catch(() => undefined); // only when empty
  }

  async function unmarkAllDerived(sha256: string): Promise<void> {
    for (const k of [...derivedPending.keys()]) if (k.startsWith(`${sha256}/`)) derivedPending.delete(k);
    await rm(path.join(derivedPendingDir, sha256), { recursive: true, force: true });
  }

  /** Read the marker files (at start, and with every rescan: another writer may have added some). */
  async function loadDerivedPending(): Promise<void> {
    for (const sha256 of await readdir(derivedPendingDir).catch(() => [] as string[])) {
      if (!isSha256(sha256)) continue;
      for (const variant of await readdir(path.join(derivedPendingDir, sha256)).catch(() => [] as string[])) {
        if (!safeVariant(variant) || variant.includes('.tmp-')) continue;
        const key = `${sha256}/${variant}`;
        if (derivedPending.has(key)) continue;
        const contentType = (await readFile(derivedMarker(sha256, variant), 'utf8').catch(() => '')).trim() || derivedContentType(variant);
        derivedPending.set(key, { sha256, variant, contentType: contentType.slice(0, 200), failures: 0 });
      }
    }
  }

  /** The next derived file that may go up now: its blob is on the remote, and it is not backing off. */
  function nextDerived(): DerivedPending | undefined {
    const t = Date.now();
    for (const d of derivedPending.values()) {
      if (queue.has(d.sha256) || deleting.has(d.sha256)) continue;
      const due = dueAt(d, t);
      if (due !== undefined && due > t) continue;
      return d;
    }
    return undefined;
  }

  /** Upload waiting derived files one at a time, behind blob uploads. A failure backs that file off and is retried. */
  function runDerived(): Promise<void> {
    if (derivedRunning || derivedPending.size === 0 || closing) return derivedRunning ?? Promise.resolve();
    derivedRunning = (async () => {
      // Not gated on `online`: each file backs off on its own, and a success is what brings the store back online.
      while (!closing) {
        if (running && readyEntries(false, 1).length > 0) break; // blob uploads first
        const d = nextDerived();
        if (!d) break;
        try {
          const r = await cache.getDerived(d.sha256, d.variant);
          if (!r) {
            await unmarkDerived(d.sha256, d.variant); // gone locally: nothing to send
            continue;
          }
          const chunks: Buffer[] = [];
          for await (const c of r) chunks.push(c as Buffer);
          // A failed derived upload never marks the store offline (best effort, retried); a success shows it is reachable.
          await remote.putDerived(d.sha256, d.variant, Buffer.concat(chunks), d.contentType);
          setOnline();
          await unmarkDerived(d.sha256, d.variant);
          // Not caching this blob: the local copy was only kept until the remote had it.
          if (!index.has(d.sha256)) await rm(path.join(cacheRoot, 'derived', d.sha256, d.variant), { force: true });
        } catch (err) {
          d.failures += 1;
          d.nextAttemptAt = Date.now() + blobDelay(d.failures);
          log.warn({ sha256: d.sha256, variant: d.variant, err: safeBlobErrorText(err) }, 'blob cache: could not upload a derived file; kept locally, will retry');
        }
      }
    })().finally(() => {
      derivedRunning = undefined;
      if (running && !closing) {
        const next = nextDue();
        if (next !== undefined) scheduleWake(next);
      }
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
      // Zero or nonsense: some network and FUSE filesystems can't tell. Unknown, never "full"
      // (a write that really runs out of space still fails with ENOSPC and is answered as such).
      return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
      return null;
    }
  }

  async function computeStatus(): Promise<OutboxStatus> {
    let oldest: string | undefined;
    let stuck = 0;
    let sendingNow = 0;
    let retrying = 0;
    let stuckReason: { at: string; reason: string } | undefined;
    for (const e of queue.values()) {
      if (oldest === undefined || e.queuedAt < oldest) oldest = e.queuedAt;
      if (e.stuck) {
        stuck += 1;
        if (!stuckReason || e.queuedAt < stuckReason.at) stuckReason = { at: e.queuedAt, reason: e.stuck };
      } else if (uploads.has(e.sha256)) sendingNow += 1;
      else if (e.attempts > 0) retrying += 1;
    }
    const cutoff = Date.now() - SENT_WINDOW_MS;
    let drop = 0;
    while (drop < sent.length && (sent[drop] ?? 0) < cutoff) drop += 1;
    if (drop > 0) sent.splice(0, drop);
    const free = await freeBytes();
    return {
      pending: queue.size,
      bytes: queuedBytes,
      oldest,
      failed: await failedCount(),
      last_error: online ? undefined : lastError,
      next_attempt: pausedUntil !== undefined ? new Date(pausedUntil).toISOString() : undefined,
      online,
      in_flight: sendingNow,
      stuck,
      retrying,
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
  await loadDerivedPending();
  if (!caching && index.size > 0) {
    // Caching switched off: the old cache is just disk space now (derived files still to be sent stay).
    const derivedWaiting = new Set([...derivedPending.values()].map((d) => d.sha256));
    for (const sha256 of [...index.keys()]) {
      if (derivedWaiting.has(sha256)) continue;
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
          if (!queue.has(ref.sha256)) {
            queueSet(entryFromMeta(queuedCopy, await readMeta(ref.sha256)));
            wake();
          }
          return 'existed';
        }
        if (queuedCopy) {
          // A damaged copy of the same name: stop a send of it first, so its failure can't set aside the good bytes written now.
          controllers.get(ref.sha256)?.abort();
          await uploads.get(ref.sha256)?.catch(() => undefined);
        } else if (uploads.has(ref.sha256)) {
          // Sent, and being moved into the cache right now (local work): let that finish, so it can't drop the entry queued here.
          await uploads.get(ref.sha256)?.catch(() => undefined);
        }
        const contentType = putOpts?.contentType ?? 'application/octet-stream';
        const meta: OutboxMeta = { contentType, queuedAt: new Date(now()).toISOString() };
        const cachedCopy = await cacheHit(ref.sha256);
        if (cachedCopy && cachedCopy.size === ref.size && mode === 'sync') {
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
        // 1. Meta first (so the drainer never sees the blob without it), then the blob, verified and fsynced.
        await writeMeta(ref.sha256, meta);
        if (cachedCopy && cachedCopy.size === ref.size && mode === 'background') {
          // No round trip on the request path: re-queue the (checked) cache copy; the drainer asks the remote.
          let requeued = false;
          try {
            requeued = await requeueFromCache(ref);
          } catch (err) {
            await rm(metaPath(ref.sha256), { force: true }).catch(() => undefined);
            throw err;
          }
          if (requeued) {
            data.destroy();
            queueSet({ sha256: ref.sha256, size: ref.size, contentType, queuedAt: meta.queuedAt, attempts: 0 });
            wake();
            return 'existed';
          }
          // Otherwise store the caller's bytes (below).
        }
        try {
          await outbox.put(ref, data);
        } catch (err) {
          await rm(metaPath(ref.sha256), { force: true }).catch(() => undefined);
          throw err;
        }
        queueSet({ sha256: ref.sha256, size: ref.size, contentType, queuedAt: meta.queuedAt, attempts: 0 });
        if (mode === 'background') {
          wake();
          // This machine had the bytes already (a cache copy that couldn't be linked or was damaged).
          return cachedCopy && cachedCopy.size === ref.size ? 'existed' : 'stored';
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
        await unmarkAllDerived(sha256);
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
        // The marker is what remembers it across restarts and outages.
        await cache.putDerived(sha256, variant, data, contentType);
        await markDerived(sha256, variant, contentType);
        // A script (sync mode) sends a stored blob's derived file at once, as before; a failure leaves it marked for later.
        if (!pending && mode === 'sync') {
          try {
            await viaRemote(() => remote.putDerived(sha256, variant, data, contentType));
            await unmarkDerived(sha256, variant);
          } catch (err) {
            log.warn({ sha256, variant, err: safeBlobErrorText(err) }, 'blob cache: could not upload a derived file; kept locally, will retry');
          }
        }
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
        .map((e) => ({
          sha256: e.sha256,
          size: e.size,
          since: e.queuedAt,
          // Stuck stays stuck while it is retried (the status counts it there too).
          state: e.stuck ? ('stuck' as const) : uploads.has(e.sha256) ? ('sending' as const) : ('waiting' as const),
          attempts: e.attempts,
          ...(e.stuck || e.lastError ? { last_error: e.stuck ?? e.lastError } : {}),
          ...(e.nextAttemptAt !== undefined && e.nextAttemptAt > Date.now() ? { next_attempt: new Date(e.nextAttemptAt).toISOString() } : {}),
        }));
    },

    isQueued(sha256) {
      return isSha256(sha256) && queue.has(sha256);
    },

    freeBytes,

    async rescan(o) {
      if (o?.cache && caching) await rescanCache();
      await rescanQueue();
      await loadDerivedPending();
      wake();
    },

    async holdsLocally(sha256, size) {
      if (!isSha256(sha256)) return false;
      if ((await outbox.stat(sha256).catch(() => null))?.size === size) return true;
      return caching && index.get(sha256)?.size === size;
    },

    start() {
      if (running || closing) return;
      running = true;
      scheduleRescan();
      setImmediate(pump);
    },

    async stop() {
      running = false;
      if (rescanTimer) clearInterval(rescanTimer);
      rescanTimer = undefined;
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
      await settleWithin([...uploads.values(), ...fills.values(), ...(derivedRunning ? [derivedRunning] : []), ...(rescanning ? [rescanning] : [])], CLOSE_WAIT_MS);
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = undefined;
      // Nothing changed: leave the file alone (a newer instance on the same folders may have written it).
      if (!indexDirty) return;
      await writeIndex().catch((err: unknown) => log.warn({ err: errMessage(err) }, 'blob cache: could not write the index'));
    },

    async drainNow() {
      // Every queued blob once, ignoring backoff and pause, N at a time; then the derived files.
      await Promise.allSettled([...sending.values(), ...uploads.values()]);
      const todo = readyEntries(true);
      const workers = Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
        for (let e = todo.shift(); e; e = todo.shift()) {
          if (!queue.has(e.sha256)) continue;
          // The running drainer may have taken slots meanwhile: never more than the limit at once.
          while (inFlight() >= concurrency) await Promise.race([...sending.values(), ...uploads.values()].map((p) => p.catch(() => undefined)));
          if (!queue.has(e.sha256) || busy(e.sha256)) continue;
          await sendOne(e);
        }
      });
      await Promise.all(workers);
      await runDerived();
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
