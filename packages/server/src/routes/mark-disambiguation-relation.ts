import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 5.3 — Record a disambiguation relation (different / candidate_same)
 * between two Persons. Atomic two-entity write via `withTransaction`.
 */
export function registerMarkDisambiguationRelationRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  registerWriteRoute(app, ctx, registry, 'mark_disambiguation_relation');
}
