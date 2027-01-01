/**
 * Story 26.4b — the Storage maintenance screen's HTTP routes. Human-only:
 * these are not MCP tools and not in the operation registry (deleting blobs
 * stays off MCP, owner decision in 26.4).
 *
 *   GET  /api/blobs/audit                      -> auditBlobs (no verify: CLI only)
 *   GET  /api/blobs/unreferenced?grace_days=N  -> findUnreferencedBlobs
 *   POST /api/blobs/delete_unreferenced        { sha256s, confirmed: true } -> deleteUnreferencedBlobs
 *   GET  /api/blobs/content/:sha256            -> one stored file's bytes (Story 32.7: view an unused file)
 *   GET  /api/blobs/verify/:sha256             -> verifyStoredBlob (Story 32.7: check one file)
 *
 * Story 32.7 — the audit names the attachments it lists (`attachments`), and
 * the unused-file list carries what history knows about each file (`last_known`).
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
  currentBranch,
  deleteUnreferencedBlobs,
  findUnreferencedBlobs,
  kindForMime,
  noUpstreamMessage,
  notLevelMessage,
  notOnMainReason,
  upstreamName,
  upstreamStatus,
  remoteTipsForGc,
  remoteTipsUnreadMessage,
  verifyStoredBlob,
  withRepoWriteLock,
} from '@ancestry-manager/core';
import { attachmentInfo, lastKnownInfo } from './blob-maintenance-names.js';
import { detectMimeFromStream } from './upload-attachment-validate.js';
import { RangeNotSatisfiableError, sendRanged, servedType } from '../attachments/serving-policy.js';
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
    const report = await auditBlobs(actx());
    const ids = [
      ...report.missing_blobs.map((m) => m.attachment_id),
      ...report.size_mismatches.map((m) => m.attachment_id),
      ...report.invalid_records.map((m) => m.attachment_id),
      ...report.shared_blobs.flatMap((b) => b.attachment_ids),
    ];
    return { ...report, attachments: attachmentInfo(ctx.index, ids) };
  });

  const shaParam = (request: FastifyRequest, reply: FastifyReply): string | null => {
    const sha = String((request.params as Record<string, unknown>)['sha256'] ?? '');
    if (!SHA256.test(sha)) {
      sendProblem(reply, validationProblem(request.requestId, 'blobs: the file is named by a lowercase sha256'));
      return null;
    }
    return sha;
  };

  app.get('/api/blobs/verify/:sha256', async (request, reply) => {
    if (!guard(request, reply, false)) return;
    const sha = shaParam(request, reply);
    if (!sha) return;
    return verifyStoredBlob(ctx.blobStore!, sha);
  });

  // View one stored file (an unused one has no record, so no other route serves it).
  // The type is sniffed from its first bytes; only the inline allow-list is shown inline.
  app.get('/api/blobs/content/:sha256', async (request, reply) => {
    if (!guard(request, reply, false)) return;
    const sha = shaParam(request, reply);
    if (!sha) return;
    const store = ctx.blobStore!;
    const stored = await store.stat(sha);
    if (!stored) {
      sendProblem(reply, problem({ type: ERROR_TYPES.not_found, title: 'Not stored', status: 404, detail: 'blobs/content: the store has no such file', requestId: request.requestId }));
      return;
    }
    let mime: string | undefined;
    const head = await store.get(sha, { start: 0, end: Math.min(stored.size, 4100) - 1 });
    try {
      const sniffed = await detectMimeFromStream(head);
      mime = sniffed.detected?.mime;
      sniffed.passthrough.destroy();
    } finally {
      head.destroy();
    }
    const type = servedType({ mime, kind: mime ? kindForMime(mime) : undefined });
    return sendRanged(request, reply, {
      size: stored.size,
      etag: `"${sha}"`,
      type,
      cacheControl: 'private, no-store',
      open: async (range) => {
        try {
          return await store.get(sha, range ?? undefined);
        } catch (err) {
          if (range && err instanceof RangeError) throw new RangeNotSatisfiableError(err.message);
          throw err;
        }
      },
      log: { route: 'blobs/content', size_bytes: stored.size },
    });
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
    // Storage review (2027-01-01): the list is checked against the remote's branches
    // and tags, as the delete is, so a file used only on GitHub is never shown as unused.
    // When the remote can't be read the list says so (and the delete refuses anyway).
    let remote_unchecked: string | null = null;
    let tips: Awaited<ReturnType<typeof remoteTipsForGc>> | null = null;
    try {
      tips = await remoteTipsForGc(ctx.dataRepoRoot);
      if (tips.unread > 0) remote_unchecked = remoteTipsUnreadMessage(tips.unread, tips.remote);
    } catch (err) {
      remote_unchecked = 'the branches and tags on GitHub could not be read, so files used only there may be listed here';
      request.log.warn({ request_id: request.requestId, err: (err as Error).message.split('\n')[0] }, 'blobs/unreferenced: could not read the remote tips');
    }
    let report: Awaited<ReturnType<typeof findUnreferencedBlobs>>;
    try {
      report = await findUnreferencedBlobs(actx(), { ...(graceDays !== undefined ? { graceDays } : {}), ...(tips && tips.tips.length ? { extraTips: tips.tips } : {}) });
    } finally {
      await tips?.release();
    }
    // What a delete would be checked against (local lookup, no fetch), so the screen can say so beforehand.
    let upstream: { name: string | null; remotes: boolean; problem?: string };
    try {
      const n = await upstreamName(ctx.dataRepoRoot);
      upstream = n.upstream !== null ? { name: n.upstream, remotes: true } : { name: null, remotes: n.remotes, ...(n.reason ? { problem: n.reason } : {}) };
    } catch (err) {
      upstream = { name: null, remotes: true, problem: (err as Error).message };
    }
    // Story 32.7 — names, types and last use from the data repo's history.
    let last_known: Awaited<ReturnType<typeof lastKnownInfo>> = {};
    try {
      last_known = await lastKnownInfo(ctx.dataRepoRoot, ctx.index, [...report.deletable, ...report.within_grace, ...report.age_unknown].map((b) => b.sha256));
    } catch (err) {
      request.log.warn({ request_id: request.requestId, err: (err as Error).message }, 'blobs/unreferenced: could not read the history for file names');
    }
    // Story 31.2/32.7 — off main, files used only on main look unused (and the delete is refused): say so up front.
    let branch: string | null = null;
    try {
      const why = await notOnMainReason(ctx.dataRepoRoot);
      if (why) branch = (await currentBranch(ctx.dataRepoRoot)) ?? 'another branch';
    } catch {
      // unknown: the delete re-checks
    }
    // Story 29.10 — files used on other branches count as used (core audit), so other branches no longer block a delete.
    return { ...report, upstream, last_known, off_main_branch: branch, remote_unchecked };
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
    // Story 29.10 — files used at the tip of any branch, snapshot or kept tip, or
    // in an open branch's folder, are referenced (core audit): branches no longer block.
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
    // Review 29.10 — every branch and tag on the remote (another copy's, or one deleted
    // here but kept there) counts: its tips are read, fetched if missing; unreadable ones refuse.
    let remoteTips: Awaited<ReturnType<typeof remoteTipsForGc>>;
    try {
      remoteTips = await remoteTipsForGc(ctx.dataRepoRoot);
    } catch (err) {
      if (err instanceof UpstreamFetchError) return refuse('Could not check this copy is up to date', `${err.message}; nothing was deleted`);
      return refuse('Could not read the branches and tags on GitHub', 'the remote could not be listed or fetched, so files used only on its branches or snapshots could look unused (nothing was deleted)');
    }
    if (remoteTips.unread > 0) {
      await remoteTips.release();
      return refuse('Could not read the branches and tags on GitHub', remoteTipsUnreadMessage(remoteTips.unread, remoteTips.remote));
    }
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
              { sha256s: shas, confirmed: true, extraTips: remoteTips.tips },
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
    } finally {
      await remoteTips.release();
    }
    if ('refused' in result) return refuse('This copy is not up to date', result.refused);
    request.log.info({ request_id: request.requestId, deleted: result.deleted.length, skipped: result.skipped.length, reclaimed_bytes: result.reclaimed_bytes }, 'blob clean-up from the maintenance screen');
    return { ...result, upstream };
  });
}
