import { copyFile, link, mkdir, realpath, rm, unlink } from 'node:fs/promises';
import { constants as fsConstants, createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  BlobIntegrityError,
  BlobUnavailableError,
  KIND_RULES,
  recordBlobUpload,
  uploadTmpDir,
  type AttachmentKind,
  type BlobStore,
  type AttachmentId,
  type KindRule,
  kindForMime,
  newAttachmentId,
  newBatchId,
  newRequestId,
  validateBatchId,
} from '@otlet/core';
import type { ServerContext } from '../context.js';
import { blobGcGate } from '../attachments/blob-gc-gate.js';
import {
  blobIntegrityProblem,
  blobUnavailableProblem,
  insufficientStorageProblem,
  problem,
  validationProblem,
  isProblemDetails,
  ERROR_TYPES,
  type ProblemDetails,
} from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { readExifSafe, type ExifPayload } from './exif.js';
import {
  createByteCountingPassthrough,
  createHashingPassthrough,
  createTextValidatingPassthrough,
  detectMimeFromStream,
  INVALID_TEXT_PAYLOAD,
  PAYLOAD_OVER_HARD_MAX,
} from './upload-attachment-validate.js';

/**
 * Inbox attachment upload.
 *
 * `POST /api/upload_attachment`  (multipart/form-data; one `file` field)
 *
 * Rewrites the route around a four-layer validation pipeline:
 *
 *   1. **Magic-byte detection** via `file-type` against the first ~4 KB of
 *      the upload stream (before the binary is written to its final path).
 *      Plain-text formats (text/plain, GEDCOM, SRT) have no magic bytes —
 *      for those, the declared Content-Type is trusted if it maps to the
 *      `text` or `gedcom` kind.
 *   2. **Declared-vs-detected MIME match**. On mismatch → `415` Problem
 *      Details with title "Content-type mismatch".
 *   3. **Per-kind MIME allowlist** via `kindForMime()` from the shared
 *      `KIND_RULES` table (`packages/core/src/attachments/rules.ts`).
 *   4. **Per-kind hard size cap**. The plugin-level `fileSize` limit is the
 *      maximum across all kinds; the route enforces the per-kind cap after
 *      detection has classified the upload's kind.
 *
 * Storage path: `attachments/<detected-kind>/<ULID-prefix>-<sanitized-filename>.<ext>`
 * — preserves the existing convention from `attachments/img/`. The route
 * mints a fresh `AT-<ULID>` per upload (returned as `attachment_id`); the
 * `create_attachment` operation registers the matching first-class
 * Attachment entity in `attachment-records/`.
 *
 * Atomic write: bytes stream into a `.<filename>.uploading` temp under the
 * detected-kind subdir, then `rename()` to the final path only after the
 * stream completes AND per-kind size + sniff checks pass. On any error the
 * temp file is best-effort unlinked, never leaving an orphan in the kind dir.
 *
 * Response shape is ADDITIVE — existing fields (`image_local_path`,
 * `bytes_written`, `content_type`, `suggested_create_source_request_id`,
 * `exif`) stay populated for back-compat with Stories 6.x, 7.x, 11.x. New
 * Fields (`attachment_id`, `sha256`, `kind`, `mime`, `size_bytes`,
 * `local_path`, `original_filename`, `warnings?`, `batch_id?`) are added.
 * `image_local_path` is set ONLY for `kind === 'img'`; non-image uploads omit
 * it (callers must consume `local_path` instead).
 *
 * NOT a staged write: binary bytes live outside the canonical-markdown +
 * staging pipeline (documented binary-side-channel exception to Critical
 * Rule 1 in `project-context.md`). The matching Attachment ENTITY (markdown
 * record in `attachment-records/`) IS staged — that happens.
 *
 * Defense-in-depth (all preserved):
 *   - filename sanitized to a strict POSIX-safe allowlist before storage
 *   - reject NUL byte in any user-provided text
 *   - resolved write path must remain inside `attachments/<kind>/` (lexical
 *     containment); realpath check after `mkdir -p` rejects symlink escapes
 *   - per-kind MIME allowlist enforced via `KIND_RULES` (no drift)
 *   - per-kind size cap enforced explicitly inside the handler
 */

/** Fallback when no detected extension exists (text/gedcom kinds). First entry of each kind's `exts[]` is the canonical extension. For `bin` use `.bin`. */
function fallbackExtFor(kind: AttachmentKind, rules: typeof KIND_RULES): string {
  const exts = rules[kind].exts;
  return exts[0] ?? '.bin';
}

const SANITIZED_BASENAME_MAX = 80;
const ULID_PREFIX_LENGTH = 12;

/**
 * Kinds whose accepted formats have no magic bytes — `file-type` will return
 * null for them, so the declared Content-Type is the only signal.
 */
