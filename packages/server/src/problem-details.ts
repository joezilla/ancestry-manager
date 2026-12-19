/**
 * RFC 9457 Problem Details helpers.
 *
 * Both HTTP route handlers and MCP tool wrappers funnel errors through this
 * module so the on-the-wire shape is identical regardless of transport.
 *
 * Content-Type for HTTP: `application/problem+json` (set in the error-handler
 * plugin). MCP returns the same shape inside the `error` payload.
 */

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
  /** Story 11.4 — a non-loopback client asked for something other than /mcp. */
  forbidden: 'https://ancestry-manager.dev/errors/forbidden',
} as const;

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
