import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 3.2 — replaces a Source's regions[] array. First write surface that
 * persists user-drawn-rectangle data. Same staged-write discipline as
 * update_conclusion: human approval required via approve_staged_write.
 */
export function registerUpdateSourceRegionsRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  registerWriteRoute(app, ctx, registry, 'update_source_regions');
}
