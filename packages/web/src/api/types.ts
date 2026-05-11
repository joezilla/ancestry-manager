import { ulid } from 'ulid';
import type { ProblemDetails } from './problem-details';

/**
 * Branded ULID identifying a single logical request across SPA, HTTP, MCP, git
 * commits, and Pino logs. Top-10 Rule 8 (idempotency) depends on these IDs
 * threading end-to-end.
 *
 * Branded so it cannot be accidentally mixed with `PersonId`, `SourceId`,
 * etc. — those land in later stories as additional branded types.
 */
export type RequestId = string & { readonly __brand: 'RequestId' };

/** Mint a fresh request_id. ULID is sortable-by-time and 26-char Crockford base32. */
export function newRequestId(): RequestId {
  return ulid() as RequestId;
}

/**
 * Uniform error thrown by every `apiGet` / `apiPost` call on non-2xx.
 *
 * Callers (TanStack Query, the future ProblemDetailsDisplay) never branch on
 * "Problem-Details vs raw error" — both shapes are normalized to this class.
 * `problem.title` is user-readable; `problem.detail` is operator-readable
 * (architecture.md > Error Handling).
 */
export class ApiError extends Error {
  readonly problem: ProblemDetails;
  readonly request_id: RequestId;

  constructor(args: { problem: ProblemDetails; request_id: RequestId }) {
    super(`${args.problem.title}: ${args.problem.detail}`);
    // Defense-in-depth: explicit prototype set so `instanceof ApiError` keeps
    // working if anyone lowers `target` below ES2022.
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'ApiError';
    this.problem = args.problem;
    this.request_id = args.request_id;
  }
}
