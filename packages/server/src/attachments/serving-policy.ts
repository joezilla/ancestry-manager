/**
 * Story 26.5 — how attachment bytes are served (spec §5), shared by
 * `/api/serve_attachment/:id`, the path route `/api/attachment` and the
 * thumbnail route:
 *
 * - **Content type:** the record's MIME when it is in its kind's allowlist
 *   (KIND_RULES); else the extension type (git) or octet-stream (blob).
 *   `text/*` gets `; charset=utf-8`. HTML, SVG, XML or anything a browser
 *   could run is never shown inline: `attachment` + octet-stream.
 * - **Disposition:** RFC 6266 / 5987 (core `contentDisposition`, the same
 *   function the S3 driver signs with).
 * - **Range:** one `bytes=` range → 206 / `Content-Range`; unsatisfiable →
 *   416 `bytes *\/size`; multi-range or malformed → the whole file (200);
 *   `If-Range` must match the ETag. HEAD sends the headers and opens nothing.
 * - **Read permission:** `canReadAttachment` — the Epic 27 hook.
 */
import { createHash } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { BlobIntegrityError, KIND_RULES, contentDisposition, isAttachmentKind } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';

export const ATTACHMENT_CACHE_CONTROL = 'private, max-age=300, must-revalidate';

/** Types a browser could execute or render as a document: never inline, whatever the record says. */
const NEVER_INLINE = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|application\/javascript|text\/javascript)\b/i;

export interface ServedType {
  contentType: string;
  disposition: 'inline' | 'attachment';
}

/** The record's MIME if it is in its kind's allowlist, else undefined. */
export function allowedMime(mime: unknown, kind: unknown): string | undefined {
  if (typeof mime !== 'string' || typeof kind !== 'string' || !isAttachmentKind(kind)) return undefined;
  return KIND_RULES[kind].mimes.includes(mime.split(';', 1)[0]!.trim().toLowerCase()) ? mime : undefined;
}

/** The served content type and disposition for a record (fallback: the extension type, or undefined for blobs). */
export function servedType(record: { mime?: unknown; kind?: unknown }, fallback?: string): ServedType {
  const chosen = allowedMime(record.mime, record.kind) ?? fallback;
  if (chosen === undefined || NEVER_INLINE.test(chosen)) return { contentType: 'application/octet-stream', disposition: 'attachment' };
  const contentType = chosen.startsWith('text/') && !/;\s*charset=/i.test(chosen) ? `${chosen}; charset=utf-8` : chosen;
  return { contentType, disposition: 'inline' };
}

export function dispositionHeader(t: ServedType, filename: string | undefined): string {
  return contentDisposition(t.disposition, filename);
}

/**
 * Story 26.5 — the read-permission hook (Epic 27). Called after the record is
 * loaded and before any byte or signed URL leaves the server. Everyone may
 * read today (single-user app, loopback / token access only).
 */
export function canReadAttachment(_ctx: ServerContext, _record: Record<string, unknown>, _request: FastifyRequest): boolean {
  return true;
}

