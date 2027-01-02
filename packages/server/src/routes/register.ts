import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import type { OperationRegistry } from '../operations/registry.js';
import { registerGetEntityRoute } from './get-entity.js';
import { registerGetBacklinksRoute } from './get-backlinks.js';
import { registerPersonGalleryRoute } from './person-gallery.js';
import { registerTodoRoutes } from './todos.js';
import { registerQualityRoutes } from './quality.js';
import { registerBlobQueueRoute, registerHealthRoute } from './health.js';
import { registerAlbumPhotoRoutes } from './albums-photos.js';
import { registerCollectionRoutes } from './collections.js';
import { registerResolveNamesRoute } from './resolve-names.js';
import { registerBranchRoutes } from './branches.js';
import { registerBranchMergeRoutes } from './branch-merge.js';
import { registerDiffRoutes } from './diff.js';
import { registerSnapshotRoutes } from './snapshots.js';
import { registerAttachmentTranslationRoutes } from './attachment-translations.js';
import { registerQueryRoute } from './query.js';
import { registerSearchRoute } from './search.js';
import { registerListStagedWritesRoute } from './list-staged-writes.js';
import { registerGetStagedWriteRoute } from './get-staged-write.js';
import { registerAttachmentRoute } from './attachment.js';
import { registerServeAttachmentRoute } from './serve-attachment.js';
import { registerAttachmentThumbnailRoute } from './attachment-thumbnail.js';
import { registerUploadAttachmentRoute } from './upload-attachment.js';
import { registerCreateSourceRoute } from './create-source.js';
import { registerCreateEvidenceRoute } from './create-evidence.js';
import { registerCreateNoteRoute } from './create-note.js';
import { registerAttachToEntityRoute } from './attach-to-entity.js';
import { registerUpdateConclusionRoute } from './update-conclusion.js';
import { registerDeleteConclusionRoute } from './delete-conclusion.js';
import { registerUpdateSourceRegionsRoute } from './update-source-regions.js';
import { registerUpdateSourceMetadataRoute } from './update-source-metadata.js';
import { registerUpdatePlaceMetadataRoute } from './update-place-metadata.js';
import { registerMarkDisambiguationRelationRoute } from './mark-disambiguation-relation.js';
import { registerCreateArtifactRoute } from './create-artifact.js';
import { registerUpdateArtifactMetadataRoute } from './update-artifact-metadata.js';
// Person editing routes.
import { registerCreatePersonRoute } from './create-person.js';
import { registerUpdatePersonMetadataRoute } from './update-person-metadata.js';
import { registerWriteRoute } from './write-route-helper.js';
import { registerCreateConclusionRoute } from './create-conclusion.js';
import { registerUpdatePersonRelationsRoute } from './update-person-relations.js';
import { registerAttachPortraitToPersonRoute } from './attach-portrait-to-person.js';
// Attachment-entity creation route.
import { registerCreateAttachmentRoute } from './create-attachment.js';
import { registerUpdateStagedPayloadRoute } from './update-staged-payload.js';
import { registerApproveStagedWriteRoute } from './approve-staged-write.js';
import { registerRejectStagedWriteRoute } from './reject-staged-write.js';
import { registerBulkApproveStagedWritesRoute } from './bulk-approve-staged-writes.js';
import { registerBulkRejectStagedWritesRoute } from './bulk-reject-staged-writes.js';
import { registerStartBatchRoute } from './start-batch.js';
import { registerEndBatchRoute } from './end-batch.js';
import { registerListBatchesRoute } from './list-batches.js';
import { registerStagedWritesStreamRoute } from './staged-writes-stream.js';
import { registerExportGedcom7Route } from './export-gedcom-7.js';
import { registerSmartGroupsRoutes } from './smart-groups.js';
import { registerTreeNeighborhoodRoute } from './tree-neighborhood.js';
import { registerSavedViewsRoutes } from './saved-views.js';
import { registerListCategoriesRoute } from './list-categories.js';

/**
 * Wire all HTTP routes. Each route is `POST /api/<operation>` with JSON
 * body. Read operations also accept `GET /api/<operation>?...` for SPA
 * convenience (project-context.md > HTTP API conventions).
 */
