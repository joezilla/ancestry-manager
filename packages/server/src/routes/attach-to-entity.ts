import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

export function registerAttachToEntityRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  // Story 26.4b — `direct_execute` from the web app (the portrait upload of a
  // blob image applies at once, like the gallery's own edits); staged by default.
  registerWriteRoute(app, ctx, registry, 'attach_to_entity', { allowDirect: true });
}