/** `If-None-Match` matches `etag` (a list; weak comparison per RFC 9110 §13.1.2; `*`). */
export function etagMatches(header: string | string[] | undefined, etag: string): boolean {
  if (header === undefined) return false;
  const value = Array.isArray(header) ? header.join(',') : header;
  if (value.trim() === '*') return true;
  const bare = (t: string) => t.trim().replace(/^W\//, '');
  return value.split(',').some((t) => bare(t) === bare(etag));
}

export type ParsedRange = { kind: 'none' } | { kind: 'range'; start: number; end: number } | { kind: 'unsatisfiable' };

/** One `bytes=` range against `size` (`end` inclusive). Multi-range or malformed → none (serve the whole file). */
export function parseRange(header: string | undefined, size: number): ParsedRange {
  if (!header) return { kind: 'none' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return { kind: 'none' };
  const [first, last] = [m[1]!, m[2]!];
  if (first === '') {
    const n = Number(last);
    if (!Number.isSafeInteger(n) || n === 0 || size === 0) return { kind: 'unsatisfiable' };
    return { kind: 'range', start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(first);
  if (!Number.isSafeInteger(start)) return { kind: 'none' };
  if (start >= size) return { kind: 'unsatisfiable' };
  let end = last === '' ? size - 1 : Number(last);
  if (!Number.isSafeInteger(end)) return { kind: 'none' };
  if (end < start) return { kind: 'none' };
  if (end > size - 1) end = size - 1;
  return { kind: 'range', start, end };
}

export interface RangedResponse {
  size: number;
  etag: string;
  lastModified?: string | undefined;
  type: ServedType;
  filename?: string | undefined;
  cacheControl?: string | undefined;
  /** Open the bytes: the whole file, or `start..end` (inclusive). */
  open: (range?: { start: number; end: number }) => Promise<Readable>;
  /** For the one log line. */
  log: Record<string, unknown>;
}

/**
 * Send bytes with ETag/304, Range/206/416, HEAD and an exact Content-Length.
 * Errors while streaming (after the headers) destroy the response and are
 * logged with `log`; they never become an unhandled error.
 */
export async function sendRanged(request: FastifyRequest, reply: FastifyReply, r: RangedResponse): Promise<unknown> {
  const started = performance.now();
  const cacheControl = r.cacheControl ?? ATTACHMENT_CACHE_CONTROL;
  const logLine = (status: number, range?: string) =>
    request.log.info(
      { msg: 'serve_attachment', request_id: request.requestId, ...r.log, size_bytes: r.size, status, ...(range ? { range } : {}), duration_ms: Math.round(performance.now() - started) },
      'serve_attachment',
    );
  reply.header('etag', r.etag);
  reply.header('cache-control', cacheControl);
  if (r.lastModified) reply.header('last-modified', r.lastModified);
  if (etagMatches(request.headers['if-none-match'], r.etag)) {
    logLine(304);
    reply.code(304);
    return reply.send();
  }
  reply.header('accept-ranges', 'bytes');
  reply.header('x-content-type-options', 'nosniff');
  const rangeHeader = request.headers['range'];
  const ifRange = request.headers['if-range'];
  const rangeAllowed = ifRange === undefined || ifRange === r.etag;
  const parsed = rangeAllowed && typeof rangeHeader === 'string' ? parseRange(rangeHeader, r.size) : ({ kind: 'none' } as const);
  if (parsed.kind === 'unsatisfiable') {
    logLine(416, String(rangeHeader));
    reply.code(416);
    reply.header('content-range', `bytes */${r.size}`);
    reply.header('content-type', 'text/plain; charset=utf-8');
    return reply.send('');
  }
  reply.header('content-type', r.type.contentType);
  reply.header('content-disposition', dispositionHeader(r.type, r.filename));
  const range = parsed.kind === 'range' ? { start: parsed.start, end: parsed.end } : undefined;
  const length = range ? range.end - range.start + 1 : r.size;
  if (range) {
    reply.code(206);
    reply.header('content-range', `bytes ${range.start}-${range.end}/${r.size}`);
  }
  reply.header('content-length', String(length));
  logLine(range ? 206 : 200, range ? `${range.start}-${range.end}` : undefined);
  if (request.method === 'HEAD') {
    // Fastify would answer a bodiless HEAD with Content-Length: 0; send our headers as they are.
    reply.hijack();
    reply.raw.writeHead(reply.statusCode, reply.getHeaders() as Record<string, string>);
    reply.raw.end();
    return reply;
  }
  let stream: Readable;
  try {
    stream = await r.open(range);
  } catch (err) {
    // Nothing sent yet: let the caller / error handler map it (blob_missing, blob_unavailable, …).
    reply.removeHeader('content-length');
    reply.removeHeader('content-range');
    reply.removeHeader('content-disposition');
    reply.code(200);
    throw err;
  }
  stream.on('error', (err) => {
    request.log.warn({ request_id: request.requestId, ...r.log, err: (err as Error).message }, 'serve_attachment: stream failed after the headers were sent');
  });
  return reply.send(stream);
}

/**
 * Story 26.5 — verify a whole-file stream against its sha256 and size while it
 * is sent, holding back the last chunk until the hash is known: a damaged blob
 * then ends the response short of its Content-Length (the client sees a broken
 * transfer), never as a complete-looking file.
 */
export function verifyingHoldLast(sha256: string, size: number): Transform {
  const hash = createHash('sha256');
  let seen = 0;
  let held: Buffer | null = null;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      seen += chunk.length;
      if (seen > size) {
        cb(new BlobIntegrityError(`blob ${sha256}: more than the expected ${size} bytes`));
        return;
      }
      hash.update(chunk);
      const out = held;
      held = chunk;
      cb(null, out ?? undefined);
    },
    flush(cb) {
      const got = hash.digest('hex');
      if (got !== sha256 || seen !== size) {
        cb(new BlobIntegrityError(`blob ${sha256}: read back as ${got} (${seen} bytes, expected ${size})`));
        return;
      }
      cb(null, held ?? undefined);
    },
  });
}