const TEXT_FALLBACK_KINDS: ReadonlySet<AttachmentKind> = new Set(['text', 'gedcom']);

/**
 * Reduce a user-supplied filename to a POSIX-safe form. Replace anything
 * outside `[A-Za-z0-9._-]` with `_`. Strip leading dots so the result can't
 * become a dotfile. Cap base length at 80 chars. Lowercase the extension and
 * fall back to `enforcedExt` (derived from the DETECTED MIME or kind) when
 * the user-supplied extension isn't on the kind's allowlist.
 *
 * `enforcedExt` MUST be lowercase and include the leading dot (e.g., `.pdf`).
 */
export function sanitizeUploadFilename(
  rawName: string,
  kind: AttachmentKind,
  enforcedExt: string,
  rules: typeof KIND_RULES = KIND_RULES,
): string {
  // Trim, drop directory separators (defensive — multipart names shouldn't
  // contain them, but a hostile client could try).
  const name = rawName
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .pop() ?? '';

  const lastDot = name.lastIndexOf('.');
  const base = lastDot > 0 ? name.slice(0, lastDot) : name;
  const supplied = lastDot > 0 ? name.slice(lastDot).toLowerCase() : '';
  // Accept the user-supplied extension only if the kind's allowlist contains
  // it (or kind is `bin` — its allowlist is empty/any). Otherwise fall back
  // to the enforced extension.
  const allowedExts = rules[kind].exts;
  const ext =
    kind === 'bin' || (supplied.length > 0 && allowedExts.includes(supplied))
      ? supplied
      : enforcedExt;

  const safeBase = base
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_+/g, '_') // collapse runs of underscores from the replace
    .replace(/^[._-]+|[._-]+$/g, '') // trim leading/trailing punctuation
    .slice(0, SANITIZED_BASENAME_MAX);
  const finalBase = safeBase.length > 0 ? safeBase : 'upload';

  return `${finalBase}${ext}`;
}

export interface UploadAttachmentResult {
  // ── Primary fields ──
  /** Fresh AT-<ULID> minted at the route. The create_attachment consumes this. */
  attachment_id: AttachmentId;
  /** Hex SHA-256 of the full file content (computed during the stream). */
  sha256: string;
  /** AttachmentKind classified from the detected MIME. */
  kind: AttachmentKind;
  /** Detected MIME (post-parameter-stripping). For text/gedcom uploads this falls back to the declared MIME. */
  mime: string;
  /** Bytes actually written to disk. */
  size_bytes: number;
  /**
   * Where the binary went: `git` = the file at `local_path`;
   * `blob` = the blob store, keyed by `sha256` (no `local_path`).
   */
  storage: 'blob' | 'git';
  /** Relative path under data-repo root, e.g. `attachments/doc/AB12-deed.pdf`. git uploads only; create_attachment requires it for those. */
  local_path?: string;
  /** Sanitized filename (basename only). Required by the attachment frontmatter. */
  original_filename: string;
  /** Soft warnings; omitted when none (e.g., size at/above kind's practical_max but below hard_max). */
  warnings?: readonly string[];
  /** Reserved for `_batch_id` chaining. Always undefined. */
  batch_id?: string;

  // ── Back-compat fields (Stories 6.x, 7.x, 11.x consume these) ──
  /** Set to `local_path` only when `kind === 'img'`; omitted otherwise. */
  image_local_path?: string;
  /**
   * Alias of `size_bytes` (older field name).
   * @deprecated Use `size_bytes`. Both fields are
   * always populated with the same value; this duplicate exists for
   * Story 6.x/7.x/11.x consumer back-compat and may be removed in a
   * future epic.
   */
  bytes_written: number;
  /**
   * Detected MIME (post-parameter-strip). Stops trusting the declared header.
   * @deprecated Use `mime`. Both fields are
   * always populated with the same value; this duplicate exists for
   * Story 6.x/7.x/11.x consumer back-compat and may be removed in a
   * future epic.
   */
  content_type: string;
  /** Convenience: the suggested request-id the client should pass into the subsequent `create_source` call. */
  suggested_create_source_request_id: string;
  /** EXIF metadata (image kinds only; best-effort). */
  exif?: ExifPayload;
  /**
   * S3 blob store only: `queued` while the file is stored on this server and
   * waits to be sent to file storage (it is usable at once), `stored` once
   * file storage has it. Left out for git storage and the local driver.
   */
  blob_state?: 'queued' | 'stored';
}

/** A full disk (the state volume): `ENOSPC` / `EDQUOT`. */
const isDiskFull = (err: unknown): boolean => {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOSPC' || code === 'EDQUOT';
};
let lastDiskFullLog = 0;