export async function registerAllRoutes(
  app: FastifyInstance,
  ctx: ServerContext,
  registry: OperationRegistry,
): Promise<void> {
  // Reads
  registerHealthRoute(app, ctx);
  registerBlobQueueRoute(app, ctx);
  registerGetEntityRoute(app, ctx);
  registerGetBacklinksRoute(app, ctx);
  registerPersonGalleryRoute(app, ctx);
  registerTodoRoutes(app, ctx);
  registerQualityRoutes(app, ctx); // Epic 23
  registerAlbumPhotoRoutes(app, ctx); // Epic 24
  registerCollectionRoutes(app, ctx); // collections, people on sources
  registerResolveNamesRoute(app, ctx); // Names for record IDs
  registerBranchRoutes(app, ctx); // The working branch
  registerBranchMergeRoutes(app, ctx); // Merge per record
  registerDiffRoutes(app, ctx); // Per-record diff
  registerSnapshotRoutes(app, ctx); // Snapshots
  registerAttachmentTranslationRoutes(app, ctx);
  registerQueryRoute(app, ctx);
  registerSearchRoute(app, ctx);
  registerListStagedWritesRoute(app, ctx);
  // Single-staged-write detail fetch (HTTP-only; not an MCP tool).
  registerGetStagedWriteRoute(app, ctx);
  // SSE auto-refresh of the review queue. HTTP-only (no MCP).
  registerStagedWritesStreamRoute(app, ctx);
  registerAttachmentRoute(app, ctx);
  // ID-based serve route w/ entity-mime override.
  registerServeAttachmentRoute(app, ctx);
  // First-page PNG thumbnails for PDF Attachments (person Gallery tiles).
  registerAttachmentThumbnailRoute(app, ctx);

  // Binary uploads (inbox).
  registerUploadAttachmentRoute(app, ctx);

  // Writes (use the registry to find operation handlers)
  registerCreateSourceRoute(app, ctx, registry);
  registerCreateEvidenceRoute(app, ctx, registry);
  registerCreateNoteRoute(app, ctx, registry);
  registerAttachToEntityRoute(app, ctx, registry);
  registerUpdateConclusionRoute(app, ctx, registry);
  registerDeleteConclusionRoute(app, ctx, registry);
  registerUpdateSourceRegionsRoute(app, ctx, registry);
  registerUpdateSourceMetadataRoute(app, ctx, registry);
  registerUpdatePlaceMetadataRoute(app, ctx, registry);
  registerMarkDisambiguationRelationRoute(app, ctx, registry);
  registerCreateArtifactRoute(app, ctx, registry);
  registerUpdateArtifactMetadataRoute(app, ctx, registry);
  // Person editing routes. create_person is staged by default and
  // direct from the web app, with its own direct answer (through
  // registerWriteRoute like every other write route).
  registerCreatePersonRoute(app, ctx, registry);
  registerUpdatePersonMetadataRoute(app, ctx, registry);
  registerWriteRoute(app, ctx, registry, 'update_person_attachments', { allowDirect: true });
  // Epic 24 — photo albums: staged by default, direct from the web app.
  for (const name of ['create_album', 'update_album', 'update_album_items', 'create_photo', 'update_photo', 'update_attachment_transcription', 'update_attachment_translation', 'update_evidence_attachments', 'update_source_attachments']) {
    registerWriteRoute(app, ctx, registry, name, { allowDirect: true });
  }
  // Collections and people on sources: staged by default, direct from the web app.
  for (const name of ['create_collection', 'update_collection', 'update_collection_items', 'update_source_people']) {
    registerWriteRoute(app, ctx, registry, name, { allowDirect: true });
  }
  registerCreateConclusionRoute(app, ctx, registry);
  registerUpdatePersonRelationsRoute(app, ctx, registry);
  registerAttachPortraitToPersonRoute(app, ctx, registry);

  // Attachment-entity creation. Pairs with POST /api/upload_attachment.
  registerCreateAttachmentRoute(app, ctx, registry);

  // HTTP-only mutation of staged payloads. Not an MCP tool.
  registerUpdateStagedPayloadRoute(app, ctx);

  // Staging
  registerApproveStagedWriteRoute(app, ctx, registry);
  registerRejectStagedWriteRoute(app, ctx, registry);

  // Bulk staging operations. HTTP-only (no MCP).
  registerBulkApproveStagedWritesRoute(app, ctx, registry);
  registerBulkRejectStagedWritesRoute(app, ctx);

  // Batch lifecycle (start/end require AI provenance; list does not).
  registerStartBatchRoute(app, ctx);
  registerEndBatchRoute(app, ctx);
  registerListBatchesRoute(app, ctx);

  // GEDCOM 7 export. Direct-execute op; commits as kind:'human'.
  registerExportGedcom7Route(app, ctx);

  // Smart Groups CRUD. HTTP-only (no MCP); direct-execute.
  registerSmartGroupsRoutes(app, ctx);

  // Tree explorer graph query. HTTP-only, read-only.
  registerTreeNeighborhoodRoute(app, ctx);
  // Saved tree views CRUD. HTTP-only; direct-execute.
  registerSavedViewsRoutes(app, ctx);

  // Categories index (distinct `category:` tags + counts).
  registerListCategoriesRoute(app, ctx);
}
