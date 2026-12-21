import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 13.4 — `POST /api/create_attachment`.
 *
 * Standard staged-write route delegating to `registerWriteRoute`. Pair with
 * the side-channel binary upload at `POST /api/upload_attachment` (Story
 * 13.3): upload the file, then call this route with the returned metadata
 * (attachment_id, sha256, kind, mime, local_path, size_bytes, ...).
 */
export function registerCreateAttachmentRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  // Epic 24: the web app registers its own uploads directly (photo albums).
  registerWriteRoute(app, ctx, registry, 'create_attachment', { allowDirect: true });
}
