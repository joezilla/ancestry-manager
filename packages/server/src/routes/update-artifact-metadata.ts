import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 4.1 — Update an Artifact's editable metadata fields (display_name,
 * description, current_custodian_id, artifact_type, tags, visibility,
 * condition_notes). Per FR60 the write is staged.
 */
export function registerUpdateArtifactMetadataRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  registerWriteRoute(app, ctx, registry, 'update_artifact_metadata');
}
