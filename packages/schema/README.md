# @ancestry-manager/schema

The native schema specification for `ancestry_manager` — a GEDCOM-7-superset for personal genealogy archives with first-class artifacts, three-layer evidence, and AI-peer provenance.

## What's in this package

- **`spec/SPEC.md`** — the prose specification. Read this first for design intent. Sufficient, with the JSON Schema files, for an independent re-implementation.
- **`spec/json-schema/`** — 12 JSON Schema 2020-12 files. Machine-readable validation contracts for every entity and sub-entity type.

## What this package will become

Once the monorepo is bootstrapped (Story 1.2) and TypeScript types are generated (`json-schema-to-typescript`), this package will also export:

- `src/index.ts` — TypeScript types generated from the JSON Schemas, plus runtime helpers for schema loading + validation.

These additions are **not** in v0.1 Story 1.1 scope. Story 1.1's scope is the spec itself — the canonical contract that gates all subsequent code.

## Spec status

| Aspect | Status |
|---|---|
| Schema version | **1** (initial) |
| License | TBD (MIT or Apache 2.0; decided before first public commit per FR62) |
| Stability | Draft. Locked at v0.1 acceptance gate (Story 1.10). Further changes require a migration script per `spec/SPEC.md > §12`. |

## Reading order for newcomers

1. **`spec/SPEC.md`** — §1 (Principles) and §3 (Entity Types) give the mental model in ~5 minutes. §7 (Three-Layer Evidence Model) is the load-bearing concept.
2. **`spec/json-schema/frontmatter-base.schema.json`** — the universal frontmatter fields on every entity.
3. **`spec/json-schema/person.schema.json`** — most representative top-level entity.
4. **`spec/json-schema/source.schema.json`** + **`evidence.schema.json`** + **`region.schema.json`** — the Source-with-embedded-Evidence pattern; the most schema-unusual structure.
5. **`spec/json-schema/artifact.schema.json`** — the genuine-whitespace pattern; custody chains.

## Validation

JSON Schema 2020-12 files are validated by [Ajv](https://ajv.js.org/) v8 with the `addFormats` plugin in the `packages/core/schema-validation/` module (Story 1.4). All cross-schema `$ref`s use the absolute `$id` URLs at the `https://ancestry-manager.dev/schemas/v1/` base.

## Position in the planning trio

This spec is the v0.1 deliverable that **gates all subsequent code** per the architecture's "schema-first" sequencing. NFR9 says: *"Schema specification is published as a public open-source document, sufficient for an independent implementation to read and write the canonical store, before any UI code ships."*

See also: `_bmad-output/planning-artifacts/prd.md`, `architecture.md`, `epics.md`.

## License

TBD. Will be one of MIT or Apache 2.0, decided before the first public commit per architecture decision and FR62.
