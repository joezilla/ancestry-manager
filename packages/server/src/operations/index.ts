import { OperationRegistry } from './registry.js';
import { createSourceOperation } from './create-source.js';
import { createEvidenceOperation } from './create-evidence.js';
import { createNoteOperation } from './create-note.js';
import { attachToEntityOperation } from './attach-to-entity.js';
import { updateConclusionOperation } from './update-conclusion.js';
import { updateSourceRegionsOperation } from './update-source-regions.js';
import { updateSourceMetadataOperation } from './update-source-metadata.js';
import { updatePlaceMetadataOperation } from './update-place-metadata.js';
import { markDisambiguationRelationOperation } from './mark-disambiguation-relation.js';
import { createArtifactOperation } from './create-artifact.js';
import { updateArtifactMetadataOperation } from './update-artifact-metadata.js';

export { OperationRegistry } from './registry.js';
export type {
  AnyOperationDefinition,
  JsonSchemaFragment,
  OperationDefinition,
  OperationExecutionCtx,
} from './types.js';
export { createSourceOperation } from './create-source.js';
export { createEvidenceOperation } from './create-evidence.js';
export { createNoteOperation } from './create-note.js';
export { attachToEntityOperation } from './attach-to-entity.js';
export { updateConclusionOperation } from './update-conclusion.js';
export { updateSourceRegionsOperation } from './update-source-regions.js';
export { updateSourceMetadataOperation } from './update-source-metadata.js';
export { updatePlaceMetadataOperation } from './update-place-metadata.js';
export { markDisambiguationRelationOperation } from './mark-disambiguation-relation.js';
export { createArtifactOperation } from './create-artifact.js';
export { updateArtifactMetadataOperation } from './update-artifact-metadata.js';
export type { CreateSourceArgs, CreateSourcePayload } from './create-source.js';
export type { CreateEvidenceArgs, CreateEvidencePayload } from './create-evidence.js';
export type { CreateNoteArgs, CreateNotePayload } from './create-note.js';
export type { AttachToEntityArgs, AttachToEntityPayload } from './attach-to-entity.js';
export type { UpdateConclusionArgs, UpdateConclusionPayload } from './update-conclusion.js';
export type {
  UpdateSourceRegionsArgs,
  UpdateSourceRegionsPayload,
  Region,
  RegionShape,
  RegionAttachment,
} from './update-source-regions.js';
export type {
  UpdateSourceMetadataArgs,
  UpdateSourceMetadataPayload,
  SourceMetadataPatch,
} from './update-source-metadata.js';
export type {
  UpdatePlaceMetadataArgs,
  UpdatePlaceMetadataPayload,
  PlaceMetadataPatch,
} from './update-place-metadata.js';
export type {
  MarkDisambiguationRelationArgs,
  MarkDisambiguationRelationPayload,
} from './mark-disambiguation-relation.js';
export type { CreateArtifactArgs, CreateArtifactPayload } from './create-artifact.js';
export type {
  UpdateArtifactMetadataArgs,
  UpdateArtifactMetadataPayload,
  ArtifactMetadataPatch,
} from './update-artifact-metadata.js';

/**
 * Build the default registry containing all v0.1 write operations.
 * Story 7.x adds `start_batch` / `end_batch`; Story 7.7 adds `export_gedcom`.
 */
export function buildDefaultRegistry(): OperationRegistry {
  const r = new OperationRegistry();
  r.register(createSourceOperation);
  r.register(createEvidenceOperation);
  r.register(createNoteOperation);
  r.register(attachToEntityOperation);
  r.register(updateConclusionOperation);
  r.register(updateSourceRegionsOperation);
  r.register(updateSourceMetadataOperation);
  r.register(updatePlaceMetadataOperation);
  r.register(markDisambiguationRelationOperation);
  r.register(createArtifactOperation);
  r.register(updateArtifactMetadataOperation);
  return r;
}
