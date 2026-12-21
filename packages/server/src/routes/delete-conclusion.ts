import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 21.7 — deletes a Person Conclusion (a fact). Staged through the
 * standard `registerWriteRoute` pipeline, like update_conclusion; the SPA's
 * edit page sends it when a fact card is deleted and saved.
 */
export function registerDeleteConclusionRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  registerWriteRoute(app, ctx, registry, 'delete_conclusion');
}
