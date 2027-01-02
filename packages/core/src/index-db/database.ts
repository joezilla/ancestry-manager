import Database, { type Database as DatabaseType } from 'better-sqlite3';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { emitPerf, perfEnabled, sqlFingerprint } from '../perf/index.js';
import { stateDir } from '../config/paths.js';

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
    // Time every statement in perf mode (ANCESTRY_PERF=1).
    if (perfEnabled()) installStatementTiming(db);

    return new IndexDatabase(db);
  }

  /** Open an in-memory database (for tests). Schema is applied. */
  static async openInMemory(): Promise<IndexDatabase> {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    const schemaSql = await loadSchema();
    db.exec(schemaSql);
    applyAdditiveMigrations(db);
    if (perfEnabled()) installStatementTiming(db);
    return new IndexDatabase(db);
  }

  /**
   * Tests only: an in-memory copy of an image taken with {@link snapshot}, so
   * a test starts from a seeded index without replaying the writes that made
   * it. The schema and additive migrations run on the copy as on every open
   * (idempotent), so an image from an older schema still gets today's tables.
   */
  static async openInMemoryFrom(image: Buffer): Promise<IndexDatabase> {
    const db = new Database(image);
    try {
      db.pragma('foreign_keys = ON');
      db.exec(await loadSchema());
      applyAdditiveMigrations(db);
    } catch (err) {
      db.close();
      throw err;
    }
    if (perfEnabled()) installStatementTiming(db);
    return new IndexDatabase(db);
  }

  /**
   * Tests only: the whole in-memory database as one image (see
   * {@link openInMemoryFrom}). A file-backed index is refused: its image
   * would carry the WAL mode an in-memory copy cannot open.
   */
  snapshot(): Buffer {
    if (!this.db.memory) throw new Error('IndexDatabase.snapshot: only an in-memory index can be copied');
    return this.db.serialize();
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
/**
 * The `.gitignore` inside `.ancestry-manager-state/`: the
 * folder holds the derived index and local settings and is never committed.
 * Written by the server (settings) and by a restore (backup import).
 */
export const STATE_DIR_GITIGNORE = '# Derived index and local app settings: never committed (SPEC.md §2).\n*\n';

export function indexDatabasePath(dataRepoRoot: string): string {
  return path.join(stateDir(dataRepoRoot), 'index.db');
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

  // Surface Source.source_type as a denormalized column for list-
  // page rendering without re-reading every markdown file.
  if (!entityCols.includes('source_type')) {
    db.exec('ALTER TABLE entities ADD COLUMN source_type TEXT');
  }

  // Denormalized `surety` column on staged_writes for the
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
  // ALWAYS ensure the partial index exists (idempotent via IF NOT
  // EXISTS). Schema.sql can't declare this — it would reference the
  // `surety` column BEFORE the ALTER TABLE migration has had a chance to
  // add it on pre-7.3 DBs. Run unconditionally here after the column
  // is guaranteed present.
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_staged_writes_surety ON staged_writes (surety) WHERE surety IS NOT NULL',
  );

  // Ensure the `attachment_text` FTS5 virtual table exists on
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

  // Which attachments should have text (schema.sql declares it;
  // repeated here only for symmetry with the FTS table above).
  db.exec(
    `CREATE TABLE IF NOT EXISTS attachment_text_sources (
       attachment_id TEXT PRIMARY KEY,
       extracted_text_sha256 TEXT NOT NULL,
       restore_failed TEXT,
       restore_attempts INTEGER NOT NULL DEFAULT 0
     )`,
  );
  // Attempts of passing failures (a table created before the review lacks it).
  const textSourceCols = db
    .prepare<[], { name: string }>('PRAGMA table_info(attachment_text_sources)')
    .all()
    .map((c) => c.name);
  if (!textSourceCols.includes('restore_attempts')) {
    db.exec('ALTER TABLE attachment_text_sources ADD COLUMN restore_attempts INTEGER NOT NULL DEFAULT 0');
  }

  // Idempotent `entity_attachment_refs` table + index on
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

  // To-dos remember which quality check raised them.
  const todoCols = db
    .prepare<[], { name: string }>('PRAGMA table_info(todos)')
    .all()
    .map((r) => r.name);
  if (todoCols.length > 0 && !todoCols.includes('check_id')) {
    db.exec('ALTER TABLE todos ADD COLUMN check_id TEXT');
  }

  // The retry ledger records the branch each request ran on
  // (one ledger, in main's index, for every branch).
  const processedCols = db
    .prepare<[], { name: string }>('PRAGMA table_info(processed_requests)')
    .all()
    .map((r) => r.name);
  if (processedCols.length > 0 && !processedCols.includes('branch')) {
    db.exec("ALTER TABLE processed_requests ADD COLUMN branch TEXT NOT NULL DEFAULT 'main'");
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

/**
 * Wrap `db.prepare` so every statement's `run` / `get` / `all` /
 * `iterate` emits a `sql` perf event under a fingerprint of its SQL text.
 * Bound parameter values never reach the event. Return values, thrown errors
 * and synchronous semantics are unchanged; chaining (`pluck()`, `raw()`,
 * `bind()`, …) keeps working because those return the same statement object
 * whose execution methods are patched here.
 *
 * Installed only when perf mode is on, so it costs nothing otherwise. The
 * decision is made when the database is opened: turning perf mode on later
 * does not time statements of an already-open database (nor the statements
 * prepared by the schema migrations before installation).
 *
 * `iterate()` is timed as wall time from the call until the iterator finishes
 * or is closed — it includes the caller's own work between rows. Nothing in
 * the app uses `iterate()` today.
 */
export function installStatementTiming(db: DatabaseType): void {
  const originalPrepare = db.prepare.bind(db);
  const timedPrepare = (source: string): Statement => {
    const stmt = originalPrepare(source) as unknown as Statement;
    instrumentStatement(stmt, sqlFingerprint(source));
    return stmt;
  };
  (db as unknown as { prepare: unknown }).prepare = timedPrepare;
}

type Statement = {
  run: (...args: unknown[]) => unknown;
  get: (...args: unknown[]) => unknown;
  all: (...args: unknown[]) => unknown[];
  iterate: (...args: unknown[]) => Iterator<unknown> & Iterable<unknown>;
};

function emitSql(fingerprint: string, start: number, rows?: number): void {
  const duration_ms = performance.now() - start;
  emitPerf(rows === undefined ? { kind: 'sql', fingerprint, duration_ms } : { kind: 'sql', fingerprint, duration_ms, rows });
}

function instrumentStatement(stmt: Statement, fingerprint: string): void {
  const run = stmt.run.bind(stmt);
  const get = stmt.get.bind(stmt);
  const all = stmt.all.bind(stmt);
  const iterate = stmt.iterate.bind(stmt);
  stmt.run = (...args: unknown[]) => {
    const start = performance.now();
    try {
      return run(...args);
    } finally {
      emitSql(fingerprint, start);
    }
  };
  stmt.get = (...args: unknown[]) => {
    const start = performance.now();
    try {
      return get(...args);
    } finally {
      emitSql(fingerprint, start);
    }
  };
  stmt.all = (...args: unknown[]) => {
    const start = performance.now();
    let rows: number | undefined;
    try {
      const result = all(...args);
      rows = result.length;
      return result;
    } finally {
      emitSql(fingerprint, start, rows);
    }
  };
  stmt.iterate = (...args: unknown[]) => {
    const start = performance.now();
    const inner = iterate(...args);
    let finished = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      emitSql(fingerprint, start);
    };
    const wrapped: Iterator<unknown> & Iterable<unknown> = {
      next: (...nextArgs: [] | [undefined]) => {
        try {
          const r = inner.next(...nextArgs);
          if (r.done) finish();
          return r;
        } catch (err) {
          finish();
          throw err;
        }
      },
      return: (value?: unknown) => {
        finish();
        return inner.return ? inner.return(value) : { done: true, value };
      },
      throw: (error?: unknown) => {
        finish();
        if (inner.throw) return inner.throw(error);
        throw error;
      },
      [Symbol.iterator]() {
        return wrapped;
      },
    };
    return wrapped;
  };
}
