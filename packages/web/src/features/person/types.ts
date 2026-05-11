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

export interface Conclusion {
  id: string;
  fact: string;
  value: string | DateValue | Record<string, unknown>;
  surety: Surety;
  evidence_refs?: string[];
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
 * Source frontmatter — only the fields Story 2.5 reads. Full Source schema
 * is in `packages/schema/spec/json-schema/source.schema.json` (Epic 3 ships
 * the full Source detail page).
 */
export interface SourceFrontmatter {
  id: string;
  type: 'source';
  schema_version: number;
  display_name?: string;
  title?: string;
  source_type?: string;
  evidence?: Evidence[];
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
    qualifiers?: { start_time?: string; end_time?: string };
    reasoning?: string;
  }>;
  ancestry_record_id?: string;
  visibility: 'private' | 'family_only' | 'public';
  created: string;
  updated: string;
  tags?: string[];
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
}

export interface QueryResponse {
  rows: EntityRow[];
  total: number;
}

export interface Backlink {
  source_id: string;
  link_kind: 'explicit' | 'tag_match';
  /**
   * Source entity's display_name when available. Null when the source has
   * no display_name OR no entities-table row. Added in Story 2.4 so
   * `EntityLink` can render friendly names without N+1 fetches.
   */
  display_name: string | null;
}

export interface BacklinksResponse {
  backlinks: Backlink[];
}
