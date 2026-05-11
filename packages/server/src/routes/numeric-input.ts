import { validationProblem, type ProblemDetails } from '../problem-details.js';

/**
 * Parse a possibly-string-encoded integer (HTTP GET query strings arrive as
 * strings) and validate finiteness + range. Returns the integer (or
 * `undefined` if input was undefined) on success, or a ProblemDetails on
 * failure.
 *
 * Closes the gap where `Number(input.limit)` on `?limit=foo` yielded `NaN`
 * and crashed the SQLite parameter bind (Story 1.9 review patch F7).
 */
export function parseFiniteIntInRange(
  input: unknown,
  fieldName: string,
  requestId: string,
  min: number,
  max: number,
): number | undefined | ProblemDetails {
  if (input === undefined || input === null) return undefined;
  const n =
    typeof input === 'number'
      ? input
      : typeof input === 'string'
        ? Number(input)
        : NaN;
  if (!Number.isFinite(n)) {
    return validationProblem(requestId, `${fieldName}: must be a finite number; got ${String(input)}`);
  }
  const floored = Math.floor(n);
  if (floored < min || floored > max) {
    return validationProblem(
      requestId,
      `${fieldName}: must be between ${min} and ${max}; got ${floored}`,
    );
  }
  return floored;
}
