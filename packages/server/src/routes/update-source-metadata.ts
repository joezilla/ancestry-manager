import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerWriteRoute } from './write-route-helper.js';

/**
 * Story 3.4 — Update a Source's editable metadata fields (title, author,
 * date_published, repository, tags, visibility, source_type,
 * external_image_url, retained_without_transcription). Per FR60 the write
 * stages; human approval commits via `approve_staged_write`.
 *
 * Standard `registerWriteRoute` pipeline; the SPA sends "human-shaped"
 * agent provenance headers.
 */
export function registerUpdateSourceMetadataRoute(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): void {
  // direct_execute from the web app (the document date on a source's People panel);
  // without it the edit is staged as before.
  registerWriteRoute(app, ctx, registry, 'update_source_metadata', { allowDirect: true });
}
