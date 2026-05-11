import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 2.6 — Updates a Person Conclusion's `reasoning` field. The first
 * write path through the SPA. The operation goes through the standard
 * `registerWriteRoute` pipeline; the SPA sends "human-shaped" agent
 * provenance headers (`x-ai-model: human-ui`) — see the operation file's
 * doc-comment for the v0.5 design choice.
 */
export function registerUpdateConclusionRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  registerWriteRoute(app, ctx, registry, 'update_conclusion');
}
