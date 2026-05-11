/**
 * RFC 9457 Problem Details type + guards for the SPA.
 *
 * This file MIRRORS `packages/server/src/problem-details.ts` deliberately.
 * The web package has no runtime dependency on `core` or `server`
 * (architecture rule: see architecture.md > Package dependency graph).
 * Problem-Details is a transport-level contract — keeping it duplicated here
 * is the right call.
 *
 * If you change a field on one side, change it on the other.
 */

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  [extension: string]: unknown;
}

export const ERROR_TYPES = {
  validation: 'https://ancestry-manager.dev/errors/validation',
  not_found: 'https://ancestry-manager.dev/errors/not-found',
  provenance_required: 'https://ancestry-manager.dev/errors/provenance-required',
  conflict: 'https://ancestry-manager.dev/errors/conflict',
  internal: 'https://ancestry-manager.dev/errors/internal',
} as const;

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
