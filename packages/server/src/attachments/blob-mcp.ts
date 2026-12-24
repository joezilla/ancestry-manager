/**
 * Story 26.4 — read-only MCP tools for the blob store (absorbs 15-4/15-5):
 *   audit_blobs                    → missing, unreferenced, size-mismatched and shared blobs
 *   find_unreferenced_attachments  → unreferenced blobs, split by the 7-day grace period
 * Deleting blobs is deliberately NOT available over MCP (human-gated, FR60):
 * use `pnpm --filter @ancestry-manager/scripts blobs:gc --delete --yes`.
 */
import { auditBlobs, findUnreferencedBlobs } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { validationProblem, type ProblemDetails } from '../problem-details.js';

export const BLOB_TOOL_DEFS = [
  {
    name: 'audit_blobs',
    description:
      'Read-only audit of the blob store against the attachment records: records whose file is missing from the store, stored files nothing references, size mismatches and files shared by several records (stored once). ' +
      'Re-hashing every stored file is not offered here (it downloads the whole store); the owner runs blobs:audit --verify for that. Changes nothing. Needs a configured blob store.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'find_unreferenced_attachments',
    description:
      'Read-only: stored attachment files that no record, open proposal or pending upload references, split into deletable (older than the grace period, default 7 days, and not referenced or uploaded within it), within the grace period, and of unknown age. ' +
      'Deletion is not available to agents; tell the owner to run blobs:gc if clean-up is wanted.',
    inputSchema: {
      type: 'object',
      properties: { grace_days: { type: 'integer', minimum: 0, maximum: 3650, description: 'Grace period in days (default 7).' } },
      additionalProperties: false,
    },
  },
] as const;

const noStore = (requestId: string, tool: string): ProblemDetails =>
  validationProblem(requestId, `${tool}: no blob store is configured on this server (binaries are in git); nothing to audit`);

export async function executeBlobTool(ctx: ServerContext, requestId: string, name: string, args: Record<string, unknown>): Promise<unknown | ProblemDetails> {
  const allowed = name === 'audit_blobs' ? ['_request_id'] : ['grace_days', '_request_id'];
  for (const k of Object.keys(args)) if (!allowed.includes(k)) return validationProblem(requestId, `${name}: unexpected property '${k}'`);
  if (!ctx.blobStore) return noStore(requestId, name);
  const actx = { dataRepoRoot: ctx.dataRepoRoot, index: ctx.index, blobStore: ctx.blobStore };
  if (name === 'audit_blobs') return auditBlobs(actx);
  const g = args.grace_days;
  if (g !== undefined && (typeof g !== 'number' || !Number.isInteger(g) || g < 0 || g > 3650)) {
    return validationProblem(requestId, 'find_unreferenced_attachments: grace_days must be a whole number from 0 to 3650');
  }
  return findUnreferencedBlobs(actx, { ...(typeof g === 'number' ? { graceDays: g } : {}) });
}
