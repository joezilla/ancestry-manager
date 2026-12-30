import { OperationRegistry } from './registry.js';
import { createSourceOperation } from './create-source.js';
import { createEvidenceOperation } from './create-evidence.js';
import { createNoteOperation } from './create-note.js';
import { attachToEntityOperation } from './attach-to-entity.js';
import { updateConclusionOperation } from './update-conclusion.js';
import { deleteConclusionOperation } from './delete-conclusion.js';
import { updateSourceRegionsOperation } from './update-source-regions.js';
import { updateSourceMetadataOperation } from './update-source-metadata.js';
import { updatePlaceMetadataOperation } from './update-place-metadata.js';
import { markDisambiguationRelationOperation } from './mark-disambiguation-relation.js';
import { createArtifactOperation } from './create-artifact.js';
import { updateArtifactMetadataOperation } from './update-artifact-metadata.js';
// Story 12.4 — Person editing backend.
import { createPersonOperation } from './create-person.js';
import { updatePersonMetadataOperation } from './update-person-metadata.js';
import { createConclusionOperation } from './create-conclusion.js';
import { updatePersonRelationsOperation } from './update-person-relations.js';
import { attachPortraitToPersonOperation } from './attach-portrait-to-person.js';
// Story 13.4 — Attachment-entity creation.
import { createAttachmentOperation } from './create-attachment.js';
import { updatePersonAttachmentsOperation } from './update-person-attachments.js';
import { PHOTO_OPERATIONS } from './photos.js';
import { COLLECTION_OPERATIONS } from './collections.js';
import { updateAttachmentTranscriptionOperation, updateAttachmentTranslationOperation } from './attachment-transcription.js';
import { updateEvidenceAttachmentsOperation } from './update-evidence-attachments.js';
import { updateSourceAttachmentsOperation } from './update-source-attachments.js';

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
export { deleteConclusionOperation } from './delete-conclusion.js';
export { updateSourceRegionsOperation } from './update-source-regions.js';
export { updateSourceMetadataOperation } from './update-source-metadata.js';
export { updatePlaceMetadataOperation } from './update-place-metadata.js';
export { markDisambiguationRelationOperation } from './mark-disambiguation-relation.js';
export { createArtifactOperation } from './create-artifact.js';
export { updateArtifactMetadataOperation } from './update-artifact-metadata.js';
// Story 12.4
export { createPersonOperation } from './create-person.js';
export { updatePersonMetadataOperation } from './update-person-metadata.js';
export { createConclusionOperation } from './create-conclusion.js';
export { updatePersonRelationsOperation } from './update-person-relations.js';
export { attachPortraitToPersonOperation } from './attach-portrait-to-person.js';
// Story 13.4
export { createAttachmentOperation } from './create-attachment.js';
export type {
  CreateAttachmentArgs,
  CreateAttachmentPayload,
} from './create-attachment.js';
export type { CreateSourceArgs, CreateSourcePayload } from './create-source.js';
export type { CreateEvidenceArgs, CreateEvidencePayload } from './create-evidence.js';
export type { CreateNoteArgs, CreateNotePayload } from './create-note.js';
export type { AttachToEntityArgs, AttachToEntityPayload } from './attach-to-entity.js';
export type { UpdateConclusionArgs, UpdateConclusionPayload } from './update-conclusion.js';
export type { DeleteConclusionArgs, DeleteConclusionPayload } from './delete-conclusion.js';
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
export type { CreatePersonArgs, CreatePersonPayload } from './create-person.js';
export type {
  UpdatePersonMetadataArgs,
  UpdatePersonMetadataPayload,
  PersonMetadataPatch,
} from './update-person-metadata.js';
export type {
  CreateConclusionArgs,
  CreateConclusionPayload,
} from './create-conclusion.js';
export type {
  UpdatePersonRelationsArgs,
  UpdatePersonRelationsPayload,
} from './update-person-relations.js';
export type {
  AttachPortraitToPersonArgs,
  AttachPortraitToPersonPayload,
} from './attach-portrait-to-person.js';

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
  r.register(deleteConclusionOperation); // Story 21.7
  r.register(updateSourceRegionsOperation);
  r.register(updateSourceMetadataOperation);
  r.register(updatePlaceMetadataOperation);
  r.register(markDisambiguationRelationOperation);
  r.register(createArtifactOperation);
  r.register(updateArtifactMetadataOperation);
  // Story 12.4 — 5 Person-editing operations.
  r.register(createPersonOperation);
  r.register(updatePersonMetadataOperation);
  r.register(createConclusionOperation);
  r.register(updatePersonRelationsOperation);
  r.register(attachPortraitToPersonOperation);
  // Story 13.4 — Attachment-entity creation.
  r.register(createAttachmentOperation);
  r.register(updatePersonAttachmentsOperation); // Story 21.6
  for (const op of PHOTO_OPERATIONS) r.register(op as never); // Epic 24
  for (const op of COLLECTION_OPERATIONS) r.register(op as never); // collections, people on sources
  r.register(updateAttachmentTranscriptionOperation as never); // document transcriptions
  r.register(updateAttachmentTranslationOperation as never); // …and their translations
  r.register(updateEvidenceAttachmentsOperation as never);
  r.register(updateSourceAttachmentsOperation as never);
  return r;
}