/** Answer 507, logging at most once a minute (an import keeps hitting it). */
function diskFull(log: StoreUploadInput['log'], requestId: string, facts: Record<string, unknown>): ProblemDetails {
  const t = Date.now();
  if (t - lastDiskFullLog >= 60_000) {
    lastDiskFullLog = t;
    log.warn({ ...facts, request_id: requestId }, 'upload_attachment: the state volume is full; uploads are refused until space is freed');
  }
  return insufficientStorageProblem(requestId);
}

/** Read a stream to its end and drop the bytes; never throws. */
async function discard(stream: NodeJS.ReadableStream): Promise<void> {
  try {
    for await (const _chunk of stream) {
      // dropped
    }
  } catch {
    // the client went away: nothing to answer
  }
}

/** Free bytes on the outbox volume when a floor is set and the store has an outbox; null = don't check (also when the volume can't tell). */
async function outboxFreeBytes(ctx: ServerContext): Promise<{ free: number; floor: number } | null> {
  const floor = ctx.blobOutboxMinFreeBytes ?? 0;
  if (!ctx.blobCache || floor <= 0) return null;
  const free = await ctx.blobCache.freeBytes();
  return free === null ? null : { free, floor };
}

function unsupportedMediaTypeProblem(requestId: string, ct: string, allowed: readonly string[]) {
  return problem({
    type: ERROR_TYPES.validation,
    title: 'Unsupported media type',
    status: 415,
    detail: `upload_attachment: content type '${ct}' is not in the allow-list (${allowed.join(', ')})`,
    requestId,
  });
}

function contentTypeMismatchProblem(requestId: string, declared: string, detected: string) {
  return problem({
    type: ERROR_TYPES.validation,
    title: 'Content-type mismatch',
    status: 415,
    detail: `${declared} declared, ${detected} detected`,
    requestId,
  });
}

function payloadTooLargeProblem(requestId: string, detail?: string) {
  return problem({
    type: ERROR_TYPES.validation,
    title: 'Payload too large',
    status: 413,
    detail: detail ?? 'upload_attachment: file exceeds permitted size',
    requestId,
  });
}

/**
 * Effective KIND_RULES for this request. Production always uses the imported
 * `KIND_RULES`; tests inject a shrunken table via `ServerContext.kindRulesOverride`
 * so they can exercise the size-cap + warning paths without uploading megabytes.
 */
function effectiveRules(ctx: ServerContext): { readonly [K in AttachmentKind]: KindRule } {
  return ctx.kindRulesOverride ?? KIND_RULES;
}

/** Build the allowlist of every MIME across every kind, for the unsupported-MIME error message. */
function allKnownMimes(rules: { readonly [K in AttachmentKind]: KindRule }): string[] {
  const out: string[] = [];
  for (const k of Object.keys(rules) as AttachmentKind[]) {
    for (const m of rules[k].mimes) out.push(m);
  }
  return out;
}

