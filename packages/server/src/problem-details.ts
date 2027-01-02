/**
 * RFC 9457 Problem Details helpers.
 *
 * Both HTTP route handlers and MCP tool wrappers funnel errors through this
 * module so the on-the-wire shape is identical regardless of transport.
 *
 * Content-Type for HTTP: `application/problem+json` (set in the error-handler
 * plugin). MCP returns the same shape inside the `error` payload.
 */
import { redactText } from '@otlet/core';

export interface ProblemDetails {
  type: string; // URL identifying the error type
  title: string;
  status: number; // HTTP-style 4xx/5xx integer (informational on MCP)
  detail: string;
  instance: string; // `request:<request_id>`
  [extension: string]: unknown; // RFC 9457 allows extension fields
}

export const ERROR_TYPES = {
  validation: 'https://ancestry-manager.dev/errors/validation',
  not_found: 'https://ancestry-manager.dev/errors/not-found',
  provenance_required: 'https://ancestry-manager.dev/errors/provenance-required',
  conflict: 'https://ancestry-manager.dev/errors/conflict',
  internal: 'https://ancestry-manager.dev/errors/internal',
  /** A non-loopback client asked for something other than /mcp. */
  forbidden: 'https://ancestry-manager.dev/errors/forbidden',
  /** The data repo write queue was busy for longer than the wait limit. */
  busy: 'https://ancestry-manager.dev/errors/busy',
  /** The blob store (R2) is unreachable and the blob isn't cached. */
  blob_unavailable: 'https://ancestry-manager.dev/errors/blob-unavailable',
  /** The record exists but the blob store lacks its blob. */
  blob_missing: 'https://ancestry-manager.dev/errors/blob-missing',
  /** A blob's bytes don't match the record's sha256. */
  blob_integrity: 'https://ancestry-manager.dev/errors/blob-integrity',
  /** The server's disk (the state volume) is too full to take an upload. */
  insufficient_storage: 'https://ancestry-manager.dev/errors/insufficient-storage',
  /** Auth mode: no valid session (spec §10). */
  unauthenticated: 'https://ancestry-manager.dev/errors/unauthenticated',
  /** A cookie-authenticated write without a valid CSRF token or same-origin proof. */
  csrf: 'https://ancestry-manager.dev/errors/csrf',
  /** The user must change their (temporary) password first. */
  password_change_required: 'https://ancestry-manager.dev/errors/password-change-required',
  /** The change would leave no active owner. */
  last_owner: 'https://ancestry-manager.dev/errors/last-owner',
  /** Too many attempts; see Retry-After. */
  rate_limited: 'https://ancestry-manager.dev/errors/rate-limited',
  /** Auth mode is on and no owner exists yet: open /setup. */
  setup_required: 'https://ancestry-manager.dev/errors/setup-required',
  /** Server mode: the owner hasn't finished the first-run server setup yet. */
  server_setup_required: 'https://ancestry-manager.dev/errors/server-setup-required',
} as const;

/** 500: the attachment's record exists, but its blob is not in the store. */
export function blobMissingProblem(requestId: string, attachmentId?: string): ProblemDetails {
  return problem({
    type: ERROR_TYPES.blob_missing,
    title: 'Attachment file missing',
    status: 500,
    detail: attachmentId
      ? `${attachmentId}: the record exists, but its file is not in the blob store. Run blobs:audit to list affected records.`
      : 'a file this request needs is not in the blob store. Run blobs:audit to list affected records.',
    requestId,
  });
}

/**
 * An attachment's bytes can't be reached through the
 * content accessor: no store configured (500, says so), larger than the
 * caller's limit (413), missing git file (404), or an inconsistent record (500).
 */
export function attachmentContentProblem(requestId: string, err: { code: string; message: string }): ProblemDetails {
  switch (err.code) {
    case 'no_store':
      // Fixed text (the record id in it is redacted by safeServerProblem): the hint stays.
      return withSafeDetail(problem({ type: ERROR_TYPES.internal, title: 'No blob store configured', status: 500, detail: `${err.message}. Configure the blob store ([blob_store] or OTLET_BLOB_*) on this server.`, requestId }));
    case 'too_large':
      return problem({ type: ERROR_TYPES.validation, title: 'Attachment too large', status: 413, detail: err.message, requestId });
    case 'not_found':
      return problem({ type: ERROR_TYPES.not_found, title: 'Attachment file not found', status: 404, detail: err.message, requestId });
    default:
      return problem({ type: ERROR_TYPES.internal, title: 'Attachment unavailable', status: 500, detail: err.message, requestId });
  }
}

