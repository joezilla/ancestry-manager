import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 4.1 — Create a new Artifact entity. Per FR60 the write is staged;
 * human approval commits via `approve_staged_write`.
 */
export function registerCreateArtifactRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  registerWriteRoute(app, ctx, registry, 'create_artifact');
}
