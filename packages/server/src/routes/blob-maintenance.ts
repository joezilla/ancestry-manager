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
 * Refused too: anything forwarded by a proxy (it would make a remote client
 * look local) and requests from another site or origin.
 *
 * Deleting while the server runs: the delete holds the upload/GC gate
 * exclusively (waiting at most GC_GATE_WAIT_MS for in-flight uploads, holding
 * nothing meanwhile) and then the repo write lock (no staging, approve or
 * commit interleaves); the clone must be level with its upstream (fetched
 * first, re-checked locally inside the lock), or have no remotes at all.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  UpstreamFetchError,
  aheadBehind,
  auditBlobs,
  deleteUnreferencedBlobs,
  findUnreferencedBlobs,
  noUpstreamMessage,
  notLevelMessage,
  notOnMainReason,
  upstreamName,
  upstreamStatus,
  withRepoWriteLock,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';
import { ERROR_TYPES, problem, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import { hostAllowed, isLoopbackIp } from '../transport/http-exposure.js';
import { BlobGcGateTimeoutError, blobGcGate } from '../attachments/blob-gc-gate.js';
import { actingIdentityOpt } from '../auth/acting.js';

const DEFAULT_ALLOWED_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
/** Most blobs one delete request may name (the screen sends what it listed). */
export const DELETE_UNREFERENCED_MAX = 10_000;
const SHA256 = /^[0-9a-f]{64}$/;
const FORWARDING_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip'] as const;
/** How long a delete waits for in-flight uploads before answering busy (it holds nothing meanwhile). */
export const GC_GATE_WAIT_MS = 30_000;

export function registerBlobMaintenanceRoutes(app: FastifyInstance, ctx: ServerContext, opts: { allowedHosts?: readonly string[] | undefined; authMode?: boolean } = {}): void {
  const allowedHosts = [...(opts.allowedHosts ?? DEFAULT_ALLOWED_HOSTS)];

  const guard = (request: FastifyRequest, reply: FastifyReply, needsJson: boolean): boolean => {
    const forbid = (why: string) => {
      sendProblem(reply, problem({ type: ERROR_TYPES.forbidden, title: 'Forbidden', status: 403, detail: `blob maintenance: refused (${why})`, requestId: request.requestId }));
      return false;
    };
    // Auth mode (the Docker server, opened by its LAN address): the screen is for
    // the signed-in owner on any machine. Sign-in, the permission table and the
    // same-origin/CSRF checks for writes (auth/plugin.ts) stand in for "only
    // from this machine", which can't hold behind Docker's port mapping.
    if (!opts.authMode) {
      if (!isLoopbackIp(request.ip) || !hostAllowed(request.headers.host, allowedHosts)) return forbid('not addressed to this machine');
      // Review fix: a reverse proxy on this machine (tailscale serve, cloudflared,
      // Caddy) makes remote clients look local — refuse anything forwarded.
      if (FORWARDING_HEADERS.some((h) => request.headers[h] !== undefined)) return forbid('forwarded through a proxy');
    }
    // Review fix: a page on another site can't drive these routes from a local browser.
    if (request.headers['sec-fetch-site'] === 'cross-site') return forbid('sent from another site');
    const origin = request.headers.origin;
    if (origin !== undefined && !opts.authMode) {
      let originHost = '';
      try {
        originHost = new URL(origin).host;
      } catch {
        // unparseable origin ("null") — refused below
      }
      if (!originHost || !hostAllowed(originHost, allowedHosts)) return forbid('sent from another origin');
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
    const report = await findUnreferencedBlobs(actx(), graceDays !== undefined ? { graceDays } : {});
    // What a delete would be checked against (local lookup, no fetch), so the screen can say so beforehand.
    let upstream: { name: string | null; remotes: boolean; problem?: string };
    try {
      const n = await upstreamName(ctx.dataRepoRoot);
      upstream = n.upstream !== null ? { name: n.upstream, remotes: true } : { name: null, remotes: n.remotes, ...(n.reason ? { problem: n.reason } : {}) };
    } catch (err) {
      upstream = { name: null, remotes: true, problem: (err as Error).message };
    }
    return { ...report, upstream };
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

    const refuse = (title: string, detail: string) =>
      sendProblem(reply, problem({ type: ERROR_TYPES.conflict, title, status: 409, detail, requestId: request.requestId }));
    // Story 31.2: only on main (another branch hides records used only on main).
    const offMain = await notOnMainReason(ctx.dataRepoRoot);
    if (offMain) return refuse('Not on the main branch', offMain);
    let upstream: string | null;
    try {
      const status = await upstreamStatus(ctx.dataRepoRoot);
      if (status.upstream === null) {
        if (status.remotes) return refuse('This copy has no upstream', noUpstreamMessage(status.reason));
        upstream = null;
      } else if (!status.level) {
        return refuse('This copy is not up to date', notLevelMessage(status));
      } else {
        upstream = status.upstream;
      }
    } catch (err) {
      if (!(err instanceof UpstreamFetchError)) throw err;
      return refuse('Could not check this copy is up to date', `${err.message}; nothing was deleted`);
    }

    // Order: first wait (bounded) for in-flight uploads to the store, holding
    // nothing, then take the repo write lock — so a long upload never blocks
    // every other write. Inside both, re-check the local ahead/behind count:
    // a commit may have landed since the fetch. The gated upload section
    // never takes the repo write lock (so this order cannot deadlock).
    let result;
    try {
      result = await blobGcGate(ctx).exclusive(
        () =>
          withRepoWriteLock(ctx.dataRepoRoot, 'blob-gc', async () => {
            if (upstream !== null) {
              const now = await aheadBehind(ctx.dataRepoRoot, upstream);
              if (now.ahead > 0 || now.behind > 0) return { refused: notLevelMessage({ upstream, ...now }) } as const;
            }
            return deleteUnreferencedBlobs(
              { ...actx(), index: ctx.index, validator: ctx.validator, ...actingIdentityOpt(ctx) },
              { sha256s: shas, confirmed: true },
            );
          }),
        { timeoutMs: GC_GATE_WAIT_MS },
      );
    } catch (err) {
      if (err instanceof BlobGcGateTimeoutError) {
        reply.header('retry-after', '30');
        sendProblem(reply, problem({ type: ERROR_TYPES.busy, title: 'Uploads in progress', status: 503, detail: 'files are still uploading to the blob store; try again when they finish (nothing was deleted)', requestId: request.requestId }));
        return;
      }
      if (err instanceof UpstreamFetchError) return refuse('Could not check this copy is up to date', `${err.message}; nothing was deleted`);
      throw err;
    }
    if ('refused' in result) return refuse('This copy is not up to date', result.refused);
    request.log.info({ request_id: request.requestId, deleted: result.deleted.length, skipped: result.skipped.length, reclaimed_bytes: result.reclaimed_bytes }, 'blob clean-up from the maintenance screen');
    return { ...result, upstream };
  });
}
