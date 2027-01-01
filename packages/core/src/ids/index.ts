/**
 * Stable ID generation per architecture decision Step 4 and SPEC.md §3 / §4.1.
 *
 * Format: `<TYPE>-<ULID>` where ULID is 26-character Crockford-base32.
 *
 * Top-level entity types:
 *   - P  Person
 *   - S  Source
 *   - AR Artifact (Story 35.5; `A` before it, still valid — see ARTIFACT_ID_PREFIXES)
 *   - PL Place
 *   - E  Event
 *
 * Embedded sub-entity types (live inside parent entity frontmatter):
 *   - EV  Evidence (within Source)
 *   - CO  Conclusion (within target entity)
 *   - REG Region (within Source)
 *   - N   Note
 *
 * Operation-scoped:
 *   - request_id  Idempotency key on every write
 *   - batch_id    Groups related staged writes
 *
 * IDs are guaranteed unique across the archive forever (NFR13). Never re-used,
 * never re-assigned. The ULID library's collision resistance is 2^80 per
 * millisecond per machine, sufficient for this lifetime.
 *
 * Per project-context.md: ULIDs are opaque strings. Never parse them for
 * sorting/equality/display. Use this module's helpers only.
 */

import { decodeTime as ulidDecodeTime, monotonicFactory } from 'ulid';
import type {
  AcquisitionRecordId,
  ArtifactId,
  AttachmentId,
  BatchId,
  ConclusionId,
  EntityId,
  EntityType,
  EventId,
  EvidenceId,
  NoteId,
  PersonId,
  PlaceId,
  RegionId,
  RelationId,
  RequestId,
  SavedViewId,
  SmartGroupId,
  SourceId,
  TodoId,
  AlbumId,
  PhotoId,
  CollectionId,
} from '../types/id.js';

/**
 * Monotonic ULID factory. Within the same millisecond, successive calls
 * return strictly-greater ULIDs (so lexical sort matches creation order).
 *
 * Architecture commits to "ULIDs are time-ordered" — the default `ulid()`
 * factory only orders across milliseconds, not within them. The monotonic
 * factory provides full lexical ordering even when N IDs are generated in
 * the same millisecond (e.g., during a bulk import).
 */
const ulid = monotonicFactory();

/**
 * Story 35.5: every prefix an artifact id may carry — the one new artifacts
 * get first, then the legacy `A` (minted by `create_artifact` and the web's
 * "New artifact" dialog until 35.5). Both are artifacts everywhere. The
 * first entry is the one minted (`ID_PREFIXES.artifact` is derived from it).
 */
export const ARTIFACT_ID_PREFIXES = ['AR', 'A'] as const;

/** ID type prefixes. Order matches enum order on top-level types. */
export const ID_PREFIXES = {
  person: 'P',
  source: 'S',
  /**
   * Story 35.5: new artifacts get `AR-` (architecture, SPEC.md). Artifacts
   * created before it may carry `A-`; those ids stay valid forever and are
   * never renamed (NFR13). Map or match artifact ids through
   * `ARTIFACT_ID_PREFIXES` / `isArtifactId` / `entityTypeFromPrefix`, never
   * through this table alone.
   */
  artifact: ARTIFACT_ID_PREFIXES[0],
  place: 'PL',
  event: 'E',
  smart_group: 'SG',
  /** Story 13.1: first-class file-attachment entity. */
  attachment: 'AT',
  /** Story 18.1: saved tree-explorer view. */
  saved_view: 'TV',
  /** Story 22.1: research to-do. */
  todo: 'TD',
  /** Story 24.1: photo album / photo. */
  album: 'AL',
  photo: 'PH',
  /** Collections of sources (e.g. family letters). */
  collection: 'CL',
  evidence: 'EV',
  conclusion: 'CO',
  region: 'REG',
  note: 'N',
  relation: 'REL',
  acquisition_record: 'ACQ',
  request: 'request',
  batch: 'batch',
} as const;

/** Regex matching a valid ULID body (26-char Crockford-base32). */
const ULID_BODY_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Validate an ID has the expected prefix and a well-formed ULID body.
 * Cheap pre-flight check; the JSON Schema validator performs the same check
 * during writes.
 */
export function isValidId(id: string, expectedPrefix: string): boolean {
  const dashIdx = id.indexOf('-');
  if (dashIdx === -1) return false;
  const prefix = id.slice(0, dashIdx);
  const body = id.slice(dashIdx + 1);
  return prefix === expectedPrefix && ULID_BODY_PATTERN.test(body);
}

/** Story 35.5: an artifact id with either prefix (`AR-<ULID>` or the legacy `A-<ULID>`). */
export function isArtifactId(id: string): boolean {
  return ARTIFACT_ID_PREFIXES.some((p) => isValidId(id, p));
}

/** Extract the ULID body (without prefix) from a typed ID. */
export function ulidBodyOf(id: string): string {
  const dashIdx = id.indexOf('-');
  if (dashIdx === -1) {
    throw new Error(`Invalid ID format: missing dash separator in "${id}"`);
  }
  return id.slice(dashIdx + 1);
}

/**
 * Recover the millisecond UNIX timestamp encoded in the ULID prefix bits.
 * Useful for sort-by-creation queries; never use for equality logic.
 */
