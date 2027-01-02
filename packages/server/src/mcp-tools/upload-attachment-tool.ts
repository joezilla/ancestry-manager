import { Readable } from 'node:stream';
import { KIND_RULES } from '@otlet/core';
import type { ServerContext } from '../context.js';
import { problem, validationProblem, ERROR_TYPES, type ProblemDetails } from '../problem-details.js';
import { storeUploadedFile, type UploadAttachmentResult } from '../routes/upload-attachment.js';
import { MCP_UPLOAD_MAX_BYTES } from './limits.js';

/**
 * `upload_attachment` as an MCP tool.
 *
 * An AI peer on a remote MCP connection (Claude Desktop, claude.ai) cannot
 * make the multipart `POST /api/upload_attachment` side-channel request, so
 * it had no way to get a scan into the archive. This tool takes the file as
 * base64 and runs the exact same pipeline (`storeUploadedFile`): magic-byte
 * sniffing, declared-vs-detected MIME check, per-kind allowlist and size caps,
 * atomic write under `attachments/<kind>/`, SHA-256, EXIF.
 *
 * Like the HTTP route it is NOT a staged write — bytes live outside the
 * staging pipeline. The result carries what `create_attachment` needs; that
 * call (and `attach_to_entity`) are staged as usual.
 */

const MB = 1024 * 1024;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const BATCH_ID = /^[A-Za-z0-9_-]{1,100}$/;

export const UPLOAD_TOOL_DEF = {
  name: 'upload_attachment',
  description:
    `Upload a file (scan, photo, PDF, audio, text, GEDCOM) into the archive, up to ${MCP_UPLOAD_MAX_BYTES / MB} MB. ` +
    'Send the bytes as base64. The server checks the real file type from its content and stores it: in the blob store when one is configured ' +
    '(storage: blob, no local_path; text files stay in git), else under attachments/<kind>/ (storage: git, with local_path). ' +
    'It returns attachment_id, sha256, kind, mime, size_bytes, storage, local_path (git only), original_filename and batch_id. ' +
    'With file storage (R2/S3) the file is stored on the server at once and sent to file storage in the background: blob_state is queued until it arrives there, then stored; either way it is usable at once. ' +
    'This step is not staged. Next, call create_attachment with those fields verbatim (and the same _batch_id), then ' +
    'attach_to_entity to link it to a Source, Person, etc.; those two are staged and can be approved together. ' +
    'For larger files use the HTTP route POST /api/upload_attachment (multipart).',
  inputSchema: {
    type: 'object',
    properties: {
      filename: {
        type: 'string',
        minLength: 1,
        maxLength: 255,
        description: 'Original file name with extension, e.g. "st-marien-1752-p14.jpg". Sanitized for storage.',
      },
      content_base64: {
        type: 'string',
        minLength: 1,
        description: 'The file content, base64 (standard alphabet, padding optional, no data: prefix).',
      },
      mime: {
        type: 'string',
        description:
          'Optional declared MIME type. When given it must match what the content is; when omitted the detected type is used (text files: from the extension).',
      },
      _batch_id: {
        type: 'string',
        pattern: BATCH_ID.source,
        description: 'Optional batch to group this upload with its create_attachment / attach_to_entity writes.',
      },
    },
    required: ['filename', 'content_base64'],
    additionalProperties: false,
  },
} as const;

/** MIME for a text-like file from its extension (no magic bytes to sniff). */
function textMimeFromFilename(filename: string): string {
  const dot = filename.lastIndexOf('.');
  const ext = dot > 0 ? filename.slice(dot).toLowerCase() : '';
  if (ext === '.ged' || ext === '.gedcom') return 'text/vnd.familysearch.gedcom';
  if (ext === '.md') return 'text/markdown';
  if (ext === '.srt') return 'application/x-subrip';
  if (KIND_RULES.text.exts.includes(ext)) return 'text/plain';
  return '';
}

export async function executeUploadAttachmentTool(
  ctx: ServerContext,
  requestId: string,
  args: Record<string, unknown>,
): Promise<UploadAttachmentResult | ProblemDetails> {
  const { filename, content_base64: content, mime, _batch_id: batchId } = args;
  for (const k of Object.keys(args)) {
    if (!['filename', 'content_base64', 'mime', '_batch_id', '_request_id'].includes(k)) {
      return validationProblem(requestId, `upload_attachment: unknown argument '${k}'`);
    }
  }
  if (typeof filename !== 'string' || filename.trim().length === 0 || filename.length > 255) {
    return validationProblem(requestId, 'upload_attachment: filename is required (1–255 characters)');
  }
  if (filename.includes('\0')) {
    return validationProblem(requestId, 'upload_attachment: filename contains a NUL byte');
  }
  if (typeof content !== 'string' || content.length === 0) {
    return validationProblem(requestId, 'upload_attachment: content_base64 is required');
  }
  if (mime !== undefined && typeof mime !== 'string') {
    return validationProblem(requestId, 'upload_attachment: mime must be a string');
  }
  if (batchId !== undefined && (typeof batchId !== 'string' || !BATCH_ID.test(batchId))) {
    return validationProblem(requestId, `upload_attachment: _batch_id must match ${BATCH_ID.source}`);
  }

  // Size first, from the encoded length, before decoding anything.
  const compact = content.replace(/\s+/g, '');
  const approxBytes = Math.floor((compact.length * 3) / 4);
  if (approxBytes > MCP_UPLOAD_MAX_BYTES + 2) {
    return problem({
      type: ERROR_TYPES.validation,
      title: 'Payload too large',
      status: 413,
      detail: `upload_attachment: about ${(approxBytes / MB).toFixed(1)} MB; the MCP limit is ${MCP_UPLOAD_MAX_BYTES / MB} MB. Use POST /api/upload_attachment (multipart) for larger files.`,
      requestId,
    });
  }
  if (compact.startsWith('data:')) {
    return validationProblem(requestId, 'upload_attachment: send the raw base64, without a "data:…;base64," prefix');
  }
  if (!BASE64.test(compact) || compact.length % 4 === 1) {
    return validationProblem(requestId, 'upload_attachment: content_base64 is not valid base64');
  }
  const bytes = Buffer.from(compact, 'base64');
  if (bytes.length === 0) {
    return validationProblem(requestId, 'upload_attachment: the file is empty');
  }

  const declared = (mime ?? '').split(';')[0]!.trim().toLowerCase();
  return storeUploadedFile(ctx, {
    stream: Readable.from([bytes]),
    rawFilename: filename,
    declaredMime: declared !== '' ? declared : textMimeFromFilename(filename),
    batchIdField: batchId as string | undefined,
    requestId,
    log: ctx.logger,
    // No MIME given: the extension-based guess only matters when the content
    // has no magic bytes (text); otherwise the sniffed type stands.
    declaredIsGuess: declared === '',
  });
}
