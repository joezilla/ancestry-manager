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
 *   - Read-only operations that use POST (search, query, tree, …) count as reads.
 *
 * `path` is the MATCHED ROUTE PATTERN (e.g. `/api/users/:id`), never the raw
 * URL: the router decodes percent-encoding, so a raw-URL check can be fooled.
 */
const OWNER_ONLY = [/^\/api\/users(\/|$)/, /^\/api\/audit(\/|$)/, /^\/api\/settings(\/|$)/, /^\/api\/blobs(\/|$)/, /^\/api\/perf_/];
/** POST routes that only read (their HTTP verb is POST for the request body). */
const READ_POSTS = new Set([
  '/api/search',
  '/api/query',
  '/api/get_entity',
  '/api/get_backlinks',
  '/api/tree_neighborhood',
  '/api/list_staged_writes',
  '/api/list_batches',
  '/api/get_staged_write',
  '/api/quality/scores',
]);
const SELF_WRITES = new Set(['/api/auth/logout', '/api/auth/logout_all', '/api/auth/password']);

export function interimAllowed(role: Role, method: string, path: string): boolean {
  if (OWNER_ONLY.some((re) => re.test(path))) return role === 'owner';
  if (method === 'GET' || method === 'HEAD') return true;
  if (method === 'POST' && READ_POSTS.has(path)) return true;
  if (SELF_WRITES.has(path)) return true;
  return role === 'owner' || role === 'editor';
}