/** 500: a stored blob's bytes don't match its sha256. */
export function blobIntegrityProblem(requestId: string, detail: string): ProblemDetails {
  return problem({
    type: ERROR_TYPES.blob_integrity,
    title: 'Attachment file damaged',
    status: 500,
    detail: `${detail}. Run blobs:audit --verify.`,
    requestId,
  });
}

/** Seconds a client should wait before retrying while the blob store is unreachable. */
export const BLOB_RETRY_AFTER_SECONDS = 30;

/** 503 when the blob store can't be reached and the file isn't in the local cache. */
export function blobUnavailableProblem(requestId: string, detail: string): ProblemDetails {
  return problem({
    type: ERROR_TYPES.blob_unavailable,
    title: 'File storage unavailable',
    status: 503,
    detail: `${detail}. The file isn't in the local cache; retry in ${BLOB_RETRY_AFTER_SECONDS} s.`,
    requestId,
    extras: { retry_after_seconds: BLOB_RETRY_AFTER_SECONDS },
  });
}

/** 507 when the state volume is too full to take an upload; nothing was stored. */
export function insufficientStorageProblem(requestId: string): ProblemDetails {
  return problem({
    type: ERROR_TYPES.insufficient_storage,
    title: 'Server disk full',
    status: 507,
    detail: "This server's disk is full; nothing was stored. Free space on the state volume, or wait for pending uploads to finish.",
    requestId,
  });
}

/** Seconds a client should wait before retrying a busy write. */
export const BUSY_RETRY_AFTER_SECONDS = 5;

/** 503 for a write that waited too long for the repo write lock. */
export function busyProblem(requestId: string, waitedMs: number): ProblemDetails {
  return problem({
    type: ERROR_TYPES.busy,
    title: 'Write queue busy',
    status: 503,
    detail: `Another write held the data repo for longer than the wait limit (waited ${waitedMs < 1000 ? `${Math.round(waitedMs)} ms` : `${Math.round(waitedMs / 1000)} s`}). Retry in ${BUSY_RETRY_AFTER_SECONDS} s; nothing was written.`,
    requestId,
    extras: { retry_after_seconds: BUSY_RETRY_AFTER_SECONDS },
  });
}

export interface ProblemArgs {
  type: string;
  title: string;
  status: number;
  detail: string;
  requestId: string;
  extras?: Record<string, unknown>;
}

/** Construct a ProblemDetails object with the request_id stamped into `instance`. */
export function problem(args: ProblemArgs): ProblemDetails {
  return {
    type: args.type,
    title: args.title,
    status: args.status,
    detail: args.detail,
    instance: `request:${args.requestId}`,
    ...(args.extras ?? {}),
  };
}

/** Convenience: validation error (400). */
export function validationProblem(
  requestId: string,
  detail: string,
  extras?: Record<string, unknown>,
): ProblemDetails {
  return problem({
    type: ERROR_TYPES.validation,
    title: 'Validation failed',
    status: 400,
    detail,
    requestId,
    ...(extras ? { extras } : {}),
  });
}

/** Convenience: not-found error (404). */
export function notFoundProblem(
  requestId: string,
  detail: string,
  extras?: Record<string, unknown>,
): ProblemDetails {
  return problem({
    type: ERROR_TYPES.not_found,
    title: 'Not found',
    status: 404,
    detail,
    requestId,
    ...(extras ? { extras } : {}),
  });
}

/** Convenience: AI provenance missing/invalid (400). */
export function provenanceProblem(
  requestId: string,
  detail: string,
): ProblemDetails {
  return problem({
    type: ERROR_TYPES.provenance_required,
    title: 'AI provenance required',
    status: 400,
    detail,
    requestId,
  });
}

/** Convenience: unexpected internal error (500). */
export function internalProblem(
  requestId: string,
  detail: string,
): ProblemDetails {
  return problem({
    type: ERROR_TYPES.internal,
    title: 'Internal server error',
    status: 500,
    detail,
    requestId,
  });
}

/** The request id a ProblemDetails was stamped with (`instance: request:<id>`). */
export function problemRequestId(pd: ProblemDetails): string {
  return typeof pd.instance === 'string' && pd.instance.startsWith('request:') ? pd.instance.slice('request:'.length) : 'unknown';
}

/**
 * Marks on a Problem as enumerable symbol keys: a spread copy
 * (`{ ...pd, code }`, the status rewrite in the preSerialization hook) keeps
 * them, and JSON never prints them.
 */
