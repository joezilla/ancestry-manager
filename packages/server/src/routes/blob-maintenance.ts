/**
 * Story 26.4b — the Storage maintenance screen's HTTP routes. Human-only:
 * these are not MCP tools and not in the operation registry (deleting blobs
 * stays off MCP, owner decision in 26.4).
 *
 *   GET  /api/blobs/audit                      -> auditBlobs (no verify: CLI only)
 *   GET  /api/blobs/unreferenced?grace_days=N  -> findUnreferencedBlobs
 *   POST /api/blobs/delete_unreferenced        { sha256s, confirmed: true } -> deleteUnreferencedBlobs
 *
 * Guards (like the settings routes): the client must be this machine, the
 * Host header one of this machine's names (DNS rebinding), and the POST
 * `application/json` (no cross-site form or simple request can delete).
 *
 * Deleting while the server runs: the whole delete holds the repo write lock
 * (no staging, approve or commit interleaves) and the upload/GC gate
 * exclusively (no upload lands between the re-check and the delete), and the
 * clone must be level with its upstream (the store may be shared by other
 * clones, whose references are invisible here).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  UpstreamFetchError,
  auditBlobs,
  deleteUnreferencedBlobs,
  findUnreferencedBlobs,
  notLevelMessage,
  upstreamStatus,
  withRepoWriteLock,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, problem, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { hostAllowed, isLoopbackIp } from '../transport/http-exposure.js';
import { blobGcGate } from '../attachments/blob-gc-gate.js';

const DEFAULT_ALLOWED_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
/** Most blobs one delete request may name (the screen sends what it listed). */
export const DELETE_UNREFERENCED_MAX = 10_000;
const SHA256 = /^[0-9a-f]{64}$/;

export function registerBlobMaintenanceRoutes(app: FastifyInstance, ctx: ServerContext, opts: { allowedHosts?: readonly string[] | undefined } = {}): void {
  const allowedHosts = [...(opts.allowedHosts ?? DEFAULT_ALLOWED_HOSTS)];

  const guard = (request: FastifyRequest, reply: FastifyReply, needsJson: boolean): boolean => {
    if (!isLoopbackIp(request.ip) || !hostAllowed(request.headers.host, allowedHosts)) {
      sendProblem(reply, problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: 'blob maintenance: only from this machine', requestId: request.requestId }));
      return false;
    }
    if (needsJson && !String(request.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
      sendProblem(reply, problem({ type: ERROR_TYPES.validation, title: 'Unsupported media type', status: 415, detail: 'blob maintenance: send application/json', requestId: request.requestId }));
      return false;
    }
    if (!ctx.blobStore) {
      sendProblem(
        reply,
        problem({ type: ERROR_TYPES.not_found, title: 'No blob store configured', status: 404, detail: 'no blob store is configured on this server (files are kept in git); nothing to maintain', requestId: request.requestId }),
      );
      return false;
    }
    return true;
  };
  const actx = () => ({ dataRepoRoot: ctx.dataRepoRoot, blobStore: ctx.blobStore! });

  app.get('/api/blobs/audit', async (request, reply) => {
    if (!guard(request, reply, false)) return;
    return auditBlobs(actx());
  });

  app.get('/api/blobs/unreferenced', async (request, reply) => {
    if (!guard(request, reply, false)) return;
    const raw = (request.query as Record<string, unknown>)['grace_days'];
    let graceDays: number | undefined;
    if (raw !== undefined) {
      if (typeof raw !== 'string' || !/^[0-9]{1,4}$/.test(raw) || Number(raw) > 3650) {
        sendProblem(reply, validationProblem(request.requestId, 'blobs/unreferenced: grace_days must be a whole number from 0 to 3650'));
        return;
      }
      graceDays = Number(raw);
    }
    return findUnreferencedBlobs(actx(), graceDays !== undefined ? { graceDays } : {});
  });

  app.post('/api/blobs/delete_unreferenced', async (request, reply) => {
    if (!guard(request, reply, true)) return;
    const body = request.body as Record<string, unknown> | null;
    const bad = (detail: string) => sendProblem(reply, validationProblem(request.requestId, `blobs/delete_unreferenced: ${detail}`));
    if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('body must be { sha256s: string[], confirmed: true }');
    const extra = Object.keys(body).find((k) => k !== 'sha256s' && k !== 'confirmed');
    if (extra) return bad(`unexpected property '${extra}'`);
    if (body.confirmed !== true) return bad('deleting needs confirmed: true (nothing was deleted)');
    const shas = body.sha256s;
    if (!Array.isArray(shas) || shas.length === 0 || shas.length > DELETE_UNREFERENCED_MAX) return bad(`sha256s must list 1 to ${DELETE_UNREFERENCED_MAX} blobs`);
    if (!shas.every((s): s is string => typeof s === 'string' && SHA256.test(s))) return bad('every entry of sha256s must be a lowercase sha256');

    let upstream: string | null;
    try {
      const status = await upstreamStatus(ctx.dataRepoRoot);
      if (status.upstream !== null && !status.level) {
        sendProblem(reply, problem({ type: ERROR_TYPES.conflict, title: 'This copy is not up to date', status: 409, detail: notLevelMessage(status), requestId: request.requestId }));
        return;
      }
      upstream = status.upstream;
    } catch (err) {
      if (!(err instanceof UpstreamFetchError)) throw err;
      sendProblem(reply, problem({ type: ERROR_TYPES.conflict, title: 'Could not check this copy is up to date', status: 409, detail: `${err.message}; nothing was deleted`, requestId: request.requestId }));
      return;
    }

    const result = await withRepoWriteLock(ctx.dataRepoRoot, 'blob-gc', () =>
      blobGcGate(ctx).exclusive(() =>
        deleteUnreferencedBlobs(
          { ...actx(), index: ctx.index, validator: ctx.validator, ...(ctx.identity ? { identity: ctx.identity } : {}) },
          { sha256s: shas, confirmed: true },
        ),
      ),
    );
    request.log.info({ request_id: request.requestId, deleted: result.deleted.length, skipped: result.skipped.length, reclaimed_bytes: result.reclaimed_bytes }, 'blob clean-up from the maintenance screen');
    return { ...result, upstream };
  });
}