export function registerUploadAttachmentRoute(app: FastifyInstance, ctx: ServerContext): void {
  app.post(
    '/api/upload_attachment',
    async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {

      // Switch from `req.file()` to `req.parts()` so the route
      // can also consume an optional `_batch_id` form field alongside the
      // file. Order constraint: clients MUST send `_batch_id` BEFORE the
      // file part. busboy stalls when a file part's stream isn't drained;
      // we capture the file part and break out of the iterator to process
      // it. Any field arriving AFTER the file is silently dropped — the
      // `batch_id` defaults to a freshly-minted ULID in that case.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const partsGetter = (request as any).parts as
        | undefined
        | (() => AsyncIterableIterator<unknown>);
      if (typeof partsGetter !== 'function') {
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'upload_attachment: request body must be multipart/form-data',
          ),
        );
        return;
      }

      let part: unknown = null;
      let batchIdField: string | undefined;
      let duplicateBatchIdSeen = false;
      try {
        for await (const p of partsGetter.call(request)) {
          const partAny = p as { type?: string; fieldname?: string; value?: unknown };
          if (partAny.type === 'file' && partAny.fieldname === 'file') {
            part = p;
            // busboy stalls if a file stream isn't drained; break here and
            // process the file below. Any trailing field parts are dropped.
            break;
          }
          if (partAny.type === 'field' && partAny.fieldname === '_batch_id') {
            // Reject a second `_batch_id` field — silent
            // last-wins hides ambiguity from the caller.
            if (batchIdField !== undefined) {
              duplicateBatchIdSeen = true;
              continue;
            }
            const v = partAny.value;
            if (typeof v === 'string') batchIdField = v;
          }
          // Other fields are ignored (multipart limits.fields=1 enforces a
          // single field anyway).
        }
      } catch (err) {
        const e = err as { code?: string; message?: string };
        if (e?.code === 'FST_REQ_FILE_TOO_LARGE') {
          sendProblem(reply, payloadTooLargeProblem(request.requestId));
          return;
        }
        // Distinguish "no file part arrived" vs
        // "stream truncated mid-multipart" so the client can decide whether
        // to retry with the same _batch_id.
        const detail =
          part === null && batchIdField !== undefined
            ? `upload_attachment: multipart truncated after _batch_id field; no file part received (${e?.message ?? 'unknown error'}). Retry with the same _batch_id is safe.`
            : `upload_attachment: failed to read multipart payload (${e?.message ?? 'unknown error'})`;
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            detail,
          ),
        );
        return;
      }

      // Reject duplicate `_batch_id` fields.
      if (duplicateBatchIdSeen) {
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'upload_attachment: duplicate `_batch_id` form field; supply exactly one',
          ),
        );
        return;
      }

      if (!part) {
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'upload_attachment: no file field in multipart body (expected one `file` field)',
          ),
        );
        return;
      }

      const filePart = part as {
        filename?: string;
        mimetype?: string;
        file: NodeJS.ReadableStream & { truncated?: boolean; bytesRead?: number };
      };
      const rawFilename = typeof filePart.filename === 'string' ? filePart.filename : '';
      // Strip MIME parameters (charset, boundary, etc.) before allow-list
      // check. Browsers and some clients append `; charset=utf-8` or
      // `; name=foo` to image content-types.
      const rawMimetype = typeof filePart.mimetype === 'string' ? filePart.mimetype : '';
      const declaredMime = rawMimetype.split(';')[0]!.trim().toLowerCase();

      if (rawFilename.length === 0) {
        filePart.file.resume();
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'upload_attachment: file part is missing its filename',
          ),
        );
        return;
      }
      if (rawFilename.includes('\0')) {
        filePart.file.resume();
        sendProblem(
          reply,
          validationProblem(
            request.requestId,
            'upload_attachment: filename contains a NUL byte',
          ),
        );
        return;
      }

      const stored = await storeUploadedFile(ctx, {
        stream: filePart.file,
        rawFilename,
        declaredMime,
        batchIdField,
        requestId: request.requestId,
        log: request.log,
        isTruncated: () => filePart.file.truncated === true,
      });
      if (isProblemDetails(stored)) {
        sendProblem(reply, stored);
        return;
      }
      reply.code(200);
      reply.header('content-type', 'application/json; charset=utf-8');
      return reply.send(stored);
    },
  );
}

/**
 * The upload pipeline (layers 1–4 above, atomic finalize, EXIF)
 * shared by `POST /api/upload_attachment` and the `upload_attachment` MCP
 * tool. Takes the file as a stream; returns the result or a ProblemDetails.
 */
export interface StoreUploadInput {
  stream: NodeJS.ReadableStream;
  /** Raw client filename (sanitized here). */
  rawFilename: string;
  /** Declared MIME, parameters already stripped and lowercased; may be ''. */
  declaredMime: string;
  /** Optional `_batch_id` (validated here); minted when absent. */
  batchIdField: string | undefined;
  requestId: string;
  log: FastifyBaseLogger;
  /** Whether the transport cut the stream short (multipart size limit). */
  isTruncated?: () => boolean;
  /**
   * `declaredMime` is the server's guess (the MCP tool got no
   * MIME), not the client's claim: when the content is sniffed, the detected
   * type wins instead of a 415 mismatch.
   */
  declaredIsGuess?: boolean;
}

