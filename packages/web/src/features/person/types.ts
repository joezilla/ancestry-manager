/**
 * Local TypeScript mirrors of the schema/core types this feature consumes.
 *
 * The web package has no runtime dep on `@ancestry-manager/schema` or
 * `@ancestry-manager/core` (architecture rule: see architecture.md > Package
 * dependency graph). These mirrors keep the contract explicit; the canonical
 * authority is `packages/schema/spec/json-schema/person.schema.json` (and the
 * `EntityRow` shape in `packages/core/src/index-db/query.ts`).
 *
 * If you change a field on one side, change it on the other.
 */

/**
 * Confidence level attached to any claim. Mirrors
 * `packages/schema/spec/json-schema/surety.schema.json` exactly — keep in
 * sync. Story 2.3 shipped this with a transcription error (`'disproven'`
 * instead of `'negligible'`); Story 2.4 fixed it.
 */
export type Surety = 'negligible' | 'low' | 'medium' | 'high' | 'certain';

export type DateValue =
  | { precision: 'exact'; value: string; surety: Surety }
  | { precision: 'circa'; value: string; tolerance_years?: number; surety: Surety }
  | { precision: 'before'; value: string; surety: Surety }
  | { precision: 'after'; value: string; surety: Surety }
  | { precision: 'between'; from: string; to: string; surety: Surety };

/** Story 18.1 — nature of a parent/child link (birth when absent). */
export type RelationPedigree = 'birth' | 'adoptive' | 'candidate';

export interface Conclusion {
  id: string;
  fact: string;
  value: string | DateValue | Record<string, unknown>;
  surety: Surety;
  evidence_refs?: string[];
  /** Story 21.5 — media attached to the fact (AT- ids). */
  attachment_ids?: string[];
  preferred?: boolean;
  reasoning?: string;
  qualifiers?: Record<string, unknown>;
}

/**
 * AI/human provenance shape mirrored from `packages/core/src/types/frontmatter.ts`.
 * Story 2.5 surfaces this on Evidence claims (AC5). Update both sides if it changes.
 */
export type Provenance =
  | { kind: 'human' }
  | {
      kind: 'agent';
      model: string;
      version: string;
      prompt_template_id: string;
    };

/**
 * Evidence claim — observed in a Source's frontmatter.evidence[] array.
 * Mirrors `packages/schema/spec/json-schema/evidence.schema.json` exactly
 * (Story 2.5 review patch P3 fixed an earlier drift).
 *
 * Schema-required: `id`, `statement`, `surety`, `created`, `created_by`.
 * Schema `additionalProperties: false` — do not add fields here that aren't
 * in the canonical schema.
 */
export interface Evidence {
  id: string; // EV-<ULID>
  statement: string;
  subject_refs?: string[];
  region_id?: string;
  /** Story 20.5 — the scans (AT- ids of the Source's attachments) the claim was read from. */
  attachment_ids?: string[];
  surety: Surety;
  qualifiers?: {
    start_time?: string;
    end_time?: string;
    recorder?: string;
    recording_date?: string;
  };
  reasoning_note?: string;
  /** Required per schema — ISO 8601 timestamp when this Evidence was recorded. */
  created: string;
  /** Required per schema — provenance of the recorder (human or agent). */
  created_by: Provenance;
}

/**
 * Region — a bounding box (or polygon) on a Source image, optionally carrying
 * a transcription, claim, or note attachment. Mirrors
 * `packages/schema/spec/json-schema/region.schema.json` exactly.
 *
 * Story 3.1 reads (`regions?: Region[]` on SourceFrontmatter); Story 3.2 lights
 * up Annotorious to draw + edit them. The type lives here (next to
 * SourceFrontmatter) because both source and person features will consume it.
 */
