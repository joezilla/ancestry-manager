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

    return new IndexDatabase(db);
  }

  /** Open an in-memory database (for tests). Schema is applied. */
  static async openInMemory(): Promise<IndexDatabase> {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    const schemaSql = await loadSchema();
    db.exec(schemaSql);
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