export async function storeUploadedFile(
  ctx: ServerContext,
  input: StoreUploadInput,
): Promise<UploadAttachmentResult | ProblemDetails> {
  const { stream, declaredMime, batchIdField, requestId, log } = input;
  const rawFilename = input.rawFilename;
  const isTruncated = input.isTruncated ?? (() => false);
  const rules = effectiveRules(ctx);

  // ── Layer 1: magic-byte detection ──
  let sniffed: Awaited<ReturnType<typeof detectMimeFromStream>>;
  try {
    sniffed = await detectMimeFromStream(stream);
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e?.code === 'FST_REQ_FILE_TOO_LARGE') {
      return payloadTooLargeProblem(requestId);
    }
    return problem({
        type: ERROR_TYPES.internal,
        title: 'Upload sniff failed',
        status: 500,
        detail: `upload_attachment: magic-byte detection failed (${e?.message ?? 'unknown error'})`,
        requestId: requestId,
      });
  }

  // ── Layer 2 + 3: classify into a kind ──
  // Two paths: (a) detection succeeded → kindForMime(detected.mime) → must
  // be non-null; declared MIME must match (empty declared counts as a
  // mismatch). (b) detection returned null → fall
  // back to declared MIME, but ONLY if declared maps to a text/gedcom kind
  // (other formats with no magic bytes are not a thing we accept). For the
  // text-fallback path, a validating Transform later checks UTF-8 + NUL.
  let kind: AttachmentKind;
  let effectiveMime: string;
  let enforcedExt: string;
  if (sniffed.detected !== null) {
    const detectedMime = sniffed.detected.mime;
    const detectedKind = kindForMime(detectedMime);
    if (detectedKind === null) {
      // Detected a real format, but none of our kinds claim it.
      sniffed.passthrough.resume(); // Drain
      return unsupportedMediaTypeProblem(requestId, detectedMime, allKnownMimes(rules));
    }
    // Empty declared falls into the mismatch path
    // (rendered as "(absent) declared, X detected"). No silent autocorrect.
    // A guessed MIME (MCP tool, none given) yields to the sniffed one.
    if (declaredMime !== detectedMime && input.declaredIsGuess !== true) {
      sniffed.passthrough.resume(); // Drain
      return contentTypeMismatchProblem(
          requestId,
          declaredMime.length > 0 ? declaredMime : '(absent)',
          detectedMime,
        );
    }
    kind = detectedKind;
    effectiveMime = detectedMime;
    // file-type returns the canonical extension WITHOUT a leading dot
    // (e.g., "jpg"). Normalize to ".jpg" for sanitizer + filename use.
    enforcedExt = `.${sniffed.detected.ext.toLowerCase()}`;
  } else {
    // Undetected → fall back to declared, but only for text/gedcom kinds.
    const fallbackKind = declaredMime.length > 0 ? kindForMime(declaredMime) : null;
    if (fallbackKind === null || !TEXT_FALLBACK_KINDS.has(fallbackKind)) {
      sniffed.passthrough.resume(); // Drain
      return unsupportedMediaTypeProblem(
          requestId,
          declaredMime.length > 0 ? declaredMime : '(absent)',
          allKnownMimes(rules),
        );
    }
    kind = fallbackKind;
    effectiveMime = declaredMime;
    enforcedExt = fallbackExtFor(kind, rules);
  }

  // ── Compose destination ──
  const dataRoot = path.resolve(ctx.dataRepoRoot);
  const kindDirRel = path.join('attachments', kind);
  const kindDirAbs = path.resolve(dataRoot, kindDirRel);

  // Resolve batch_id. If the client supplied
  // `_batch_id` as a form field, validate it via core's `validateBatchId`;
  // otherwise mint a fresh ULID. The response always carries a non-null
  // `batch_id` so the client can pass it to subsequent create_attachment
  // + attach_to_entity MCP calls for chained-flow detection.
  let batchId: string;
  if (batchIdField !== undefined) {
    const batchErr = validateBatchId(batchIdField);
    if (batchErr) {
      return validationProblem(
          requestId,
          `upload_attachment: _batch_id: ${batchErr}`,
        );
    }
    batchId = batchIdField;
  } else {
    batchId = newBatchId();
  }

  const attachmentId = newAttachmentId();
  const disambig = newRequestId().slice(-ULID_PREFIX_LENGTH);
  const safeFilename = sanitizeUploadFilename(rawFilename, kind, enforcedExt, rules);
  const storedFilename = `${disambig}-${safeFilename}`;
  const finalRelPath = path.join(kindDirRel, storedFilename);

  // With a blob store configured, every kind but text goes to the
  // store (text stays in git, owner decision). Same four validation layers;
  // the bytes stream into a temp file in the state folder, then into the store.
  const blobStore = ctx.blobStore;
  if (blobStore && kind !== 'text') {
    return storeToBlobStore(ctx, blobStore, {
      sniffed,
      kind,
      effectiveMime,
      storedFilename,
      safeFilename,
      attachmentId,
      batchId,
      rules,
      requestId,
      log,
      isTruncated,
    });
  }

  // `mkdir -p` for first-ever upload of this kind.
  await mkdir(kindDirAbs, { recursive: true });

  // Symlink-escape check on the kind directory after mkdir.
  // Compute the final and temp ABSOLUTE paths from
  // `realKindDir` (the realpath result), not from the pre-realpath
  // `kindDirAbs`. This narrows the TOCTOU window — if the kind dir was
  // a symlink, the write follows the verified canonical path, not the
  // attacker-controlled link target.
  let realKindDir: string;
  try {
    realKindDir = await realpath(kindDirAbs);
  } catch {
    realKindDir = kindDirAbs;
  }
  const realKindDirWithSep = realKindDir.endsWith(path.sep) ? realKindDir : realKindDir + path.sep;
  let realDataRoot: string;
  try {
    realDataRoot = await realpath(dataRoot);
  } catch {
    realDataRoot = dataRoot;
  }
  const realDataRootWithSep = realDataRoot.endsWith(path.sep)
    ? realDataRoot
    : realDataRoot + path.sep;
  if (!realKindDirWithSep.startsWith(realDataRootWithSep)) {
    sniffed.passthrough.resume(); // Drain
    return validationProblem(
        requestId,
        `upload_attachment: attachments/${kind}/ symlink target escapes the data repo (rejected)`,
      );
  }

  const finalAbsPath = path.join(realKindDir, storedFilename);
  const tempAbsPath = path.join(realKindDir, `.${storedFilename}.uploading`);

  // Lexical containment — defense-in-depth. Final + temp must both stay
  // inside the verified canonical kind subdir.
  if (
    !finalAbsPath.startsWith(realKindDirWithSep) ||
    !tempAbsPath.startsWith(realKindDirWithSep)
  ) {
    sniffed.passthrough.resume(); // Drain
    return validationProblem(
        requestId,
        `upload_attachment: resolved write path escapes the attachments/${kind}/ subtree`,
      );
  }

  // ── Stream to temp, hashing + counting bytes ──
  // `flags: 'wx'` fails fast on collision.
  // Byte-counter aborts the pipeline as soon as
  // bytes exceed the per-kind hardCap — defense against DoS via a
  // 500-MB plugin ceiling allowing oversize writes for small-cap kinds.
  // For text-fallback uploads, insert a UTF-8 +
  // NUL validating Transform ahead of the write so a binary payload
  // disguised as text/plain is rejected before it lands on disk.
  const { hard_max: hardCap, practical_max: practicalCap } = rules[kind];
  const hasher = createHashingPassthrough();
  const counter = createByteCountingPassthrough({ hardMax: hardCap });
  const useTextValidator = sniffed.detected === null && TEXT_FALLBACK_KINDS.has(kind);

  try {
    const stages: NodeJS.ReadWriteStream[] = [counter.stream, hasher.stream];
    if (useTextValidator) stages.unshift(createTextValidatingPassthrough());
    await pipeline(
      sniffed.passthrough,
      ...(stages as [NodeJS.ReadWriteStream, ...NodeJS.ReadWriteStream[]]),
      createWriteStream(tempAbsPath, { flags: 'wx' }),
    );
  } catch (err) {
    // Explicitly destroy the sniff wrapper so any
    // residual buffer is released and back-pressure on the source socket
    // is broken.
    sniffed.passthrough.destroy();
    try {
      await unlink(tempAbsPath);
    } catch {
      // ignore — temp may not exist if pipeline errored before opening it
    }
    const e = err as { code?: string; message?: string };
    if (e?.code === PAYLOAD_OVER_HARD_MAX) {
      return payloadTooLargeProblem(
          requestId,
          `upload_attachment: ${counter.total()} bytes; ${kind} hard cap is ${hardCap} bytes`,
        );
    }
    if (e?.code === INVALID_TEXT_PAYLOAD) {
      return problem({
          type: ERROR_TYPES.validation,
          title: 'Invalid text payload',
          status: 415,
          detail: `upload_attachment: ${e.message ?? 'invalid text payload'}`,
          requestId: requestId,
        });
    }
    if (e?.code === 'FST_REQ_FILE_TOO_LARGE') {
      return payloadTooLargeProblem(requestId);
    }
    if (isTruncated()) {
      return payloadTooLargeProblem(requestId);
    }
    return problem({
        type: ERROR_TYPES.internal,
        title: 'Upload write failed',
        status: 500,
        detail: `upload_attachment: write failed (${e?.message ?? 'unknown error'})`,
        requestId: requestId,
      });
  }

  // Post-write: plugin-level truncation flag.
  if (isTruncated()) {
    try {
      await unlink(tempAbsPath);
    } catch {
      // ignore
    }
    return payloadTooLargeProblem(requestId);
  }

  // ── Layer 4: per-kind hard cap (belt-and-suspenders) ──
  // The counter Transform already aborts at hardMax. This post-pipeline
  // check stays as a defense-in-depth invariant.
  const bytesWritten = counter.total();
  if (bytesWritten > hardCap) {
    try {
      await unlink(tempAbsPath);
    } catch {
      // ignore
    }
    return payloadTooLargeProblem(
        requestId,
        `upload_attachment: ${bytesWritten} bytes; ${kind} hard cap is ${hardCap} bytes`,
      );
  }

  // ── Atomic finalize: link(temp, final) + unlink(temp) ──
  // `link()` creates the final atomically with
  // O_EXCL-like semantics — fails with EEXIST if the final already
  // exists (vs. `rename()` which silently overwrites). On
  // `EXDEV` (cross-device), fall back to `copyFile(..., COPYFILE_EXCL)`.
  try {
    await link(tempAbsPath, finalAbsPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EXDEV') {
      try {
        await copyFile(tempAbsPath, finalAbsPath, fsConstants.COPYFILE_EXCL);
      } catch (copyErr) {
        try {
          await unlink(tempAbsPath);
        } catch {
          // ignore
        }
        const ce = copyErr as { code?: string; message?: string };
        const status = ce?.code === 'EEXIST' ? 500 : 500;
        return problem({
            type: ERROR_TYPES.internal,
            title: 'Upload finalize failed',
            status,
            detail: `upload_attachment: cross-device copyFile failed (${ce?.message ?? 'unknown error'})`,
            requestId: requestId,
          });
      }
    } else if (code === 'EEXIST') {
      // Astronomically rare ULID-prefix collision. Surface as 500 so the
      // client retries; the new request will mint a fresh disambig.
      try {
        await unlink(tempAbsPath);
      } catch {
        // ignore
      }
      return problem({
          type: ERROR_TYPES.internal,
          title: 'Upload finalize failed',
          status: 500,
          detail: `upload_attachment: filename collision (rare ULID-prefix clash); please retry.`,
          requestId: requestId,
        });
    } else {
      try {
        await unlink(tempAbsPath);
      } catch {
        // ignore
      }
      const e = err as { code?: string; message?: string };
      return problem({
          type: ERROR_TYPES.internal,
          title: 'Upload finalize failed',
          status: 500,
          detail: `upload_attachment: link failed (${e?.message ?? 'unknown error'})`,
          requestId: requestId,
        });
    }
  }
  // Remove the temp link/copy regardless of which finalize path succeeded.
  try {
    await unlink(tempAbsPath);
  } catch {
    // ignore — best-effort cleanup
  }

  const sha256 = hasher.finalize();

  // EXIF best-effort. Helper itself early-returns on
  // non-image content types, so non-image kinds get null.
  const exif = await readExifSafe(finalAbsPath, effectiveMime, log);

  // Only emit the warning when the kind actually
  // has a non-zero practical_max (a 0 override would otherwise spam
  // every upload — including empty payloads — with a "large file" warning).
  const warnings: string[] = [];
  if (practicalCap > 0 && bytesWritten >= practicalCap) {
    warnings.push(
      `large file: ${bytesWritten} bytes exceeds ${kind} practical max of ${practicalCap} bytes`,
    );
  }

  const result: UploadAttachmentResult = {
    // Primary fields. P4: use counter.total() as the authoritative
    // bytes_written / size_bytes value (captured during the pipeline) instead
    // of a post-rename stat().size which could race with external mutators.
    attachment_id: attachmentId,
    sha256,
    kind,
    mime: effectiveMime,
    size_bytes: bytesWritten,
    storage: 'git',
    local_path: finalRelPath,
    original_filename: safeFilename,
    ...(warnings.length > 0 ? { warnings } : {}),
    // batch_id is always populated (caller-supplied or minted).
    batch_id: batchId,
    // Back-compat fields
    ...(kind === 'img' ? { image_local_path: finalRelPath } : {}),
    bytes_written: bytesWritten,
    content_type: effectiveMime,
    suggested_create_source_request_id: newRequestId(),
    ...(exif !== null ? { exif } : {}),
  };
  return result;
}


