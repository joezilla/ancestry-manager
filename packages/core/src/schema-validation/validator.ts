import AjvModule from 'ajv/dist/2020.js';
import type { ErrorObject, ValidateFunction } from 'ajv';
import addFormatsModule from 'ajv-formats';
import { readFile, readdir } from 'node:fs/promises';

// Ajv 8 + ajv-formats ship as CJS with default exports. ESM TypeScript needs
// the .default drill-down for both the constructor and the helper.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Ajv2020 = ((AjvModule as any).default ?? AjvModule) as new (
  opts?: unknown,
) => {
  addSchema(schema: unknown, key?: string): unknown;
  getSchema(key: string): ValidateFunction | undefined;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const addFormats = ((addFormatsModule as any).default ?? addFormatsModule) as (
  ajv: unknown,
) => unknown;
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EntityType } from '../types/id.js';

/**
 * Ajv-backed schema validator.
 *
 * Loads every JSON Schema 2020-12 file from @ancestry-manager/schema's
 * spec/json-schema directory at construction time, registers them with Ajv,
 * and exposes per-entity-type validate functions plus a generic validate-by-id.
 *
 * Per project-context.md Top 10 Rule: schema validation is the canary that
 * catches code bypassing core/withTransaction(). Every write through core
 * MUST validate through this layer.
 *
 * Validation errors are returned in Problem-Details-compatible shape; the
 * server layer (Story 1.9) converts them to actual RFC 9457 responses.
 */

export interface ValidationError {
  /** Path within the document where the error occurred (e.g., '/conclusions/0/surety'). */
  path: string;
  /** Human-readable message. */
  message: string;
  /** Ajv keyword that failed (e.g., 'enum', 'required', 'pattern'). */
  keyword: string;
  /** The schema reference that produced the error. */
  schema: string;
}

export interface ValidationResult<T = unknown> {
  ok: boolean;
  data?: T;
  errors?: ValidationError[];
}

/** Names of every per-entity-type schema we expect to register. */
export const ENTITY_SCHEMA_NAMES: Record<EntityType, string> = {
  person: 'person.schema.json',
  source: 'source.schema.json',
  artifact: 'artifact.schema.json',
  place: 'place.schema.json',
  event: 'event.schema.json',
  smart_group: 'smart-group.schema.json',
  /** Story 13.1: first-class Attachment entity. */
  attachment: 'attachment.schema.json',
  /** Story 18.1: saved tree-explorer view. */
  saved_view: 'saved-view.schema.json',
  todo: 'todo.schema.json',
  album: 'album.schema.json',
  photo: 'photo.schema.json',
  collection: 'collection.schema.json',
};

/**
 * Locate the schema package's json-schema directory.
 *
 * Resolves relative to this file's location, walking up to the workspace
 * root and then to packages/schema/spec/json-schema. Caller may override via
 * the constructor arg.
 */
export function defaultSchemaDir(): string {
  // import.meta.url is .../packages/core/dist/schema-validation/validator.js
  // or .../packages/core/src/schema-validation/validator.ts during tsx/vitest.
  // Either way, ../../../schema/spec/json-schema is the right relative path
  // from inside core's src or dist.
  const here = fileURLToPath(import.meta.url);
  // .../packages/core/{src|dist}/schema-validation/validator.{ts|js}
  // -> walk to packages/, then into schema/spec/json-schema.
  let dir = path.dirname(here);
  // Two ups: schema-validation/ -> src or dist
  dir = path.dirname(dir);
  // One up: src or dist -> core/
  dir = path.dirname(dir);
  // One up: core/ -> packages/
  dir = path.dirname(dir);
  return path.join(dir, 'schema', 'spec', 'json-schema');
}

export class SchemaValidator {
  private readonly ajv: InstanceType<typeof Ajv2020>;
  private readonly entityValidators: Partial<Record<EntityType, ValidateFunction>> = {};
  private initialized = false;

  constructor(private readonly schemaDir: string = defaultSchemaDir()) {
    this.ajv = new Ajv2020({
      allErrors: true,
      strict: false,
      useDefaults: true,
      validateFormats: true,
      // Schemas reference each other by absolute $id; Ajv resolves these
      // once all schemas are added with addSchema().
    });
    addFormats(this.ajv);
  }

  /**
   * Load and register every JSON Schema file in schemaDir. Call once before
   * the first validate() invocation. Safe to call multiple times (idempotent).
   */
  async init(): Promise<void> {
    if (this.initialized) return;

    const entries = await readdir(this.schemaDir);
    const schemaFiles = entries.filter((f) => f.endsWith('.schema.json'));

    if (schemaFiles.length === 0) {
      throw new Error(
        `SchemaValidator: no .schema.json files found in ${this.schemaDir}. ` +
          'Did @ancestry-manager/schema get published correctly?',
      );
    }

    // First pass: register every schema by $id so cross-refs resolve.
    for (const filename of schemaFiles) {
      const raw = await readFile(path.join(this.schemaDir, filename), 'utf8');
      const schema = JSON.parse(raw) as { $id?: string };
      if (!schema.$id) {
        throw new Error(`SchemaValidator: ${filename} is missing the required $id field.`);
      }
      this.ajv.addSchema(schema, schema.$id);
    }

    // Second pass: compile per-entity-type validators eagerly so validate() is fast.
    for (const [type, filename] of Object.entries(ENTITY_SCHEMA_NAMES) as [
      EntityType,
      string,
    ][]) {
      const schema = this.ajv.getSchema(
        `https://ancestry-manager.dev/schemas/v1/${filename.replace('.schema.json', '.json')}`,
      );
      if (!schema) {
        throw new Error(
          `SchemaValidator: ${filename} was not registered. ` +
            `Expected $id of https://ancestry-manager.dev/schemas/v1/${filename.replace('.schema.json', '.json')}`,
        );
      }
      this.entityValidators[type] = schema;
    }

    this.initialized = true;
  }

  /**
   * Validate an entity's frontmatter against its per-type schema.
   *
   * Returns `{ok: true, data}` on success (data is the validated frontmatter,
   * with any schema-declared defaults applied via `useDefaults: true`).
   * Returns `{ok: false, errors}` on failure.
   *
   * The validator MUTATES the input when defaults are applied. Callers that
   * want the original input untouched should structuredClone first.
   */
  validate<T = unknown>(type: EntityType, data: unknown): ValidationResult<T> {
    if (!this.initialized) {
      throw new Error(
        'SchemaValidator: call init() before validate(). The constructor does not block on filesystem I/O.',
      );
    }
    const validator = this.entityValidators[type];
    if (!validator) {
      throw new Error(`SchemaValidator: no validator registered for entity type "${type}".`);
    }

    const valid = validator(data);
    if (valid) {
      return { ok: true, data: data as T };
    }
    return {
      ok: false,
      errors: (validator.errors ?? []).map(formatError),
    };
  }
}

function formatError(err: ErrorObject): ValidationError {
  return {
    path: err.instancePath || '/',
    message: err.message ?? 'unknown validation error',
    keyword: err.keyword,
    schema: err.schemaPath,
  };
}
