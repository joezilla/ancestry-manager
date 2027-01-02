import { AttachmentContentError, BlobIntegrityError, BlobNotFoundError, BlobUnavailableError, isRepoBusyError, RequestIdReusedError } from '@ancestry-manager/core';
import {
  attachmentContentProblem,
  blobIntegrityProblem,
  blobMissingProblem,
  blobUnavailableProblem,
  busyProblem,
  ERROR_TYPES,
  markLogged,
  problem,
  type ProblemDetails,
} from './problem-details.js';

/** The logger methods the mapper needs (Fastify's `request.log`, pino). */
export interface ProblemLog {
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

/**
 * The one mapping from a thrown, *expected* error to its Problem, shared by the
 * HTTP error handling (`sendBusyIfBusy`) and the MCP tool handler, so both
 * transports answer the same:
 *   - the repo write lock waited too long → 503 busy (retryable, logged once);
 *   - the blob store is unreachable and the file isn't cached → 503 blob_unavailable (retryable);
 *   - a record whose blob is missing or damaged → 500 with a pointer to blobs:audit;
 *   - an attachment's content can't be read → its content problem;
 *   - a request id already used on another branch → 409 request_id_reused.
 * Logs the case at its level with `fields` (the MCP handler adds tool and
 * request id; the HTTP request logger carries its own). Null for anything
 * else: the caller answers an internal error.
 */
export function thrownProblem(err: unknown, requestId: string, log: ProblemLog, fields: Record<string, unknown> = {}): ProblemDetails | null {
  if (isRepoBusyError(err)) {
    log.warn({ ...fields, label: err.label, waited_ms: Math.round(err.waitedMs) }, 'write queue busy');
    return markLogged(busyProblem(requestId, err.waitedMs));
  }
  if (err instanceof BlobUnavailableError) {
    log.warn({ ...fields, err: err.message }, 'blob store unavailable');
    return blobUnavailableProblem(requestId, err.message);
  }
  if (err instanceof BlobNotFoundError) {
    log.error({ ...fields, err: err.message }, 'blob missing from the store');
    return blobMissingProblem(requestId);
  }
  if (err instanceof BlobIntegrityError) {
    log.error({ ...fields, err: err.message }, 'blob integrity failure');
    return blobIntegrityProblem(requestId, err.message);
  }
  if (err instanceof AttachmentContentError) {
    log.error({ ...fields, code: err.code }, 'attachment content unavailable');
    return attachmentContentProblem(requestId, err);
  }
  if (err instanceof RequestIdReusedError) return requestIdReusedProblem(requestId, err);
  return null;
}

/** 409 `request_id_reused` for a request id used on another branch (one ledger for all branches). */
export function requestIdReusedProblem(requestId: string, err: RequestIdReusedError): ProblemDetails {
  return {
    ...problem({ type: ERROR_TYPES.conflict, title: 'Request id reused', status: 409, detail: `request_id_reused: ${err.message}`, requestId }),
    code: 'request_id_reused',
  } as ProblemDetails;
}