interface BlobUploadArgs {
  sniffed: Awaited<ReturnType<typeof detectMimeFromStream>>;
  kind: AttachmentKind;
  effectiveMime: string;
  storedFilename: string;
  safeFilename: string;
  attachmentId: AttachmentId;
  batchId: string;
  rules: ReturnType<typeof effectiveRules>;
  requestId: string;
  log: StoreUploadInput['log'];
  isTruncated: () => boolean;
}

/**
 * The blob-store branch of `storeUploadedFile` (spec §4, ADR-P1 d):
 * validate while streaming into a temp file (same counter, hasher and text
 * validator as the git path), read EXIF from it, then `store.put` (which
 * verifies the bytes again), then remove the temp file. Nothing is written
 * under `attachments/`. The temp file is removed on every path.
 */
async function storeToBlobStore(ctx: ServerContext, store: BlobStore, a: BlobUploadArgs): Promise<UploadAttachmentResult | ProblemDetails> {
  const { sniffed, kind, effectiveMime, requestId } = a;
  const { hard_max: hardCap, practical_max: practicalCap } = a.rules[kind];
  const tmpDir = uploadTmpDir(path.resolve(ctx.dataRepoRoot));
  await mkdir(tmpDir, { recursive: true });
  const tempAbsPath = path.join(tmpDir, `.${a.storedFilename}.uploading`);
  // Refuse before reading the body when the disk is already below the floor.
  const before = await outboxFreeBytes(ctx);
  if (before && before.free < before.floor) {
    // Read the rest of the body into nothing (bounded by the multipart size limit), so the client
    // gets the 507 instead of a reset connection.
    await discard(sniffed.passthrough);
    return diskFull(a.log, requestId, { free_bytes: before.free, min_free_bytes: before.floor });
  }
  const hasher = createHashingPassthrough();
  const counter = createByteCountingPassthrough({ hardMax: hardCap });
  const useTextValidator = sniffed.detected === null && TEXT_FALLBACK_KINDS.has(kind);
  try {
    try {
      const stages: NodeJS.ReadWriteStream[] = [counter.stream, hasher.stream];
      if (useTextValidator) stages.unshift(createTextValidatingPassthrough());
      await pipeline(sniffed.passthrough, ...(stages as [NodeJS.ReadWriteStream, ...NodeJS.ReadWriteStream[]]), createWriteStream(tempAbsPath, { flags: 'wx' }));
    } catch (err) {
      sniffed.passthrough.destroy();
      const e = err as { code?: string; message?: string };
      if (e?.code === PAYLOAD_OVER_HARD_MAX) return payloadTooLargeProblem(requestId, `upload_attachment: ${counter.total()} bytes; ${kind} hard cap is ${hardCap} bytes`);
      if (e?.code === INVALID_TEXT_PAYLOAD) {
        return problem({ type: ERROR_TYPES.validation, title: 'Invalid text payload', status: 415, detail: `upload_attachment: ${e.message ?? 'invalid text payload'}`, requestId });
      }
      if (e?.code === 'FST_REQ_FILE_TOO_LARGE' || a.isTruncated()) return payloadTooLargeProblem(requestId);
      if (isDiskFull(err)) return diskFull(a.log, requestId, { code: e?.code });
      return problem({ type: ERROR_TYPES.internal, title: 'Upload write failed', status: 500, detail: `upload_attachment: write failed (${e?.message ?? 'unknown error'})`, requestId });
    }
    if (a.isTruncated()) return payloadTooLargeProblem(requestId);
    const bytesWritten = counter.total();
    if (bytesWritten > hardCap) return payloadTooLargeProblem(requestId, `upload_attachment: ${bytesWritten} bytes; ${kind} hard cap is ${hardCap} bytes`);
    // An empty file can never become a record (size_bytes ≥ 1); don't store an orphan.
    if (bytesWritten === 0) return validationProblem(requestId, 'upload_attachment: the file is empty');
    const sha256 = hasher.finalize();
    // The outbox copy needs the file's size again, plus the floor (unless these bytes are here already).
    const after = await outboxFreeBytes(ctx);
    if (after && after.free < bytesWritten + after.floor && !(await ctx.blobCache?.holdsLocally(sha256, bytesWritten).catch(() => false))) {
      return diskFull(a.log, requestId, { free_bytes: after.free, min_free_bytes: after.floor, size_bytes: bytesWritten });
    }
    const exif = await readExifSafe(tempAbsPath, effectiveMime, a.log);
    try {
      // Shared side of the upload/GC gate, so a web clean-up can't
      // delete this blob between the put and the ledger entry. With the
      // S3 store the put only writes the outbox (local work): it is short.
      await blobGcGate(ctx).shared(async () => {
        await store.put({ sha256, size: bytesWritten }, createReadStream(tempAbsPath), { contentType: effectiveMime });
        // Note the upload (deduplicated ones too), so GC treats the
        // blob as recently used until its record comes, however old the blob is.
        await recordBlobUpload(ctx.dataRepoRoot, sha256);
      });
    } catch (err) {
      if (isDiskFull(err)) return diskFull(a.log, requestId, { code: (err as NodeJS.ErrnoException).code });
      if (err instanceof BlobUnavailableError) return blobUnavailableProblem(requestId, err.message);
      if (err instanceof BlobIntegrityError) return blobIntegrityProblem(requestId, `upload_attachment: ${err.message}`);
      a.log.error({ err: (err as Error).message, request_id: requestId }, 'upload_attachment: blob store put failed');
      return problem({ type: ERROR_TYPES.internal, title: 'Upload store failed', status: 500, detail: `upload_attachment: storing the file failed (${(err as Error).message})`, requestId });
    }
    const warnings: string[] = [];
    if (practicalCap > 0 && bytesWritten >= practicalCap) warnings.push(`large file: ${bytesWritten} bytes exceeds ${kind} practical max of ${practicalCap} bytes`);
    return {
      attachment_id: a.attachmentId,
      sha256,
      kind,
      mime: effectiveMime,
      size_bytes: bytesWritten,
      storage: 'blob',
      original_filename: a.safeFilename,
      ...(warnings.length > 0 ? { warnings } : {}),
      batch_id: a.batchId,
      bytes_written: bytesWritten,
      content_type: effectiveMime,
      suggested_create_source_request_id: newRequestId(),
      ...(exif !== null ? { exif } : {}),
      ...(ctx.blobCache && store === ctx.blobCache ? { blob_state: ctx.blobCache.isQueued(sha256) ? ('queued' as const) : ('stored' as const) } : {}),
    };
  } finally {
    await rm(tempAbsPath, { force: true }).catch(() => undefined);
  }
}
