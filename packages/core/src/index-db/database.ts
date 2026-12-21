import Database, { type Database as DatabaseType } from 'better-sqlite3';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * SQLite derived index handle.
 *
 * Per architecture decision Step 4: better-sqlite3 with FTS5. Synchronous API
 * matches the atomic-commit pattern (we want index updates to happen *with*
 * the file write, not after an async promise).
 *
 * The index lives at `.ancestry-manager-state/index.db` inside the data repo
 * and is gitignored. Loss of the file is recoverable — rebuild from canonical
 * markdown files (rebuild.ts).
 */
export class IndexDatabase {
  readonly db: DatabaseType;

  private constructor(db: DatabaseType) {
    this.db = db;
  }

  /**
   * Open or create an index database at the given path. Applies the schema
   * (idempotent — schema uses CREATE IF NOT EXISTS).
   *
   * @param dbPath  Absolute path to the .db file. Use indexDatabasePath() to
   *                derive the canonical location from a data repo root.
   */
  static async open(dbPath: string): Promise<IndexDatabase> {
    await mkdir(path.dirname(dbPath), { recursive: true });
    const db = new Database(dbPath);

    // Recommended pragmas for embedded single-process apps.
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');

    const schemaSql = await loadSchema();
    db.exec(schemaSql);
    applyAdditiveMigrations(db);

    return new IndexDatabase(db);
  }

  /** Open an in-memory database (for tests). Schema is applied. */
  static async openInMemory(): Promise<IndexDatabase> {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    const schemaSql = await loadSchema();
    db.exec(schemaSql);
    applyAdditiveMigrations(db);
    return new IndexDatabase(db);
  }

  close(): void {
    this.db.close();
  }

  /**
   * Wrap a function in a synchronous transaction. better-sqlite3 transactions
   * are synchronous; if the wrapped function throws, the transaction rolls
   * back automatically.
   */
  transaction<T>(fn: () => T): T {
    const txn = this.db.transaction(fn);
    return txn();
  }
}

/**
 * Canonical location of the derived index inside a data repo.
 */
export function indexDatabasePath(dataRepoRoot: string): string {
  return path.join(dataRepoRoot, '.ancestry-manager-state', 'index.db');
}

/**
 * Apply additive schema migrations on open. SQLite's `ALTER TABLE ADD COLUMN`
 * is idempotency-unfriendly (errors if the column exists), so we detect
 * missing columns via `PRAGMA table_info` and only ALTER what's absent. Safe
 * for both fresh DBs (schema.sql already declared the column → no-op) and
 * existing DBs predating the migration.
 *
 * Add new migrations here as additive-only schema changes ship. Non-additive
 * changes (column type change, rename, drop) require a real migration story.
 */
function applyAdditiveMigrations(db: DatabaseType): void {
  const entityCols = db
    .prepare<[], { name: string }>('PRAGMA table_info(entities)')
    .all()
    .map((r) => r.name);

  // Story 3.1: surface Source.source_type as a denormalized column for list-
  // page rendering without re-reading every markdown file.
  if (!entityCols.includes('source_type')) {
    db.exec('ALTER TABLE entities ADD COLUMN source_type TEXT');
  }

  // Story 7.3: denormalized `surety` column on staged_writes for the
  // review-queue filter (AC2/AC6). Populated from `payload.surety` at
  // stage time when the op carries one (create_evidence, update_conclusion).
  // NULL for ops without surety (create_source, update_*_metadata, etc.).
  const stagedCols = db
    .prepare<[], { name: string }>('PRAGMA table_info(staged_writes)')
    .all()
    .map((r) => r.name);
  if (!stagedCols.includes('surety')) {
    db.exec('ALTER TABLE staged_writes ADD COLUMN surety TEXT');
  }
  // Story 7.3: ALWAYS ensure the partial index exists (idempotent via IF NOT
  // EXISTS). Schema.sql can't declare this — it would reference the
  // `surety` column BEFORE the ALTER TABLE migration has had a chance to
  // add it on pre-7.3 DBs. Run unconditionally here after the column
  // is guaranteed present.
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_staged_writes_surety ON staged_writes (surety) WHERE surety IS NOT NULL',
  );

  // Story 14.3: ensure the `attachment_text` FTS5 virtual table exists on
  // pre-14.3 DBs. CREATE VIRTUAL TABLE IF NOT EXISTS is idempotent — safe on
  // fresh DBs (schema.sql already declared it) and pre-14.3 DBs alike. Same
  // `porter unicode61` tokenizer as `entity_fts` for cross-table query
  // consistency.
  db.exec(
    `CREATE VIRTUAL TABLE IF NOT EXISTS attachment_text USING fts5 (
       attachment_id UNINDEXED,
       page_number UNINDEXED,
       content,
       sha256_of_content UNINDEXED,
       tokenize = "porter unicode61"
     )`,
  );

  // Story 14.6: idempotent `entity_attachment_refs` table + index on
  // pre-14.6 DBs. Mirrors the attachment_text migration above.
  db.exec(
    `CREATE TABLE IF NOT EXISTS entity_attachment_refs (
       entity_id TEXT NOT NULL,
       attachment_id TEXT NOT NULL,
       role TEXT,
       PRIMARY KEY (entity_id, attachment_id)
     )`,
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_entity_attachment_refs_att ON entity_attachment_refs (attachment_id)',
  );

  // Story 23.4: to-dos remember which quality check raised them.
  const todoCols = db
    .prepare<[], { name: string }>('PRAGMA table_info(todos)')
    .all()
    .map((r) => r.name);
  if (todoCols.length > 0 && !todoCols.includes('check_id')) {
    db.exec('ALTER TABLE todos ADD COLUMN check_id TEXT');
  }
}

/** Locate and read the schema.sql file shipped with this package. */
async function loadSchema(): Promise<string> {
  const here = fileURLToPath(import.meta.url);
  // For dist: .../packages/core/dist/index-db/database.js -> ../../../src/index-db/schema.sql
  // For src/tests via tsx/vitest: .../packages/core/src/index-db/database.ts -> ./schema.sql
  const isDist = here.includes(`${path.sep}dist${path.sep}`);
  const schemaPath = isDist
    ? path.join(path.dirname(here), '..', '..', 'src', 'index-db', 'schema.sql')
    : path.join(path.dirname(here), 'schema.sql');
  return readFile(schemaPath, 'utf8');
}
