/**
 * Story 13.4 — `create_attachment` operation.
 *
 * Staged-write operation that registers an already-uploaded binary (Story
 * 13.3's `POST /api/upload_attachment`) as a first-class Attachment entity
 * (`attachment-records/AT-<ULID>.md`). The AI peer's expected flow:
 *
 *   1. HTTP side-channel: upload the binary → receives
 *      `{attachment_id, sha256, kind, mime, local_path, size_bytes, ...}`.
 *   2. MCP: call `create_attachment` with those fields verbatim.
 *   3. (Story 13.6) atomic `_batch_id` chain to `attach_to_entity` so the
 *      review queue can bulk-approve/reject the upload + attachment-creation
 *      + parent-entity binding as one logical operation.
 *
 * Story 13.4 stays narrowly scoped: it does NOT implement the chained
 * `attach_to_entity` write referenced in the epic's AC. If a caller passes
 * `target_entity` or `role`, the operation rejects with 400 and points at
 * Story 13.6 (see AC #11 in the story spec).
 *
 * Validation layers (parseArgs → validateAsync):
 *   - parseArgs: shape, regex patterns, cross-table consistency between
 *     `kind` and `mime` (via `KIND_RULES`), `kind` and `local_path`
 *     directory, `kind` and extension. Lexical containment defense.
 *   - validateAsync: file at `local_path` exists; `size_bytes` matches
 *     `stat().size`; declared `sha256` matches a stream-hashed digest of
 *     the on-disk content. SHA verification is streamed (does not
 *     `readFileSync`) so a 500 MB video doesn't pin the event loop.
 *
 * On approve, `apply()` calls `tx.writeEntity('attachment', ...)` so the
 * canonical-store write path + git commit + index update + schema
 * validation all run through the existing `withTransaction` infrastructure.
 */

import { lstat, open, realpath, stat, type FileHandle } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  KIND_RULES,
  getEntityRow,
  isAllowedExt,
  isAllowedMime,
  isAttachmentKind,
  newFrontmatterBase,
  type AttachmentKind,
  type TransactionContext,
  readAttachmentBuffer,
  withAttachmentSource,
  kindForMime,
  AttachmentContentError,
  BlobNotFoundError,
  BlobUnavailableError,
} from '@ancestry-manager/core';
import { detectMimeFromStream } from '../routes/upload-attachment-validate.js';
import { extractPdfText, ExtractError, type PdfExtractResult } from '../attachments/extract-pdf-text.js';
import { extractAvMetadata, type AVMetadata } from '../attachments/extract-av-metadata.js';
import { problem, validationProblem, ERROR_TYPES, type ProblemDetails } from '../problem-details.js';
import type { ServerContext } from '../context.js';
import type { JsonSchemaFragment, OperationDefinition } from './types.js';

const AT_ID_PATTERN = /^AT-[0-9A-HJKMNP-TV-Z]{26}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const LOCAL_PATH_PATTERN =
  /^attachments\/(img|doc|audio|video|text|gedcom|bin)\/[A-Za-z0-9._-]+\.[A-Za-z0-9]+$/;
const ORIGINAL_FILENAME_MAX_LENGTH = 255;
// Story 13.4 review P7: extend rejection to Unicode format/control category code points
// (catches RTL override U+202E, ZWJ U+200D, bidi formatting, etc.) in addition to ASCII controls.
const UNSAFE_FILENAME_CHARS_PATTERN = /[\p{C}]/u;
// Story 13.4 review P11: reject hidden-dotfile basenames (e.g. `.hidden.png`, `..png`).
const HIDDEN_DOTFILE_PATTERN = /^\./;

/** Per-kind correlation rules for optional metadata fields (Story 13.4 review P5). */
const KIND_PAGE_COUNT_VALID: ReadonlySet<AttachmentKind> = new Set(['doc']);
const KIND_DURATION_VALID: ReadonlySet<AttachmentKind> = new Set(['audio', 'video']);
const KIND_DIMENSIONS_VALID: ReadonlySet<AttachmentKind> = new Set(['img', 'video']);

/**
 * Canonicalize a MIME string before storage (Story 13.4 review P6). Strips
 * RFC 6838 parameters (`; charset=…`), trims whitespace, and lowercases.
 * Story 13.3's upload route emits canonical MIMEs already; this normalizes
 * hand-crafted MCP-tool calls that might forward a `Content-Type` header
 * value verbatim.
 */
function canonicalizeMime(mime: string): string {
  return mime.split(';', 1)[0]!.trim().toLowerCase();
}

/**
 * Story 14.4 review patch P11 — sanitize ffprobe error messages before
 * logging. `extractAvMetadata`'s exit-error message is `ffprobe exited with
 * code N: <stderr>` and ffprobe's stderr commonly includes the absolute
 * file path: `/Users/.../private-file.m4a: Invalid data found...`. The
 * privacy floor (spec) says NEVER log path/filename. This strips
 * - the dataRoot prefix (replaces with `<data_repo>`)
 * - any other absolute path-looking fragments (replaces with `<path>`)
 * Tradeoff: may over-redact (e.g., a path appearing in a tool name); the
 * cost of a less-detailed error message is worth the privacy floor.
 */
