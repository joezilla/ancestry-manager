// @ancestry-manager/schema
//
// Public API for the schema package.
//
// In v0.1 (Story 1.1) the package ships the spec content only:
//   - spec/SPEC.md (narrative)
//   - spec/json-schema/*.schema.json (machine-readable)
//
// Generated TypeScript types and runtime schema-loading helpers are added in
// later stories (Story 1.4 introduces the validator that consumes these JSON
// Schemas via Ajv). Until then, this index exports a single constant for
// version tracking.
//
// External consumers (other packages in this monorepo) reference schema files
// by absolute $id URL (e.g., https://ancestry-manager.dev/schemas/v1/person.json)
// or by package-relative export path (@ancestry-manager/schema/json-schema/person.schema.json).

/**
 * Schema specification version. Advances when the published schema breaks
 * backwards compatibility and a migration is required.
 *
 * See packages/schema/spec/SPEC.md § 12 (Migration Strategy).
 */
export const SCHEMA_VERSION = 1 as const;

/**
 * Base `$id` URL for all schema files. Cross-references between schemas use
 * this base via JSON Schema `$ref`.
 */
export const SCHEMA_ID_BASE = 'https://ancestry-manager.dev/schemas/v1' as const;