export interface RegionRectangle {
  kind: 'rectangle';
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RegionPolygon {
  kind: 'polygon';
  points: Array<{ x: number; y: number }>;
}

export type RegionShape = RegionRectangle | RegionPolygon;

export type RegionAttachment =
  | { kind: 'transcription'; text: string; language?: string }
  | { kind: 'claim'; evidence_id: string }
  | { kind: 'note'; text: string };

export interface Region {
  id: string; // REG-<ULID>
  shape: RegionShape;
  /** Story 20.5 — the scan (one of the Source's attachments[]) the region is drawn on. */
  attachment_id?: string;
  /** Story 20.5 — 1-based page of a multi-page attachment. */
  page?: number;
  /** The region's annotation (transcription / claim / note) — not a file. */
  attachment?: RegionAttachment;
  created: string;
  created_by: Provenance;
}

/**
 * EXIF metadata captured at inbox ingest. All fields optional. Schema lives
 * in source.schema.json and permits additional properties for forward
 * compatibility — mirror that with an index signature.
 */
export interface SourceExif {
  datetime_original?: string;
  gps_latitude?: number;
  gps_longitude?: number;
  make?: string;
  model?: string;
  iso_speed?: number;
  focal_length_mm?: number;
  [key: string]: unknown;
}

/**
 * Source frontmatter. Mirrors `packages/schema/spec/json-schema/source.schema.json`
 * (the full Source surface — Story 3.1 expanded what Story 2.5 stubbed). Schema
 * is allOf with frontmatter-base — visibility/created/updated/created_by/etc.
 * come from the base; this interface lists Source-specific fields explicitly.
 */
export interface SourceFrontmatter {
  id: string;
  type: 'source';
  schema_version: number;
  display_name?: string;
  title?: string;
  source_type?: string;
  /**
   * Recorder, photographer, or creating institution. May be a Person ID in the
   * `[[person:P-...]]` form or free text — the UI must detect both shapes.
   */
  author?: string;
  date_published?: DateValue;
  repository?: string;
  /** Relative path inside the data repo to a locally-stored image. */
  image_local_path?: string;
  /** URL of an externally-hosted image (e.g., Ancestry-hosted source). */
  external_image_url?: string;
  exif?: SourceExif;
  regions?: Region[];
  evidence?: Evidence[];
  ancestry_source_id?: string;
  tags?: string[];
  /**
   * Story 3.4 — explicit "intentionally retained without a transcription" flag.
   * Distinguishes "curated" Sources (`true`) from "abandoned/untouched"
   * Sources (absent/`false`). UI surfaces it as a switch in the metadata
   * editor; query/dashboard surfaces use it to triage what still needs work.
   */
  retained_without_transcription?: boolean;
  /**
   * Story 13.5 — multi-format attachments mounted on this Source via the
   * Attachment-as-first-class-entity model. Each entry references an AT-<ULID>
   * Attachment (see `features/attachments/types.ts` for the entity shape).
   * Story 14.1 iterates this array on `SourceView` to render `<AttachmentSlot>`.
   */
  attachments?: ReadonlyArray<{
    attachment_id: string;
    role?: string;
    caption?: string;
  }>;
  visibility: 'private' | 'family_only' | 'public';
  created: string;
  updated: string;
  created_by_kind: 'human' | 'agent';
  created_by_agent: string | null;
  [key: string]: unknown;
}

export interface SourceResponse {
  frontmatter: SourceFrontmatter;
  body: string;
}

/**
 * Story 5.1 — Place name-history entry. Mirrors `place.schema.json` (names[]).
 * The DateValue fields define the *temporal validity* of the name; an entry
 * with both undefined applies "forever". Evidence refs cite Sources/Evidence
 * that justify the name (composite `S-<ULID>#EV-<ULID>` form).
 */
export interface PlaceNameEntry {
  name: string;
  language?: string;
  from?: DateValue;
  to?: DateValue;
  evidence_refs?: string[];
}

/**
 * Story 5.1 — Place hierarchy entry. Each entry pins this Place as a child of
 * `parent_id` for the bounded time window (or "forever" when both bounds are
 * absent). Cycles must be prevented at the editor; the server has no graph
 * validator yet.
 */
export interface PlaceHierarchyEntry {
  parent_id: string;
  from?: DateValue;
  to?: DateValue;
  evidence_refs?: string[];
}

/**
 * Story 5.1 — Place frontmatter. Mirrors `place.schema.json`. Only fields the
 * SPA needs are listed explicitly; the index signature catches extras (the
 * schema permits `additionalProperties: true` at the base via allOf).
 */
export interface PlaceFrontmatter {
  id: string;
  type: 'place';
  schema_version: number;
  display_name: string;
  names?: PlaceNameEntry[];
  hierarchy?: PlaceHierarchyEntry[];
  coordinates?: {
    latitude: number;
    longitude: number;
    precision_meters?: number;
  };
  ancestry_record_id?: string;
  tags?: string[];
  visibility: 'private' | 'family_only' | 'public';
  created: string;
  updated: string;
  created_by_kind: 'human' | 'agent';
  created_by_agent: string | null;
  [key: string]: unknown;
}

export interface PlaceResponse {
  frontmatter: PlaceFrontmatter;
  body: string;
}

/**
 * Story 4.1 — custody chain entry (read-mode in this story; Story 4.2 ships
 * the editor). Mirrors `artifact.schema.json` `custody_chain[]`. The current
 * custodian is also denormalized to `current_custodian_id` on the parent
 * frontmatter for v0.5 simplicity.
 */
export type CustodyChainKind =
  | 'made-by'
  | 'owned-by'
  | 'inherited-by'
  | 'currently-held-by'
  | 'loaned-to'
  | 'lost'
  | 'sold-to'
  | 'donated-to';

export interface CustodyChainEntry {
  id: string;
  kind: CustodyChainKind;
  surety: Surety;
  person_id?: string | undefined;
  person_name_freeform?: string | undefined;
  from?: DateValue | undefined;
  to?: DateValue | undefined;
  evidence_refs?: string[] | undefined;
  photos?: string[] | undefined;
  acquisition?:
    | {
        method?: 'gift' | 'inheritance' | 'purchase' | 'found' | 'made' | 'loan' | 'unknown';
        from_person_id?: string;
        backstory?: string;
      }
    | undefined;
  created: string;
  created_by: Provenance;
}

/** Story 4.3 — Acquisition record. Mirrors `artifact.schema.json` `acquisition_records[]`. */
export type AcquisitionMethod =
  | 'gift'
  | 'inheritance'
  | 'purchase'
  | 'found'
  | 'loan'
  | 'commission'
  | 'unknown';

export interface AcquisitionRecord {
  id: string;
  method: AcquisitionMethod;
  from_person_id?: string | undefined;
  date?: DateValue | undefined;
  location?: string | undefined;
  price?: string | undefined;
  backstory?: string | undefined;
  custody_chain_link?: string | undefined;
  created: string;
  created_by: Provenance;
}

/**
 * Story 4.1 — Artifact frontmatter. Mirrors `artifact.schema.json`.
 *
 * `display_name` is required by the canonical schema; `description` is
 * required at the boundary by `create_artifact` (Story 4.1) but is optional
 * on the schema for forward-compat with imported (e.g., GEDCOM) artifacts.
 *
 * `current_custodian_id` is a denormalized pointer to the Person who
 * currently holds the artifact — see comment on the schema for why it's
 * stored independently of `custody_chain[]`.
 */
export interface ArtifactFrontmatter {
  id: string;
  type: 'artifact';
  schema_version: number;
  display_name: string;
  description?: string;
  current_custodian_id?: string;
  artifact_type?: string;
  custody_chain?: CustodyChainEntry[];
  acquisition_records?: AcquisitionRecord[];
  condition_notes?: string;
  ancestry_record_id?: string;
  tags?: string[];
  /**
   * Story 13.1 — DEPRECATED legacy field. Primary photo basename under
   * `attachments/img/`. Pre-Story-13.2-migration entities still carry it;
   * new writes (Story 14.5+) go through `attachments[]` only. The
   * ArtifactView keeps a single-image fallback that consumes this field
   * for unmigrated entities.
   */
  attachment_id?: string;
  /**
   * Story 13.5 — multi-format attachments mounted on this Artifact via
   * the Attachment-as-first-class-entity model. Each entry references an
   * AT-<ULID> Attachment. Populated by Story 14.5's chained-pipeline
   * upload via `attach_to_entity`; iterated on `ArtifactView` to render
   * `<AttachmentSlot>` per entry.
   */
  attachments?: ReadonlyArray<{
    attachment_id: string;
    role?: string;
    caption?: string;
  }>;
  visibility: 'private' | 'family_only' | 'public';
  created: string;
  updated: string;
  created_by_kind: 'human' | 'agent';
  created_by_agent: string | null;
  [key: string]: unknown;
}

export interface ArtifactResponse {
  frontmatter: ArtifactFrontmatter;
  body: string;
}

/** Person frontmatter as returned by `/api/get_entity?id=P-...` */
export interface PersonFrontmatter {
  id: string;
  type: 'person';
  schema_version: number;
  display_name: string;
  sex?: 'male' | 'female' | 'unknown' | 'other';
  conclusions?: Conclusion[];
  relations?: Array<{
    kind: string;
    other_id: string;
    evidence_refs?: string[];
    surety: Surety;
    qualifiers?: { start_time?: string; end_time?: string; end_reason?: string };
    reasoning?: string;
    /** Story 18.1 — nature of a parent/child link. Absent = birth. */
    pedigree?: RelationPedigree;
    /** Story 12.6 review P7 — per-relation provenance. */
    created_by?: {
      kind: 'human' | 'agent';
      model?: string;
      version?: string;
      prompt_template_id?: string;
    };
    /** Story 12.6 review P7 — ISO-8601 timestamp when first written. */
    created_at?: string;
  }>;
  ancestry_record_id?: string;
  /**
   * Story 12.4 — relative basename under `attachments/img/` of the
   * Person's portrait image (e.g., `01HX2YZ3AB04-otto.jpg`). Written by
   * `attach_portrait_to_person`. Rendered by EnrichedIdentityHeader
   * (Story 12.7 portrait-fix).
   */
  portrait_attachment_id?: string;
  /** Story 21.6 — the person's gallery: Attachments bound to them. */
  attachments?: ReadonlyArray<{ attachment_id: string; role?: string; caption?: string }>;
  visibility: 'private' | 'family_only' | 'public';
  created: string;
  updated: string;
  tags?: string[];
  /**
   * Story 5.3 — "definitely different" Persons. Both sides of a pair point
   * at each other; the future merge-suggester (Epic 10) skips pairs that
   * appear in either list. The server's `mark_disambiguation_relation` op
   * is the only writer.
   */
  dnd_pair_ids?: string[];
  /**
   * Story 5.3 — "candidate same person" Persons. Each entry pins another
   * Person ID + the human's reasoning at the time + when it was recorded.
   * Symmetric — both Persons receive the same entry shape (pointing at the
   * other) in one transactional write.
   */
  candidate_merge_with?: Array<{
    person_id: string;
    reasoning?: string;
    recorded_at: string;
  }>;
  [key: string]: unknown;
}

export interface PersonResponse {
  frontmatter: PersonFrontmatter;
  body: string;
}

/** Row shape returned by `/api/query` for the entities table. */
export interface EntityRow {
  id: string;
  type: 'person' | 'source' | 'artifact' | 'place' | 'event';
  schema_version: number;
  display_name: string | null;
  visibility: 'private' | 'family_only' | 'public';
  created: string;
  updated: string;
  created_by_kind: 'human' | 'agent';
  created_by_agent: string | null;
  updated_by_kind: 'human' | 'agent';
  updated_by_agent: string | null;
  ancestry_record_id: string | null;
  file_path: string;
  /**
   * Story 3.1: denormalized from `Source.frontmatter.source_type`. Always null
   * for non-Source rows; null for Sources captured before the field existed.
   */
  source_type: string | null;
  /**
   * Story 3.1: tags array, aggregated from the SQLite `entity_tags` table.
   * Always a real array (empty when entity has no tags) — SPA code does not
   * branch on `tags ?? []`.
   */
  tags: string[];
}

export interface QueryResponse {
  rows: EntityRow[];
  total: number;
}

// Story 8.4: Backlink + BacklinksResponse types live in
// `features/backlinks/types.ts`. Import them directly from there.
