/**
 * Branded ID types. Each entity-type ID is a string with a compile-time-only
 * brand to prevent passing a SourceId where a PersonId is expected.
 *
 * Per project-context.md > Top 10 Rule: "Branded TypeScript ID types are
 * mandatory."
 */

declare const __brand: unique symbol;

type Brand<T, B extends string> = T & { readonly [__brand]: B };

export type PersonId = Brand<string, 'PersonId'>;
export type SourceId = Brand<string, 'SourceId'>;
export type ArtifactId = Brand<string, 'ArtifactId'>;
export type PlaceId = Brand<string, 'PlaceId'>;
export type EventId = Brand<string, 'EventId'>;
export type SmartGroupId = Brand<string, 'SmartGroupId'>;
/** Story 13.1: first-class file-attachment entity. ID format: `AT-<26-char-ULID>`. */
export type AttachmentId = Brand<string, 'AttachmentId'>;
/** Story 18.1: saved tree-explorer view. ID format: `TV-<26-char-ULID>`. */
export type SavedViewId = Brand<string, 'SavedViewId'>;
/** Story 22.1: research to-do (an issue to resolve). ID format: `TD-<26-char-ULID>`. */
export type TodoId = Brand<string, 'TodoId'>;
/** Story 24.1: photo album (`AL-<ULID>`), nestable. */
export type AlbumId = Brand<string, 'AlbumId'>;
/** Story 24.1: a photo — front, optional back, people, events, notes (`PH-<ULID>`). */
export type PhotoId = Brand<string, 'PhotoId'>;
/** A titled, nestable set of sources, e.g. a family's letters (`CL-<ULID>`). */
export type CollectionId = Brand<string, 'CollectionId'>;

/** ID of an embedded sub-entity (Evidence, Conclusion, Region, Note, custody-chain Relation, AcquisitionRecord). */
export type EvidenceId = Brand<string, 'EvidenceId'>;
export type ConclusionId = Brand<string, 'ConclusionId'>;
export type RegionId = Brand<string, 'RegionId'>;
export type NoteId = Brand<string, 'NoteId'>;
export type RelationId = Brand<string, 'RelationId'>;
export type AcquisitionRecordId = Brand<string, 'AcquisitionRecordId'>;

/** Operation-scoped identifiers. */
export type RequestId = Brand<string, 'RequestId'>;
export type BatchId = Brand<string, 'BatchId'>;

/** Discriminated union of top-level entity types. ('attachment' added in Story 13.1.) */
export type EntityType =
  | 'person'
  | 'source'
  | 'artifact'
  | 'place'
  | 'event'
  | 'smart_group'
  | 'attachment'
  | 'saved_view'
  | 'todo'
  | 'album'
  | 'photo'
  | 'collection';

/** Discriminated union of top-level entity IDs. */
export type EntityId =
  | PersonId
  | SourceId
  | ArtifactId
  | PlaceId
  | EventId
  | SmartGroupId
  | AttachmentId
  | SavedViewId
  | TodoId
  | AlbumId
  | PhotoId
  | CollectionId;