export function decodeIdTime(id: string): number {
  return ulidDecodeTime(ulidBodyOf(id));
}

// === Top-level entity ID generators ===

export function newPersonId(): PersonId {
  return `${ID_PREFIXES.person}-${ulid()}` as PersonId;
}

export function newSourceId(): SourceId {
  return `${ID_PREFIXES.source}-${ulid()}` as SourceId;
}

export function newArtifactId(): ArtifactId {
  return `${ID_PREFIXES.artifact}-${ulid()}` as ArtifactId;
}

export function newPlaceId(): PlaceId {
  return `${ID_PREFIXES.place}-${ulid()}` as PlaceId;
}

export function newEventId(): EventId {
  return `${ID_PREFIXES.event}-${ulid()}` as EventId;
}

export function newSmartGroupId(): SmartGroupId {
  return `${ID_PREFIXES.smart_group}-${ulid()}` as SmartGroupId;
}

/** Story 18.1: saved tree-explorer view (`TV-<ULID>`). */
export function newSavedViewId(): SavedViewId {
  return `${ID_PREFIXES.saved_view}-${ulid()}` as SavedViewId;
}

/** Story 22.1: research to-do (`TD-<ULID>`). */
export function newTodoId(): TodoId {
  return `${ID_PREFIXES.todo}-${ulid()}` as TodoId;
}

/** Story 24.1: photo album (`AL-<ULID>`). */
export function newAlbumId(): AlbumId {
  return `${ID_PREFIXES.album}-${ulid()}` as AlbumId;
}

/** Story 24.1: photo (`PH-<ULID>`). */
export function newPhotoId(): PhotoId {
  return `${ID_PREFIXES.photo}-${ulid()}` as PhotoId;
}

/** A collection of sources (`CL-<ULID>`). */
export function newCollectionId(): CollectionId {
  return `${ID_PREFIXES.collection}-${ulid()}` as CollectionId;
}

/** Story 13.1: first-class file-attachment entity (`AT-<ULID>`). */
export function newAttachmentId(): AttachmentId {
  return `${ID_PREFIXES.attachment}-${ulid()}` as AttachmentId;
}

/**
 * Generate a top-level entity ID by type discriminator. Useful for code paths
 * that work generically over entity types (importers, validators).
 */
export function newEntityId(type: EntityType): EntityId {
  switch (type) {
    case 'person':
      return newPersonId();
    case 'source':
      return newSourceId();
    case 'artifact':
      return newArtifactId();
    case 'place':
      return newPlaceId();
    case 'event':
      return newEventId();
    case 'smart_group':
      return newSmartGroupId();
    case 'attachment':
      return newAttachmentId();
    case 'saved_view':
      return newSavedViewId();
    case 'todo':
      return newTodoId();
    case 'album':
      return newAlbumId();
    case 'photo':
      return newPhotoId();
    case 'collection':
      return newCollectionId();
  }
}

// === Sub-entity ID generators ===

export function newEvidenceId(): EvidenceId {
  return `${ID_PREFIXES.evidence}-${ulid()}` as EvidenceId;
}

export function newConclusionId(): ConclusionId {
  return `${ID_PREFIXES.conclusion}-${ulid()}` as ConclusionId;
}

export function newRegionId(): RegionId {
  return `${ID_PREFIXES.region}-${ulid()}` as RegionId;
}

export function newNoteId(): NoteId {
  return `${ID_PREFIXES.note}-${ulid()}` as NoteId;
}

export function newRelationId(): RelationId {
  return `${ID_PREFIXES.relation}-${ulid()}` as RelationId;
}

export function newAcquisitionRecordId(): AcquisitionRecordId {
  return `${ID_PREFIXES.acquisition_record}-${ulid()}` as AcquisitionRecordId;
}

// === Operation-scoped ID generators ===

export function newRequestId(): RequestId {
  return ulid() as RequestId;
}

export function newBatchId(): BatchId {
  return ulid() as BatchId;
}

/**
 * Map an entity ID prefix string back to its EntityType. Useful when reading
 * an ID from disk and needing to route to the right loader.
 *
 * Returns null for unrecognized prefixes (e.g., a malformed file in the data
 * repo). Callers should treat null as a validation failure, not silently skip.
 */
export function entityTypeFromPrefix(prefix: string): EntityType | null {
  switch (prefix) {
    case 'P':
      return 'person';
    case 'S':
      return 'source';
    case 'AR':
    case 'A': // Story 35.5: legacy artifact prefix, still valid.
      return 'artifact';
    case 'PL':
      return 'place';
    case 'E':
      return 'event';
    case 'SG':
      return 'smart_group';
    case 'AT':
      return 'attachment';
    case 'TV':
      return 'saved_view';
    case 'TD':
      return 'todo';
    case 'AL':
      return 'album';
    case 'PH':
      return 'photo';
    case 'CL':
      return 'collection';
    default:
      return null;
  }
}

/**
 * Extract the prefix portion of any ID (everything before the first dash).
 */
export function prefixOf(id: string): string {
  const dashIdx = id.indexOf('-');
  return dashIdx === -1 ? '' : id.slice(0, dashIdx);
}
