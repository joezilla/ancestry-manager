import type { EntityType } from './id.js';

/**
 * Universal frontmatter fields present on every entity file.
 * Mirror of packages/schema/spec/json-schema/frontmatter-base.schema.json.
 *
 * Per-entity-type extensions live in their own types files (added as features
 * land). Until the Ajv-backed validator (Story 1.4) types are generated, this
 * minimal shape is the runtime contract for canonical-store I/O.
 */
export interface FrontmatterBase {
  id: string;
  type: EntityType;
  schema_version: number;
  created: string;
  created_by: Provenance;
  updated: string;
  updated_by: Provenance;
  visibility: 'private' | 'family_only' | 'public';
  tags?: string[];
  /** Per-entity-type extensions go here. Validated against per-type schemas. */
  [key: string]: unknown;
}

/** Provenance shape. Mirror of provenance.schema.json. */
export type Provenance = HumanProvenance | AgentProvenance;

export interface HumanProvenance {
  kind: 'human';
  /** Story 27.3 — the account that made the change (auth mode only). */
  user?: string;
}

export interface AgentProvenance {
  kind: 'agent';
  model: string;
  version: string;
  prompt_template_id: string;
  /** Story 27.3 — the account the agent acted for (auth mode only). */
  user?: string;
}

/** The on-disk representation of an entity: frontmatter + markdown body. */
export interface EntityFile {
  frontmatter: FrontmatterBase;
  body: string;
}
