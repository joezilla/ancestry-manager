import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 5.1 — Update Place metadata (display_name, names, hierarchy,
 * coordinates, tags, visibility). Per FR60 the write is staged; human
 * approval commits via `approve_staged_write`.
 *
 * Standard `registerWriteRoute` pipeline; the SPA sends "human-shaped"
 * agent provenance headers (same v0.5 contract as update_source_metadata).
 */
export function registerUpdatePlaceMetadataRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  registerWriteRoute(app, ctx, registry, 'update_place_metadata');
}