function sanitizeFfprobeError(message: string, dataRoot: string): string {
  // Story 26.5: ffprobe may read a signed URL (a bearer link): never let it reach a log.
  let out = message.replace(/https?:\/\/\S+/gi, '<url>');
  if (dataRoot.length > 0) {
    out = out.split(dataRoot).join('<data_repo>');
  }
  // Strip POSIX-absolute paths (`/Users/...`, `/tmp/...`, `/var/...`)
  // and Windows-absolute paths (`C:\Users\...`). Be conservative — only
  // greedy-match up to common boundary chars to avoid mangling normal text.
  out = out.replace(/(?:[A-Za-z]:[\\/]|\/)[^\s:'"]{3,}/g, '<path>');
  return out;
}

export interface CreateAttachmentArgs {
  attachment_id: string;
  kind: AttachmentKind;
  mime: string;
  /**
   * Story 26.4 — where the uploaded binary is: `blob` (the blob store, keyed
   * by sha256; no local_path) or `git` (the file at local_path). Absent on
   * proposals staged before 26.4, which are all git.
   */
  storage?: 'blob' | 'git';
  /** git uploads only. */
  local_path?: string;
  sha256: string;
  size_bytes: number;
  original_filename?: string;
  page_count?: number;
  duration_seconds?: number;
  width_px?: number;
  height_px?: number;
  extracted_text_sha256?: string;
}

export interface CreateAttachmentPayload extends CreateAttachmentArgs {
  created_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  created_at: string;
}

const argsSchema: JsonSchemaFragment = {
  type: 'object',
  properties: {
    attachment_id: { type: 'string', pattern: AT_ID_PATTERN.source },
    kind: { type: 'string', enum: ['img', 'doc', 'audio', 'video', 'text', 'gedcom', 'bin'] },
    mime: { type: 'string', minLength: 1 },
    storage: { type: 'string', enum: ['blob', 'git'], description: 'Story 26.4 — from upload_attachment: blob (no local_path) or git (with local_path). Defaults to blob when local_path is absent.' },
    local_path: { type: 'string', pattern: LOCAL_PATH_PATTERN.source },
    sha256: { type: 'string', pattern: SHA256_PATTERN.source },
    size_bytes: { type: 'integer', minimum: 1 },
    original_filename: {
      type: 'string',
      maxLength: ORIGINAL_FILENAME_MAX_LENGTH,
    },
    page_count: { type: 'integer', minimum: 1 },
    duration_seconds: { type: 'number', minimum: 0 },
    width_px: { type: 'integer', minimum: 1 },
    height_px: { type: 'integer', minimum: 1 },
    extracted_text_sha256: { type: 'string', pattern: SHA256_PATTERN.source },
  },
  required: ['attachment_id', 'kind', 'mime', 'sha256', 'size_bytes'],
  additionalProperties: false,
};

/**
 * Stream-hash a file's content and return the hex SHA-256 digest. Streamed
 * so very large attachments (videos) don't pin the event loop.
 *
 * Used at TWO points in the lifecycle:
 *   - `validateAsync` (propose time, via fd reuse for the in-validate race)
 *   - `apply` (approve time, to close the propose→approve TOCTOU window)
 *
 * Story 13.4 review D1+P13.
 */
async function computeFileSha256(absPath: string): Promise<string> {
  const fh = await open(absPath, 'r');
  try {
    const hash = createHash('sha256');
    await pipeline(fh.createReadStream({ autoClose: false }), hash);
    return hash.digest('hex');
  } finally {
    try {
      await fh.close();
    } catch {
      // ignore — best-effort handle release
    }
  }
}

/**
 * Story 13.4 review P8: map common filesystem errno codes to 4xx Problem
 * Details instead of letting them surface as 500 with raw stderr-style
 * messages. Anything not in the allowlist re-throws so `stageOperation`'s
 * catch can convert it to `internalProblem` (which logs but does not leak).
 */
function mapFsError(
  err: NodeJS.ErrnoException,
  ectx: {
    ctx: ServerContext;
    requestId: string;
    provenance: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  },
): ProblemDetails {
  const code = err.code;
  const knownCodes: ReadonlySet<string> = new Set([
    'EACCES',
    'EPERM',
    'EMFILE',
    'ENFILE',
    'EIO',
    'ENAMETOOLONG',
    'EISDIR',
    'ENOTDIR',
    'ELOOP',
  ]);
  ectx.ctx.logger.warn(
    {
      request_id: ectx.requestId,
      errno_code: code,
      raw_message: err.message,
      provenance: provenanceLogString(ectx.provenance),
    },
    'create_attachment_validate_failed: fs_error',
  );
  if (code !== undefined && knownCodes.has(code)) {
    return problem({
      type: ERROR_TYPES.validation,
      title: 'Attachment binary unreadable',
      status: 400,
      detail: `create_attachment: filesystem rejected the read (${code}). Verify the binary at local_path is readable and not a directory or special file.`,
      requestId: ectx.requestId,
    });
  }
  // Unknown errno — let stageOperation's catch convert to internalProblem.
  throw err;
}

/** Pino-friendly provenance string for log lines (avoids dumping the full envelope). */
function provenanceLogString(p: {
  kind: 'agent';
  model: string;
  version: string;
  prompt_template_id: string;
}): string {
  return `agent:${p.model}@${p.version}/${p.prompt_template_id}`;
}

type ExtractionOutcome =
  | { status: 'not_applicable' }
  | { status: 'succeeded'; result: PdfExtractResult }
  | { status: 'pending'; enqueue: true }
  | { status: 'failed'; error: ExtractError };

interface ApplyInputs {
  avFm: AVMetadata;
  outcome: ExtractionOutcome;
  extractionStart: number;
  /** git uploads: the file identity checked before reusing a prepared result. Blob content is immutable (no identity needed). */
  identity?: { absPath: string; fileStat: { size: number; mtimeMs: number; ino: number } };
}

/** Story 26.4 — the record fields the content accessor needs, from a payload. */
function contentRecord(payload: CreateAttachmentPayload): Record<string, unknown> {
  return {
    id: payload.attachment_id,
    storage: payload.storage ?? 'git',
    ...(payload.local_path !== undefined ? { local_path: payload.local_path } : {}),
    sha256: payload.sha256,
    size_bytes: payload.size_bytes,
    ...(payload.original_filename !== undefined ? { original_filename: payload.original_filename } : {}),
  };
}

/**
 * Story 26.4 — validate a blob upload at propose time: a store is configured
 * and holds the blob, complete and of the declared size. (No re-hash: the
 * store verified the bytes against sha256 on put.)
 */
async function validateBlobUpload(
  args: CreateAttachmentArgs,
  ectx: { ctx: ServerContext; requestId: string; provenance: { kind: 'agent'; model: string; version: string; prompt_template_id: string } },
): Promise<ProblemDetails | null> {
  const store = ectx.ctx.blobStore;
  if (!store) {
    return validationProblem(ectx.requestId, 'create_attachment: this attachment is a blob upload, but no blob store is configured on this server');
  }
  const found = await store.stat(args.sha256);
  if (!found || found.size !== args.size_bytes) {
    ectx.ctx.logger.warn(
      { request_id: ectx.requestId, attachment_id: args.attachment_id, provenance: provenanceLogString(ectx.provenance), found_size: found?.size ?? null },
      'create_attachment_validate_failed: blob_not_found',
    );
    return problem({
      type: ERROR_TYPES.validation,
      title: 'Attachment binary not found',
      status: 400,
      detail: found
        ? `create_attachment: the blob store holds ${found.size} bytes for this sha256, but size_bytes=${args.size_bytes} was declared`
        : 'create_attachment: upload not found in the blob store. Did upload_attachment succeed?',
      requestId: ectx.requestId,
    });
  }
  // Review fix: kind and MIME must be what upload_attachment detected for
  // these bytes (the same sniff), not whatever the caller claims — a stored
  // PDF can't become an image record (dedupe lets any stored sha be claimed).
  const sniffMismatch = await sniffStoredBlob(store, args.sha256, args.kind, args.mime);
  if (sniffMismatch) {
    ectx.ctx.logger.warn(
      { request_id: ectx.requestId, attachment_id: args.attachment_id, provenance: provenanceLogString(ectx.provenance) },
      'create_attachment_validate_failed: blob_type_mismatch',
    );
    return validationProblem(ectx.requestId, `create_attachment: ${sniffMismatch}`);
  }
  return null;
}

const TEXT_FALLBACK_KINDS: ReadonlySet<string> = new Set(['text', 'gedcom']);

/** Sniff a stored blob's first bytes as upload_attachment does; a mismatch message, or null when kind and MIME agree. */
async function sniffStoredBlob(store: NonNullable<ServerContext['blobStore']>, sha256: string, kind: string, mime: string): Promise<string | null> {
  const source = await store.get(sha256);
  let detected: { mime: string } | null;
  try {
    const sniffed = await detectMimeFromStream(source);
    detected = sniffed.detected;
    sniffed.passthrough.destroy();
  } finally {
    source.destroy();
  }
  const claimed = mime.split(';', 1)[0]!.trim().toLowerCase();
  if (detected) {
    const detectedKind = kindForMime(detected.mime);
    if (detected.mime !== claimed || detectedKind !== kind) {
      return `the stored file is ${detected.mime} (kind ${detectedKind ?? 'none'}), but kind=${kind} mime=${claimed} was declared; pass the kind and mime upload_attachment returned`;
    }
    return null;
  }
  if (!TEXT_FALLBACK_KINDS.has(kind) || kindForMime(claimed) !== kind) {
    return `the stored file has no recognisable format, which only text and gedcom kinds allow (kind=${kind} mime=${claimed} was declared)`;
  }
  return null;
}

/** Review fix: at approve, the blob must still be in the store (it may have been deleted since the proposal). */
async function assertBlobPresent(payload: CreateAttachmentPayload, ctx: ServerContext): Promise<void> {
  if (payload.storage !== 'blob') return;
  if (!ctx.blobStore) throw new AttachmentContentError('no_store', `${payload.attachment_id} is a blob upload, but no blob store is configured`);
  const found = await ctx.blobStore.stat(payload.sha256);
  if (!found) throw new BlobNotFoundError(payload.sha256);
  if (found.size !== payload.size_bytes) {
    throw new Error(`create_attachment.apply: the blob store holds ${found.size} bytes for this sha256, but the proposal says ${payload.size_bytes}; refusing to commit`);
  }
}

/**
 * The expensive part of approving an attachment: symlink check, SHA-256
 * re-verify (TOCTOU guard), ffprobe metadata and sync PDF text extraction.
 *
 * Story 25.2 review: this runs BEFORE the repo write lock is taken (via
 * `prepareApply`), so a bulk chunk of attachments doesn't hold the lock for
 * minutes. Inside the lock, `apply` reuses the result only if the file is
 * provably unchanged (same inode, size and mtime); otherwise it recomputes.
 */
async function computeApplyInputs(payload: CreateAttachmentPayload, ctx: ServerContext): Promise<ApplyInputs> {
    // Story 26.4 — how this attachment's bytes are reached: a checked repo file
    // (git) or the blob store through the content accessor (blob).
    // Story 26.5 review: for ffprobe ONLY — the input is a local path or a signed
    // URL (a bearer link: never log it; `sanitizeFfprobeError` scrubs URLs).
    let withProbeInput: <T>(fn: (input: { kind: 'path'; path: string } | { kind: 'url'; url: string }) => Promise<T>) => Promise<T>;
    let pdfSource: () => Promise<string | Buffer>;
    let identity: ApplyInputs['identity'];
    let dataRoot = path.resolve(ctx.dataRepoRoot);
    if (payload.storage === 'blob') {
      await assertBlobPresent(payload, ctx);
      const record = contentRecord(payload);
      // Story 26.5: a local copy or a signed URL, never a whole-file copy unless there is no other way.
      withProbeInput = (fn) => withAttachmentSource(ctx, record, fn, { signedUrlSeconds: ctx.signedUrlMediaSeconds ?? 21_600 });
      pdfSource = () => readAttachmentBuffer(ctx, record, { maxBytes: 10 * 1024 * 1024 });
    } else {
    const localPath = payload.local_path;
    if (localPath === undefined) throw new Error('create_attachment.apply: a git attachment payload has no local_path');
    // Story 13.4 review D1/P13: re-verify SHA-256 at apply time. Closes the
    // propose→approve TOCTOU window — the file on disk may have been
    // replaced, truncated, or symlink-redirected during the (potentially
    // long) review-queue dwell. Throwing here causes withTransaction to
    // roll back the canonical-store commit + SQLite update; the staged
    // write remains in `proposed` so the curator can re-evaluate.
    dataRoot = await realpath(ctx.dataRepoRoot).catch(() =>
      path.resolve(ctx.dataRepoRoot),
    );
    const absPath = path.resolve(dataRoot, localPath);
    // Defense-in-depth: a symlink swap during the review window must not
    // hash an arbitrary external file. Reject any symlink at apply time
    // (validateAsync already rejected at propose time; this is the second
    // check across the TOCTOU window).
    const linkStat = await lstat(absPath);
    if (linkStat.isSymbolicLink()) {
      throw new Error(
        `create_attachment.apply: local_path '${localPath}' became a symlink between propose and approve; refusing to commit`,
      );
    }
    const st = await stat(absPath);
    const actualSha = await computeFileSha256(absPath);
    if (actualSha !== payload.sha256) {
      throw new Error(
        `create_attachment.apply: SHA-256 mismatch — file at '${localPath}' changed between propose and approve (${payload.sha256} declared, ${actualSha} actual at apply time)`,
      );
    }
    withProbeInput = (fn) => fn({ kind: 'path', path: absPath });
    pdfSource = async () => absPath;
    identity = { absPath, fileStat: { size: st.size, mtimeMs: st.mtimeMs, ino: st.ino } };
    }

    // Story 14.4 — Optional audio/video metadata extraction via ffprobe.
    // Gated on `ctx.ffprobeStatus.available === true`. Best-effort — any
    // throw or timeout leaves fields unset; the entity still writes. No
    // impact on Story 14.3's `extraction_status` (that's PDF-only).
    let avFm: AVMetadata = {};
    if (
      (payload.kind === 'audio' || payload.kind === 'video') &&
      ctx.ffprobeStatus?.available === true
    ) {
      // Review patch P1 (AC7) — explicit realpath + containment defense
      // mirroring Story 14.3 patch P13 in extraction-queue.ts. The
      // upstream `absPath` is already realpath-resolved (line ~650) and
      // the SHA re-verify above proves the path actually points at the
      // legitimate binary, but defense-in-depth says assert containment
      // explicitly. Reject if the resolved path escapes `dataRoot`.
      if (identity && identity.absPath !== dataRoot && !identity.absPath.startsWith(dataRoot + path.sep)) {
        ctx.logger.warn(
          {
            attachment_id: payload.attachment_id,
            msg: 'ffprobe_skipped',
            reason: 'path_escapes_data_repo_root',
          },
          'ffprobe_skipped: containment check failed; entity tampered?',
        );
      } else {
        const ffprobeStart = performance.now();
        try {
          // Story 35.19: run the binary the startup probe found (never a PATH re-search).
          const ffprobePath = ctx.ffprobeStatus.binary_path;
          avFm = await withProbeInput((input) =>
            extractAvMetadata(input.kind === 'path' ? input.path : input.url, { timeoutMs: 30_000, ffprobePath }),
          );
          // Review patch P7 (M4) — cover-art width/height pollution. MP3s
          // with embedded cover art expose a video stream `streams[0]`
          // with real JPEG dimensions; the entity would get spurious
          // `width_px`/`height_px`. Filter for audio kind.
          if (payload.kind === 'audio') {
            delete avFm.width_px;
            delete avFm.height_px;
          }
          const fieldsPopulated = Object.keys(avFm);
          ctx.logger.info(
            {
              msg: 'ffprobe_done',
              attachment_id: payload.attachment_id,
              status: 'succeeded',
              duration_ms: Math.round(performance.now() - ffprobeStart),
              fields_populated: fieldsPopulated,
            },
            'ffprobe_done',
          );
        } catch (err) {
          // Review patch P11 (L11) — sanitize error message to remove
          // absPath fragments that ffprobe's stderr may have leaked
          // ("/Users/.../private-file.m4a: Invalid data..."). Strip
          // anything that looks like an absolute path.
          const rawMessage = err instanceof Error ? err.message : String(err);
          const message = sanitizeFfprobeError(rawMessage, dataRoot);
          ctx.logger.warn(
            {
              msg: 'ffprobe_failed',
              attachment_id: payload.attachment_id,
              error_message: message,
              duration_ms: Math.round(performance.now() - ffprobeStart),
            },
            'ffprobe_failed',
          );
          // best-effort: leave avFm = {}; continue
        }
      }
    }

    // Story 14.3 — PDF text extraction for `kind === 'doc'`.
    // Routing (review patch P10/P11 — drop caller's untrusted page_count from
    // the gate; size_bytes alone decides sync vs deferred):
    //   - kind !== 'doc'          → extraction_status: 'not_applicable'
    //   - kind === 'doc' + small  → sync extract; write FTS rows; status='succeeded'
    //   - kind === 'doc' + large  → status='pending'; enqueue post-tx
    //   - TOO_MANY_PAGES on sync  → re-route to 'pending' (P9 — small-by-size
    //                               PDF with actual >50 pages doesn't fail;
    //                               the queue path can handle up to 200 pages)
    //   - extraction throws (else) → status='failed' + extraction_error
    //
    // unpdf MUST run BEFORE `tx.writeEntity` (and BEFORE we start collecting
    // tx mutations) so the multi-second extraction doesn't hold the SQLite
    // write lock. The tx body only fires the cheap INSERTs.
    const PDF_SIZE_THRESHOLD = 10 * 1024 * 1024; // 10 MiB
    const MAX_PAGES_SYNC_AND_QUEUE = 200; // unified (P12)
    const extractionStart = performance.now();
    let outcome: ExtractionOutcome;

    if (payload.kind !== 'doc') {
      outcome = { status: 'not_applicable' };
    } else {
      const isLarge = payload.size_bytes > PDF_SIZE_THRESHOLD;
      if (isLarge) {
        outcome = { status: 'pending', enqueue: true };
      } else {
        try {
          const result = await extractPdfText(await pdfSource(), {
            timeoutMs: 30_000,
            maxPages: MAX_PAGES_SYNC_AND_QUEUE,
          });
          outcome = { status: 'succeeded', result };
        } catch (err) {
          const extractErr =
            err instanceof ExtractError
              ? err
              : new ExtractError(
                  'UNKNOWN',
                  err instanceof Error ? err.message : String(err),
                );
          // P9 — TOO_MANY_PAGES on the sync path re-routes to pending so the
          // queue (with the same cap, but no time-budget contention against
          // the request thread) can re-try. Story 26.4 review: so does a blob
          // store that is unreachable right now (temporary, not a bad PDF).
          if (extractErr.code === 'TOO_MANY_PAGES' || err instanceof BlobUnavailableError) {
            outcome = { status: 'pending', enqueue: true };
          } else {
            outcome = { status: 'failed', error: extractErr };
          }
        }
      }
    }

  return {
    avFm,
    outcome,
    extractionStart,
    ...(identity ? { identity } : {}),
  };
}

const PREPARED_TTL_MS = 15 * 60_000;
const prepared = new Map<string, { inputs: ApplyInputs; expires: number }>();
const preparedKey = (p: CreateAttachmentPayload): string => `${p.attachment_id}:${p.sha256}:${p.storage ?? 'git'}:${p.local_path ?? ''}`;

/** Take a prepared result if it still matches the file on disk (cheap stat checks). */
async function takePreparedInputs(payload: CreateAttachmentPayload): Promise<ApplyInputs | undefined> {
  const key = preparedKey(payload);
  const entry = prepared.get(key);
  if (!entry) return undefined;
  prepared.delete(key);
  if (entry.expires < Date.now()) return undefined;
  // Story 26.4 — blob content is immutable (keyed by sha256): nothing can have changed.
  const identity = entry.inputs.identity;
  if (!identity) return entry.inputs;
  try {
    const link = await lstat(identity.absPath);
    if (link.isSymbolicLink()) return undefined;
    const { size, mtimeMs, ino } = identity.fileStat;
    if (link.size !== size || link.mtimeMs !== mtimeMs || link.ino !== ino) return undefined;
  } catch {
    return undefined;
  }
  return entry.inputs;
}

export const createAttachmentOperation: OperationDefinition<
  CreateAttachmentArgs,
  CreateAttachmentPayload
> = {
  name: 'create_attachment',
  description:
    'Story 13.4 — Register an already-uploaded binary as a first-class Attachment entity. Pair with `POST /api/upload_attachment` (HTTP side-channel for the binary). `target_entity` chaining lands in Story 13.6.',
  argsSchema,

  parseArgs(input, requestId): CreateAttachmentArgs | ProblemDetails {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return validationProblem(requestId, 'create_attachment: args must be an object');
    }
    const v = input as Record<string, unknown>;

    // Story 13.4 AC #11 + review P10: forward-compat — reject target_entity
    // and role with stable language (no Story-number leakage into API surface).
    if (v.target_entity !== undefined) {
      return validationProblem(
        requestId,
        'create_attachment: target_entity chaining is not supported in this release. Call create_attachment, then attach_to_entity separately.',
      );
    }
    if (v.role !== undefined) {
      return validationProblem(
        requestId,
        'create_attachment: role belongs to attach_to_entity, not create_attachment. Pass `role` when calling attach_to_entity.',
      );
    }

    // Required: attachment_id
    if (typeof v.attachment_id !== 'string' || !AT_ID_PATTERN.test(v.attachment_id)) {
      return validationProblem(
        requestId,
        'create_attachment: attachment_id must match AT-<ULID> (the value returned by POST /api/upload_attachment)',
      );
    }
    // Required: kind
    if (typeof v.kind !== 'string' || !isAttachmentKind(v.kind)) {
      return validationProblem(
        requestId,
        "create_attachment: kind must be one of 'img', 'doc', 'audio', 'video', 'text', 'gedcom', 'bin'",
      );
    }
    const kind = v.kind;
    // Required: mime
    if (typeof v.mime !== 'string' || v.mime.length === 0) {
      return validationProblem(
        requestId,
        'create_attachment: mime must be a non-empty string',
      );
    }
    if (!isAllowedMime(kind, v.mime)) {
      return validationProblem(
        requestId,
        `create_attachment: mime '${v.mime}' is not in the allowlist for kind '${kind}' (KIND_RULES.${kind}.mimes)`,
      );
    }
    // Story 13.4 review P6: canonicalize mime before storage.
    const canonicalMime = canonicalizeMime(v.mime);
    // Story 26.4 — storage: blob (no local_path) or git (local_path required).
    if (v.storage !== undefined && v.storage !== 'blob' && v.storage !== 'git') {
      return validationProblem(requestId, "create_attachment: storage must be 'blob' or 'git' (as returned by upload_attachment)");
    }
    const storage: 'blob' | 'git' = v.storage === 'blob' || v.storage === 'git' ? v.storage : v.local_path === undefined ? 'blob' : 'git';
    if (storage === 'blob' && v.local_path !== undefined) {
      return validationProblem(requestId, 'create_attachment: a blob attachment has no local_path (pass what upload_attachment returned)');
    }
    let local_path: string | undefined;
    if (storage === 'git') {
    // Required for git: local_path
    if (typeof v.local_path !== 'string' || !LOCAL_PATH_PATTERN.test(v.local_path)) {
      return validationProblem(
        requestId,
        "create_attachment: local_path must match 'attachments/<kind>/<basename>.<ext>' with kind in {img,doc,audio,video,text,gedcom,bin}",
      );
    }
    local_path = v.local_path;
    // local_path's directory segment must match the declared kind.
    const expectedDirPrefix = `attachments/${kind}/`;
    if (!local_path.startsWith(expectedDirPrefix)) {
      return validationProblem(
        requestId,
        `create_attachment: local_path directory '${local_path.split('/').slice(0, 2).join('/')}/' does not match declared kind '${kind}' (expected '${expectedDirPrefix}')`,
      );
    }
    // Story 13.4 review P11: reject hidden-dotfile basenames.
    const basename = path.basename(local_path);
    if (HIDDEN_DOTFILE_PATTERN.test(basename)) {
      return validationProblem(
        requestId,
        `create_attachment: local_path basename '${basename}' is a hidden dotfile (leading '.'). Hidden files are not permitted as Attachment binaries.`,
      );
    }
    // Extension must be in the kind's allowlist (or kind is 'bin' — accepts any).
    const ext = path.extname(local_path).toLowerCase();
    if (!isAllowedExt(kind, ext)) {
      return validationProblem(
        requestId,
        `create_attachment: local_path extension '${ext}' is not in the allowlist for kind '${kind}' (KIND_RULES.${kind}.exts)`,
      );
    }
    }
    // Required: sha256
    if (typeof v.sha256 !== 'string' || !SHA256_PATTERN.test(v.sha256)) {
      return validationProblem(
        requestId,
        'create_attachment: sha256 must be 64 lowercase hex chars',
      );
    }
    // Required: size_bytes
    if (
      typeof v.size_bytes !== 'number' ||
      !Number.isInteger(v.size_bytes) ||
      v.size_bytes < 1
    ) {
      return validationProblem(
        requestId,
        'create_attachment: size_bytes must be a positive integer',
      );
    }
    // Story 13.4 review P2: enforce per-kind hard cap so an AI peer can't
    // hand-craft args with `size_bytes` above the upload route's ceiling.
    const hardCap = KIND_RULES[kind].hard_max;
    if (v.size_bytes > hardCap) {
      return validationProblem(
        requestId,
        `create_attachment: size_bytes=${v.size_bytes} exceeds the ${kind} hard cap of ${hardCap} bytes (KIND_RULES.${kind}.hard_max)`,
      );
    }

    const out: CreateAttachmentArgs = {
      attachment_id: v.attachment_id,
      kind,
      mime: canonicalMime,
      storage,
      ...(local_path !== undefined ? { local_path } : {}),
      sha256: v.sha256,
      size_bytes: v.size_bytes,
    };

    // Optional: original_filename
    if (v.original_filename !== undefined) {
      if (typeof v.original_filename !== 'string') {
        return validationProblem(
          requestId,
          'create_attachment: original_filename must be a string',
        );
      }
      if (v.original_filename.length === 0) {
        return validationProblem(
          requestId,
          'create_attachment: original_filename must be a non-empty string',
        );
      }
      if (v.original_filename.length > ORIGINAL_FILENAME_MAX_LENGTH) {
        return validationProblem(
          requestId,
          `create_attachment: original_filename must be ≤${ORIGINAL_FILENAME_MAX_LENGTH} chars`,
        );
      }
      // Story 13.4 review P7: reject Unicode format/control category code points
      // (RTL override U+202E, ZWJ U+200D, bidi formatting, etc.) — closes
      // filename-spoofing surface beyond what an ASCII control-char check covers.
      if (UNSAFE_FILENAME_CHARS_PATTERN.test(v.original_filename)) {
        return validationProblem(
          requestId,
          'create_attachment: original_filename must not contain NUL, ASCII controls, or Unicode format/control code points (e.g., U+202E RTL override, U+200D ZWJ)',
        );
      }
      out.original_filename = v.original_filename;
    }
    // Optional: page_count — only valid for kind: 'doc' (Story 13.4 review P5).
    if (v.page_count !== undefined) {
      if (typeof v.page_count !== 'number' || !Number.isInteger(v.page_count) || v.page_count < 1) {
        return validationProblem(
          requestId,
          'create_attachment: page_count must be a positive integer',
        );
      }
      if (!KIND_PAGE_COUNT_VALID.has(kind)) {
        return validationProblem(
          requestId,
          `create_attachment: page_count is only valid for kind 'doc' (got '${kind}')`,
        );
      }
      out.page_count = v.page_count;
    }
    // Optional: duration_seconds — only valid for kind: 'audio' or 'video'.
    if (v.duration_seconds !== undefined) {
      if (
        typeof v.duration_seconds !== 'number' ||
        !Number.isFinite(v.duration_seconds) ||
        v.duration_seconds < 0
      ) {
        return validationProblem(
          requestId,
          'create_attachment: duration_seconds must be a non-negative finite number',
        );
      }
      if (!KIND_DURATION_VALID.has(kind)) {
        return validationProblem(
          requestId,
          `create_attachment: duration_seconds is only valid for kinds 'audio' and 'video' (got '${kind}')`,
        );
      }
      out.duration_seconds = v.duration_seconds;
    }
    // Optional: width_px — only valid for kind: 'img' or 'video'.
    if (v.width_px !== undefined) {
      if (typeof v.width_px !== 'number' || !Number.isInteger(v.width_px) || v.width_px < 1) {
        return validationProblem(
          requestId,
          'create_attachment: width_px must be a positive integer',
        );
      }
      if (!KIND_DIMENSIONS_VALID.has(kind)) {
        return validationProblem(
          requestId,
          `create_attachment: width_px is only valid for kinds 'img' and 'video' (got '${kind}')`,
        );
      }
      out.width_px = v.width_px;
    }
    // Optional: height_px — only valid for kind: 'img' or 'video'.
    if (v.height_px !== undefined) {
      if (typeof v.height_px !== 'number' || !Number.isInteger(v.height_px) || v.height_px < 1) {
        return validationProblem(
          requestId,
          'create_attachment: height_px must be a positive integer',
        );
      }
      if (!KIND_DIMENSIONS_VALID.has(kind)) {
        return validationProblem(
          requestId,
          `create_attachment: height_px is only valid for kinds 'img' and 'video' (got '${kind}')`,
        );
      }
      out.height_px = v.height_px;
    }
    // Optional: extracted_text_sha256
    if (v.extracted_text_sha256 !== undefined) {
      if (
        typeof v.extracted_text_sha256 !== 'string' ||
        !SHA256_PATTERN.test(v.extracted_text_sha256)
      ) {
        return validationProblem(
          requestId,
          'create_attachment: extracted_text_sha256 must be 64 lowercase hex chars',
        );
      }
      out.extracted_text_sha256 = v.extracted_text_sha256;
    }

    return out;
  },

  async validateAsync(args, ectx): Promise<ProblemDetails | null> {
    // Story 13.4 review P4: reject caller-supplied AT-ULID collisions with
    // existing Attachment entities. Catches the case where a peer
    // verbatim-forwards a stale attachment_id from a previous upload.
    const existing = getEntityRow(ectx.ctx.index, args.attachment_id);
    if (existing) {
      ectx.ctx.logger.warn(
        {
          request_id: ectx.requestId,
          attachment_id: args.attachment_id,
          provenance: provenanceLogString(ectx.provenance),
        },
        'create_attachment_validate_failed: id_collision',
      );
      return problem({
        type: ERROR_TYPES.conflict,
        title: 'Attachment ID already in use',
        status: 409,
        detail: `create_attachment: attachment_id '${args.attachment_id}' already names an existing entity. Mint a fresh upload via POST /api/upload_attachment.`,
        requestId: ectx.requestId,
      });
    }

    // Story 26.4 — a blob upload: the store must have it, complete and of the
    // declared size. The store verified the bytes against sha256 on put, so
    // there is nothing to re-hash.
    if (args.storage === 'blob') return validateBlobUpload(args, ectx);
    if (args.local_path === undefined) {
      return validationProblem(ectx.requestId, 'create_attachment: a git attachment needs local_path');
    }

    // Story 13.4 review P1: resolve realpath on BOTH the data root and the
    // target path so symlinked subtrees (or a symlinked data_repo_root)
    // can't bypass the lexical containment check. Then use lstat to detect
    // any symlink at local_path itself and reject it before stat() would
    // follow it.
    let realDataRoot: string;
    try {
      realDataRoot = await realpath(ectx.ctx.dataRepoRoot);
    } catch {
      realDataRoot = path.resolve(ectx.ctx.dataRepoRoot);
    }
    const declaredAbsPath = path.resolve(realDataRoot, args.local_path);
    const attachmentsRoot =
      path.join(realDataRoot, 'attachments') + path.sep;
    if (!declaredAbsPath.startsWith(attachmentsRoot)) {
      return validationProblem(
        ectx.requestId,
        'create_attachment: resolved local_path escapes the attachments/ subtree',
      );
    }
    // Symlink rejection — lstat does NOT follow symlinks.
    try {
      const linkStat = await lstat(declaredAbsPath);
      if (linkStat.isSymbolicLink()) {
        ectx.ctx.logger.warn(
          {
            request_id: ectx.requestId,
            attachment_id: args.attachment_id,
            local_path: args.local_path,
            provenance: provenanceLogString(ectx.provenance),
          },
          'create_attachment_validate_failed: symlink_rejected',
        );
        return validationProblem(
          ectx.requestId,
          `create_attachment: local_path '${args.local_path}' is a symbolic link; symlinks are not permitted as Attachment binaries`,
        );
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        ectx.ctx.logger.warn(
          {
            request_id: ectx.requestId,
            attachment_id: args.attachment_id,
            local_path: args.local_path,
            provenance: provenanceLogString(ectx.provenance),
          },
          'create_attachment_validate_failed: file_not_found',
        );
        return problem({
          type: ERROR_TYPES.validation,
          title: 'Attachment binary not found',
          status: 400,
          detail: `create_attachment: no file at '${args.local_path}'. Did POST /api/upload_attachment succeed?`,
          requestId: ectx.requestId,
        });
      }
      return mapFsError(err as NodeJS.ErrnoException, ectx);
    }

    // Story 13.4 review P3: open ONCE, then stat-via-fd and stream-hash-via-fd.
    // Closes the in-validateAsync race where the file could be replaced
    // between a separate stat() call and createReadStream() open.
    let fh: FileHandle | null = null;
    let actualSha: string;
    let statsSize: number;
    try {
      fh = await open(declaredAbsPath, 'r');
      const fdStats = await fh.stat();
      if (!fdStats.isFile()) {
        return validationProblem(
          ectx.requestId,
          `create_attachment: local_path '${args.local_path}' is not a regular file`,
        );
      }
      statsSize = fdStats.size;
      const hash = createHash('sha256');
      await pipeline(fh.createReadStream({ autoClose: false }), hash);
      actualSha = hash.digest('hex');
    } catch (err) {
      return mapFsError(err as NodeJS.ErrnoException, ectx);
    } finally {
      if (fh !== null) {
        try {
          await fh.close();
        } catch {
          // ignore — best-effort handle release
        }
      }
    }

    if (statsSize !== args.size_bytes) {
      ectx.ctx.logger.warn(
        {
          request_id: ectx.requestId,
          attachment_id: args.attachment_id,
          declared_size: args.size_bytes,
          actual_size: statsSize,
          provenance: provenanceLogString(ectx.provenance),
        },
        'create_attachment_validate_failed: size_mismatch',
      );
      return problem({
        type: ERROR_TYPES.validation,
        title: 'size_bytes mismatch',
        status: 400,
        detail: `create_attachment: declared size_bytes=${args.size_bytes} but file on disk is ${statsSize} bytes`,
        requestId: ectx.requestId,
      });
    }

    if (actualSha !== args.sha256) {
      ectx.ctx.logger.warn(
        {
          request_id: ectx.requestId,
          attachment_id: args.attachment_id,
          declared_sha: args.sha256,
          actual_sha: actualSha,
          provenance: provenanceLogString(ectx.provenance),
        },
        'create_attachment_validate_failed: sha_mismatch',
      );
      return problem({
        type: ERROR_TYPES.validation,
        title: 'SHA-256 mismatch',
        status: 400,
        detail: `create_attachment: ${args.sha256} declared, ${actualSha} actual`,
        requestId: ectx.requestId,
      });
    }
    return null;
  },

  buildPayload(args, ectx): CreateAttachmentPayload {
    return {
      attachment_id: args.attachment_id,
      kind: args.kind,
      mime: args.mime,
      // Review fix: with no store, a git payload stays byte-for-byte as before (no storage key).
      ...(args.storage === 'blob' || (args.storage !== undefined && ectx.ctx.blobStore !== undefined) ? { storage: args.storage } : {}),
      ...(args.local_path !== undefined ? { local_path: args.local_path } : {}),
      sha256: args.sha256,
      size_bytes: args.size_bytes,
      ...(args.original_filename !== undefined
        ? { original_filename: args.original_filename }
        : {}),
      ...(args.page_count !== undefined ? { page_count: args.page_count } : {}),
      ...(args.duration_seconds !== undefined ? { duration_seconds: args.duration_seconds } : {}),
      ...(args.width_px !== undefined ? { width_px: args.width_px } : {}),
      ...(args.height_px !== undefined ? { height_px: args.height_px } : {}),
      ...(args.extracted_text_sha256 !== undefined
        ? { extracted_text_sha256: args.extracted_text_sha256 }
        : {}),
      created_by: ectx.provenance,
      created_at: ectx.ctx.now(),
    };
  },

  targetEntity(): string | null {
    // create_attachment creates a new entity; no pre-existing target.
    return null;
  },

  /**
   * Story 25.2 review: run the expensive checks and extraction before the
   * approval takes the repo write lock. Failures are not cached: `apply`
   * then recomputes inside the lock and fails the transaction as before.
   */
  async prepareApply(payload: CreateAttachmentPayload, ctx: ServerContext): Promise<void> {
    try {
      const inputs = await computeApplyInputs(payload, ctx);
      const now = Date.now();
      for (const [k, v] of prepared) if (v.expires < now) prepared.delete(k);
      prepared.set(preparedKey(payload), { inputs, expires: now + PREPARED_TTL_MS });
    } catch {
      // not cached — apply recomputes and reports the error inside the transaction
    }
  },

  async apply(
    tx: TransactionContext,
    payload: CreateAttachmentPayload,
    ctx: ServerContext,
  ): Promise<void> {
    const preparedInputs = await takePreparedInputs(payload);
    // A prepared blob result was computed before the lock: check the blob is still there.
    if (preparedInputs) await assertBlobPresent(payload, ctx);
    const { avFm, outcome, extractionStart } = preparedInputs ?? (await computeApplyInputs(payload, ctx));

    // Story 26.4 — record v2 for blob uploads, and for git uploads once a store
    // is configured (text stays in git); without a store, v1 exactly as before.
    const isBlob = payload.storage === 'blob';
    const v2 = isBlob || ctx.blobStore !== undefined;
    const fm = newFrontmatterBase({
      id: payload.attachment_id,
      type: 'attachment',
      schemaVersion: v2 ? 2 : 1,
      now: ctx.now(),
      by: payload.created_by,
    });

    // Derive extraction-related frontmatter from the outcome. The caller's
    // page_count is overridden by the extraction-derived count when
    // extraction succeeded (the extractor is authoritative for PDFs).
    const extractionFm: Record<string, unknown> = { extraction_status: outcome.status };
    if (outcome.status === 'succeeded') {
      extractionFm.extracted_text_sha256 = outcome.result.textSha256;
      extractionFm.page_count = outcome.result.pageCount;
    } else if (outcome.status === 'failed') {
      extractionFm.extraction_error = outcome.error.message;
    }

    tx.writeEntity('attachment', {
      frontmatter: {
        ...fm,
        kind: payload.kind,
        mime: payload.mime,
        ...(isBlob ? { storage: 'blob' } : { ...(v2 ? { storage: 'git' } : {}), local_path: payload.local_path }),
        sha256: payload.sha256,
        size_bytes: payload.size_bytes,
        ...(payload.original_filename !== undefined
          ? { original_filename: payload.original_filename }
          : {}),
        // page_count: extraction-derived wins for doc-kind; caller-supplied
        // kept for non-doc and pending/failed cases (where extraction
        // didn't override it).
        ...(extractionFm.page_count !== undefined
          ? { page_count: extractionFm.page_count }
          : payload.page_count !== undefined
            ? { page_count: payload.page_count }
            : {}),
        // Story 14.4 — ffprobe-derived av metadata (duration/codec/bitrate/
        // width/height) overrides caller's payload when the ffprobe branch
        // ran successfully. ffprobe is authoritative; caller may have
        // supplied estimates.
        ...(avFm.duration_seconds !== undefined
          ? { duration_seconds: avFm.duration_seconds }
          : payload.duration_seconds !== undefined
            ? { duration_seconds: payload.duration_seconds }
            : {}),
        ...(avFm.width_px !== undefined
          ? { width_px: avFm.width_px }
          : payload.width_px !== undefined
            ? { width_px: payload.width_px }
            : {}),
        ...(avFm.height_px !== undefined
          ? { height_px: avFm.height_px }
          : payload.height_px !== undefined
            ? { height_px: payload.height_px }
            : {}),
        ...(avFm.codec !== undefined ? { codec: avFm.codec } : {}),
        ...(avFm.bitrate !== undefined ? { bitrate: avFm.bitrate } : {}),
        // extracted_text_sha256: extraction wins; caller's value is honored
        // only when extraction didn't run (not_applicable / pending).
        ...(extractionFm.extracted_text_sha256 !== undefined
          ? { extracted_text_sha256: extractionFm.extracted_text_sha256 }
          : payload.extracted_text_sha256 !== undefined
            ? { extracted_text_sha256: payload.extracted_text_sha256 }
            : {}),
        extraction_status: extractionFm.extraction_status,
        ...(extractionFm.extraction_error !== undefined
          ? { extraction_error: extractionFm.extraction_error }
          : {}),
      },
      body: '',
    });

    // Write FTS5 rows for the succeeded path inside the same tx (atomic).
    if (outcome.status === 'succeeded') {
      for (let i = 0; i < outcome.result.pages.length; i++) {
        const content = outcome.result.pages[i] ?? '';
        if (content.trim().length === 0) continue; // skip blank pages
        tx.upsertAttachmentText({
          attachment_id: payload.attachment_id,
          page_number: i + 1,
          content,
          sha256_of_content: outcome.result.textSha256,
        });
      }
    }

    // Story 14.3 review P3 / P7 — emit structured logs for the sync path
    // matching the queue worker's shape. Privacy floor honored — no path,
    // filename, or extracted content in the log line.
    if (outcome.status === 'succeeded') {
      ctx.logger.info(
        {
          msg: 'extraction_done',
          attachment_id: payload.attachment_id,
          status: 'succeeded',
          duration_ms: Math.round(performance.now() - extractionStart),
          page_count: outcome.result.pageCount,
        },
        'extraction_done',
      );
    } else if (outcome.status === 'failed') {
      ctx.logger.warn(
        {
          msg: 'extraction_failed',
          attachment_id: payload.attachment_id,
          error_code: outcome.error.code,
          error_message: outcome.error.message,
          duration_ms: Math.round(performance.now() - extractionStart),
        },
        'extraction_failed',
      );
    }

    // For the 'pending' path, enqueue background extraction. The queue's
    // `enqueue` is fire-and-forget — it appends to a Promise chain. The
    // queue worker may begin readEntity'ing on a microtask before
    // withTransaction's file I/O lands the entity on disk; if it does,
    // readEntity throws ENOENT, the worker logs warn + skips, and the next
    // startup's `resumePendingExtractions` re-enqueues. Documented as
    // deferred work.
    if (outcome.status === 'pending') {
      if (ctx.extractionQueue !== undefined) {
        ctx.extractionQueue.enqueue(payload.attachment_id);
      } else {
        // P18 — surface the silent-no-op in test contexts that build ctx
        // literals without the queue. The entity stays 'pending' until the
        // next clean startup's resume scanner picks it up.
        ctx.logger.warn(
          {
            attachment_id: payload.attachment_id,
            msg: 'extraction_enqueue_skipped',
          },
          'extraction_enqueue_skipped: ctx.extractionQueue is undefined; entity stays pending until next startup',
        );
      }
    }
  },
};

