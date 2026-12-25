import type { Role } from '@ancestry-manager/core';

/**
 * Story 27.2 — INTERIM coarse role rule, so auth mode is safe before Story
 * 27.3's full permission table replaces this function (ADR-P4 decision 4).
 *
 *   - Everyone logged in may read (GET/HEAD) anything: everyone sees
 *     everything (owner's decision, 2026-12-25).
 *   - Writes (any other method) need owner or editor, except the user's own
 *     session and password routes.
 *   - Owner only, any method: users, audit, settings, blob maintenance, perf.
 */
const OWNER_ONLY = [/^\/api\/users(\/|$)/, /^\/api\/audit(\/|$)/, /^\/api\/settings\//, /^\/api\/blobs\//, /^\/api\/perf_/];
const SELF_WRITES = new Set(['/api/auth/logout', '/api/auth/logout_all', '/api/auth/password']);

export function interimAllowed(role: Role, method: string, path: string): boolean {
  if (OWNER_ONLY.some((re) => re.test(path))) return role === 'owner';
  if (method === 'GET' || method === 'HEAD') return true;
  if (SELF_WRITES.has(path)) return true;
  return role === 'owner' || role === 'editor';
}