const SAFE_DETAIL: unique symbol = Symbol('safe-detail');
const LOGGED: unique symbol = Symbol('logged');

/**
 * A 500 whose detail is fixed text written for the caller (e.g.
 * "ssh-keygen failed (ENOENT); is openssh-client installed?"), never error
 * text from git, files or records: `safeServerProblem` keeps it (redacted).
 */
export function withSafeDetail<T extends ProblemDetails>(pd: T): T {
  (pd as unknown as Record<symbol, unknown>)[SAFE_DETAIL] = true;
  return pd;
}

/** The error behind this Problem was already logged (with the error): no second `server_error_response` line. */
export function markLogged<T extends ProblemDetails>(pd: T): T {
  (pd as unknown as Record<symbol, unknown>)[LOGGED] = true;
  return pd;
}

/** True when {@link markLogged} was applied (also to a copy). */
export function isLogged(pd: ProblemDetails): boolean {
  return (pd as unknown as Record<symbol, unknown>)[LOGGED] === true;
}

/** What a 500 `internal` body says instead of the error text. */
export function genericInternalDetail(requestId: string): string {
  return `Something went wrong on the server. The server log has the details under request ${requestId}.`;
}

/**
 * The 5xx types whose detail is written for the caller (fixed
 * text with counts and retry hints, redacted on the way out). Any other 5xx
 * type gets the generic detail, like `internal`.
 */
const SAFE_5XX_TYPES: ReadonlySet<string> = new Set([
  ERROR_TYPES.busy,
  ERROR_TYPES.blob_unavailable,
  ERROR_TYPES.blob_missing,
  ERROR_TYPES.blob_integrity,
  ERROR_TYPES.insufficient_storage,
  ERROR_TYPES.setup_required,
  ERROR_TYPES.server_setup_required,
]);

/**
 * How a 5xx is logged as `server_error_response`: `error` for a
 * fault (internal, unknown types), `warn` for an expected, retryable answer
 * (busy, blob store unreachable), none for the first-run setup answers (every
 * request gets one until setup is done).
 */
export function serverErrorLogLevel(pd: ProblemDetails): 'error' | 'warn' | null {
  if (pd.type === ERROR_TYPES.setup_required || pd.type === ERROR_TYPES.server_setup_required) return null;
  if (pd.type === ERROR_TYPES.busy || pd.type === ERROR_TYPES.blob_unavailable || pd.type === ERROR_TYPES.insufficient_storage) return 'warn';
  return 'error';
}

/**
 * The body a caller gets for a 5xx. Error text can hold git
 * output, file paths in the data repo, record ids and names, so:
 *  - the caller-facing types (busy, blob_unavailable, blob_missing,
 *    blob_integrity, setup) and fixed-text 500s ({@link withSafeDetail}):
 *    their detail, redacted (record ids, paths, URL credentials, tokens);
 *    their extension members (retry hints, links) unchanged:
 *    they are values the code set, which clients act on;
 *  - anything else (`internal` and any other type): a generic detail with the
 *    request id; extension members dropped except `code`.
 * 4xx bodies are returned unchanged. Pure: the caller logs the original.
 */
export function safeServerProblem(pd: ProblemDetails): ProblemDetails {
  if (!(pd.status >= 500)) return pd;
  const marked = (pd as unknown as Record<symbol, unknown>)[SAFE_DETAIL] === true;
  if (marked || SAFE_5XX_TYPES.has(pd.type)) {
    const out: ProblemDetails = { ...pd, title: redactText(String(pd.title ?? '')), detail: redactText(String(pd.detail ?? '')) };
    if (marked) {
      // A fixed-text 500 keeps its detail, not extension members.
      for (const k of Object.keys(out)) if (!['type', 'title', 'status', 'detail', 'instance', 'code'].includes(k)) delete out[k];
    }
    return out;
  }
  const out: ProblemDetails = { type: pd.type, title: pd.title, status: pd.status, detail: genericInternalDetail(problemRequestId(pd)), instance: pd.instance };
  if (typeof pd.code === 'string') out.code = pd.code;
  return out;
}

/** True if a value looks structurally like a ProblemDetails. */
export function isProblemDetails(value: unknown): value is ProblemDetails {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.type === 'string' &&
    typeof v.title === 'string' &&
    typeof v.status === 'number' &&
    typeof v.detail === 'string' &&
    typeof v.instance === 'string'
  );
}
