/**
 * RFC 9457 Problem Details — shared shape carried in bulk-operation per-item
 * results. Core uses this verbatim so the same `ProblemDetails` flows from
 * `bulkApprove`/`bulkReject` through the server route into the SPA without
 * re-mapping the wire shape.
 *
 * The server layer owns the canonical helpers (`validationProblem`,
 * `notFoundProblem`, …); core uses the shape only.
 */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  [extension: string]: unknown;
}
