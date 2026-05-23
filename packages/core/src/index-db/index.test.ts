import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initializeDataRepo, writeEntityFile } from '../canonical-store/index.js';
import { newPersonId, newSourceId } from '../ids/index.js';
import type { EntityFile } from '../types/frontmatter.js';
import { newFrontmatterBase } from '../canonical-store/write.js';
import {
  IndexDatabase,
  countByType,
  createBatch,
  finishBatch,
  getBacklinks,
  getBatch,
  getEntityRow,
  countEntities,
  getBacklinksWithDisplayNames,
  incrementBatchWriteCount,
  listBatches,
  queryEntities,
  findAttachmentParents,
  rebuildIndex,
  removeEntity,
  search,
  searchAttachments,
  upsertEntity,
} from './index.js';

const NOW = '2026-05-10T14:30:00.000Z';

function personFile(displayName = 'Otto Reppot', tags: string[] = []): EntityFile {
  return {
    frontmatter: {
      ...newFrontmatterBase({
        id: newPersonId(),
        type: 'person',
        schemaVersion: 1,
        now: NOW,
        by: { kind: 'human' },
      }),
      display_name: displayName,
      tags,
    },
    body: '# Otto Reppot\n\nA German immigrant to Cologne.',
  };
}

describe('IndexDatabase initialization', () => {
  it('openInMemory applies the schema (CREATE TABLE statements)', async () => {
    const idx = await IndexDatabase.openInMemory();
    try {
      const tables = idx.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all()
        .map((r) => r.name);
      expect(tables).toContain('entities');
      expect(tables).toContain('entity_tags');
      expect(tables).toContain('entity_backlinks');
      expect(tables).toContain('processed_requests');
      expect(tables).toContain('staged_writes');
      expect(tables).toContain('batches');
    } finally {
      idx.close();
    }
  });

  it('open on a file path creates the file and parent directory', async () => {
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-index-'));
    try {
      const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
      const idx = await IndexDatabase.open(dbPath);
      idx.close();
      // Open again on the same path — schema is CREATE IF NOT EXISTS, so OK.
      const reopened = await IndexDatabase.open(dbPath);
      reopened.close();
    } finally {
      await rm(dataRoot, { recursive: true, force: true });
    }
  });
});

describe('upsertEntity + queries', () => {
  let idx: IndexDatabase;

  beforeEach(async () => {
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(() => {
    idx.close();
  });

  it('upsertEntity inserts a Person row with all base fields', () => {
    const file = personFile('Reppot, Otto (1857–1908)', ['family:reppot']);
    upsertEntity(idx, { type: 'person', filePath: 'people/P-...md', file });
    const row = getEntityRow(idx, file.frontmatter.id);
    expect(row).toBeDefined();
    expect(row?.type).toBe('person');
    expect(row?.display_name).toBe('Reppot, Otto (1857–1908)');
    expect(row?.visibility).toBe('private');
  });

  it('upsertEntity is idempotent and updates existing rows', () => {
    const file = personFile('Otto Reppot');
    upsertEntity(idx, { type: 'person', filePath: 'people/p1.md', file });

    // Modify display_name + re-upsert with different file path (e.g., after rename)
    const file2: EntityFile = {
      ...file,
      frontmatter: { ...file.frontmatter, display_name: 'Reppot, Otto', updated: '2027-01-01T00:00:00.000Z' },
    };
    upsertEntity(idx, { type: 'person', filePath: 'people/p1-renamed.md', file: file2 });

    const row = getEntityRow(idx, file.frontmatter.id);
    expect(row?.display_name).toBe('Reppot, Otto');
    expect(row?.file_path).toBe('people/p1-renamed.md');
    expect(row?.updated).toBe('2027-01-01T00:00:00.000Z');
  });

  it('replaces tags on each upsert', () => {
    const file = personFile('Otto', ['a', 'b']);
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file });

    const file2: EntityFile = {
      ...file,
      frontmatter: { ...file.frontmatter, tags: ['c'] },
    };
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file: file2 });

    const tags = idx.db
      .prepare<[string], { tag: string }>('SELECT tag FROM entity_tags WHERE entity_id = ?')
      .all(file.frontmatter.id)
      .map((r) => r.tag);
    expect(tags).toEqual(['c']);
  });

  it('preserves agent provenance in created_by_agent', () => {
    const file: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: newPersonId(),
          type: 'person',
          schemaVersion: 1,
          now: NOW,
          by: {
            kind: 'agent',
            model: 'claude-sonnet-4-7',
            version: '2026-04-30',
            prompt_template_id: 'research-v1',
          },
        }),
        display_name: 'AI-discovered ancestor',
      },
      body: '',
    };
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file });
    const row = getEntityRow(idx, file.frontmatter.id);
    expect(row?.created_by_kind).toBe('agent');
    expect(row?.created_by_agent).toBe('claude-sonnet-4-7@2026-04-30/research-v1');
  });

  it('getBacklinksWithDisplayNames joins entities to include the friendly name (Story 2.4)', () => {
    // Two persons; person2's body references person1. Backlinks for person1
    // should include person2's display_name (JOIN result), not just the id.
    const fileA = personFile('Reppot, Otto (1857–1908)');
    const targetId = fileA.frontmatter.id;
    upsertEntity(idx, { type: 'person', filePath: 'people/a.md', file: fileA });

    const fileB = personFile('Reppot, Anna');
    fileB.body = `Sibling: [[person:${targetId}]]`;
    upsertEntity(idx, { type: 'person', filePath: 'people/b.md', file: fileB });

    const rows = getBacklinksWithDisplayNames(idx, targetId);
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceId).toBe(fileB.frontmatter.id);
    expect(rows[0].displayName).toBe('Reppot, Anna');
    expect(rows[0].linkKind).toBe('explicit');
  });

  it('getBacklinksWithDisplayNames returns null displayName for dangling source rows (defensive)', () => {
    // No entities table row for the source. Simulate by inserting a raw
    // backlinks row pointing to a non-existent source.
    const targetId = newPersonId();
    const ghostSourceId = newPersonId();
    idx.db
      .prepare(
        "INSERT INTO entity_backlinks (source_id, target_id, link_kind) VALUES (?, ?, 'explicit')",
      )
      .run(ghostSourceId, targetId);

    const rows = getBacklinksWithDisplayNames(idx, targetId);
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceId).toBe(ghostSourceId);
    expect(rows[0].displayName).toBeNull();
  });

  it('extracts explicit backlinks from the markdown body', () => {
    const otherPersonId = newPersonId();
    const sourceId = newSourceId();
    const file = personFile();
    file.body = `# Bio

Mentions [[person:${otherPersonId}]] and cites [[source:${sourceId}#EV-01HX5K3J9P0E2VKQ8M2NWNZA0X]].
`;
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file });
    const links = getBacklinks(idx, otherPersonId);
    expect(links.find((l) => l.linkKind === 'explicit')).toBeDefined();
    const sourceLinks = getBacklinks(idx, sourceId);
    expect(sourceLinks.find((l) => l.linkKind === 'explicit')).toBeDefined();
  });

  it('queryEntities filters by type', () => {
    upsertEntity(idx, { type: 'person', filePath: 'p1.md', file: personFile('Otto') });
    upsertEntity(idx, {
      type: 'source',
      filePath: 's1.md',
      file: {
        frontmatter: {
          ...newFrontmatterBase({
            id: newSourceId(),
            type: 'source',
            schemaVersion: 1,
            now: NOW,
            by: { kind: 'human' },
          }),
        },
        body: '',
      },
    });

    const persons = queryEntities(idx, { type: 'person' });
    const sources = queryEntities(idx, { type: 'source' });
    expect(persons).toHaveLength(1);
    expect(sources).toHaveLength(1);
    expect(persons[0].type).toBe('person');
  });

  it('queryEntities filters by tag', () => {
    upsertEntity(idx, { type: 'person', filePath: 'p1.md', file: personFile('A', ['x']) });
    upsertEntity(idx, { type: 'person', filePath: 'p2.md', file: personFile('B', ['y']) });
    upsertEntity(idx, { type: 'person', filePath: 'p3.md', file: personFile('C', ['x', 'z']) });

    const tagged = queryEntities(idx, { tags: ['x'] });
    expect(tagged).toHaveLength(2);
    expect(tagged.map((r) => r.display_name).sort()).toEqual(['A', 'C']);
  });

  // Story 8.3 AC3 — categoryPrefix exact + nested matching.
  it('queryEntities filters by categoryPrefix (exact match)', () => {
    upsertEntity(idx, { type: 'person', filePath: 'p1.md', file: personFile('A', ['category:family']) });
    upsertEntity(idx, { type: 'person', filePath: 'p2.md', file: personFile('B', ['category:war-veteran']) });

    const family = queryEntities(idx, { categoryPrefix: 'category:family' });
    expect(family).toHaveLength(1);
    expect(family[0]?.display_name).toBe('A');
  });

  it('queryEntities filters by categoryPrefix (descendant match via /)', () => {
    upsertEntity(idx, { type: 'person', filePath: 'p1.md', file: personFile('A', ['category:family']) });
    upsertEntity(idx, { type: 'person', filePath: 'p2.md', file: personFile('B', ['category:family/reppot']) });
    upsertEntity(idx, { type: 'person', filePath: 'p3.md', file: personFile('C', ['category:war-veteran']) });

    const family = queryEntities(idx, { categoryPrefix: 'category:family' });
    expect(family).toHaveLength(2);
    expect(family.map((r) => r.display_name).sort()).toEqual(['A', 'B']);
  });

  // Story 3.1 D2: source_type + tags surfaced on EntityRow.
  it('queryEntities returns source_type for Source rows (Story 3.1)', () => {
    const sourceId = newSourceId();
    upsertEntity(idx, {
      type: 'source',
      filePath: 's-with-type.md',
      file: {
        frontmatter: {
          ...newFrontmatterBase({
            id: sourceId,
            type: 'source',
            schemaVersion: 1,
            now: NOW,
            by: { kind: 'human' },
          }),
          source_type: 'census',
          title: '1900 US Census',
        },
        body: '',
      },
    });
    const rows = queryEntities(idx, { type: 'source' });
    expect(rows).toHaveLength(1);
    expect(rows[0].source_type).toBe('census');
    expect(rows[0].id).toBe(sourceId);
  });

  it('queryEntities returns source_type=null for Sources without the field (Story 3.1)', () => {
    upsertEntity(idx, {
      type: 'source',
      filePath: 's-no-type.md',
      file: {
        frontmatter: newFrontmatterBase({
          id: newSourceId(),
          type: 'source',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        body: '',
      },
    });
    const rows = queryEntities(idx, { type: 'source' });
    expect(rows[0].source_type).toBeNull();
  });

  it('queryEntities source_type stays null for non-Source rows (Story 3.1)', () => {
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file: personFile('Otto') });
    const rows = queryEntities(idx, { type: 'person' });
    expect(rows[0].source_type).toBeNull();
  });

  it('queryEntities returns tags as an array (always present, Story 3.1)', () => {
    upsertEntity(idx, {
      type: 'person',
      filePath: 'p-tagged.md',
      file: personFile('Tagged', ['census', '1900', 'cologne']),
    });
    upsertEntity(idx, { type: 'person', filePath: 'p-bare.md', file: personFile('Bare') });
    const rows = queryEntities(idx, { type: 'person', orderBy: 'display_name_asc' });
    const bare = rows.find((r) => r.display_name === 'Bare');
    const tagged = rows.find((r) => r.display_name === 'Tagged');
    expect(bare?.tags).toEqual([]);
    expect(tagged?.tags?.sort()).toEqual(['1900', 'census', 'cologne']);
  });

  it('getEntityRow includes source_type + tags (Story 3.1)', () => {
    const sourceId = newSourceId();
    upsertEntity(idx, {
      type: 'source',
      filePath: 's.md',
      file: {
        frontmatter: {
          ...newFrontmatterBase({
            id: sourceId,
            type: 'source',
            schemaVersion: 1,
            now: NOW,
            by: { kind: 'human' },
          }),
          source_type: 'letter',
          tags: ['family'],
        },
        body: '',
      },
    });
    const row = getEntityRow(idx, sourceId);
    expect(row?.source_type).toBe('letter');
    expect(row?.tags).toEqual(['family']);
  });

  // Story 3.1: source_type column migrates onto pre-existing DBs.
  it('additive migration adds source_type column to a DB created before the column existed', async () => {
    const tmp = await mkdtemp(path.join(tmpdir(), 'ancestry-migration-'));
    try {
      const dbPath = path.join(tmp, '.ancestry-manager-state', 'index.db');
      // Open once to create the DB at the latest schema, then drop the column
      // to simulate a pre-Story-3.1 DB shape.
      const first = await IndexDatabase.open(dbPath);
      first.db.exec('ALTER TABLE entities DROP COLUMN source_type');
      const colsAfterDrop = first.db
        .prepare<[], { name: string }>('PRAGMA table_info(entities)')
        .all()
        .map((r) => r.name);
      expect(colsAfterDrop).not.toContain('source_type');
      first.close();

      // Reopen: migration must re-add the column.
      const second = await IndexDatabase.open(dbPath);
      const colsAfterReopen = second.db
        .prepare<[], { name: string }>('PRAGMA table_info(entities)')
        .all()
        .map((r) => r.name);
      expect(colsAfterReopen).toContain('source_type');
      second.close();
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  // Story 14.3: attachment_text FTS5 virtual table migrates onto pre-14.3 DBs.
  it('Story 14.3: additive migration creates attachment_text FTS5 virtual table', async () => {
    const tmp = await mkdtemp(path.join(tmpdir(), 'ancestry-14-3-migration-'));
    try {
      const dbPath = path.join(tmp, '.ancestry-manager-state', 'index.db');
      // First open creates the latest schema (attachment_text included).
      const first = await IndexDatabase.open(dbPath);
      // Verify the virtual table exists on a fresh DB.
      const initial = first.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='attachment_text'",
        )
        .get();
      expect(initial?.name).toBe('attachment_text');
      // Simulate a pre-14.3 DB: drop the virtual table.
      first.db.exec('DROP TABLE attachment_text');
      const afterDrop = first.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='attachment_text'",
        )
        .get();
      expect(afterDrop).toBeUndefined();
      first.close();

      // Reopen: migration must re-create the FTS5 table.
      const second = await IndexDatabase.open(dbPath);
      const afterReopen = second.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='attachment_text'",
        )
        .get();
      expect(afterReopen?.name).toBe('attachment_text');
      // Smoke-check FTS5 by inserting + matching a row.
      second.db
        .prepare(
          'INSERT INTO attachment_text (attachment_id, page_number, content, sha256_of_content) VALUES (?, ?, ?, ?)',
        )
        .run('AT-01HX5K3J9P0E2VKQ8M2NWNZA0A', 1, 'hello world', 'a'.repeat(64));
      const hit = second.db
        .prepare<[string], { attachment_id: string; page_number: number }>(
          'SELECT attachment_id, page_number FROM attachment_text WHERE attachment_text MATCH ?',
        )
        .get('hello');
      expect(hit?.attachment_id).toBe('AT-01HX5K3J9P0E2VKQ8M2NWNZA0A');
      expect(hit?.page_number).toBe(1);
      second.close();
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  // Story 14.6: entity_attachment_refs table + index migrates onto pre-14.6 DBs.
  it('Story 14.6: additive migration creates entity_attachment_refs table + index', async () => {
    const tmp = await mkdtemp(path.join(tmpdir(), 'ancestry-14-6-migration-'));
    try {
      const dbPath = path.join(tmp, '.ancestry-manager-state', 'index.db');
      const first = await IndexDatabase.open(dbPath);
      // Verify present on fresh DB.
      const initial = first.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='entity_attachment_refs'",
        )
        .get();
      expect(initial?.name).toBe('entity_attachment_refs');
      // Simulate pre-14.6: drop the table + index.
      first.db.exec('DROP INDEX IF EXISTS idx_entity_attachment_refs_att');
      first.db.exec('DROP TABLE entity_attachment_refs');
      const afterDrop = first.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='entity_attachment_refs'",
        )
        .get();
      expect(afterDrop).toBeUndefined();
      first.close();

      // Reopen: migration must re-create both.
      const second = await IndexDatabase.open(dbPath);
      const afterReopen = second.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='entity_attachment_refs'",
        )
        .get();
      expect(afterReopen?.name).toBe('entity_attachment_refs');
      const indexRow = second.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_entity_attachment_refs_att'",
        )
        .get();
      expect(indexRow?.name).toBe('idx_entity_attachment_refs_att');
      // Smoke INSERT + SELECT round-trip.
      second.db
        .prepare(
          'INSERT INTO entity_attachment_refs (entity_id, attachment_id, role) VALUES (?, ?, ?)',
        )
        .run('S-01HX5K3J9P0E2VKQ8M2NWNZA01', 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A', 'primary_scan');
      const hit = second.db
        .prepare<[string], { entity_id: string; role: string | null }>(
          'SELECT entity_id, role FROM entity_attachment_refs WHERE attachment_id = ?',
        )
        .get('AT-01HX5K3J9P0E2VKQ8M2NWNZA0A');
      expect(hit?.entity_id).toBe('S-01HX5K3J9P0E2VKQ8M2NWNZA01');
      expect(hit?.role).toBe('primary_scan');
      second.close();
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  // Story 7.3: surety column migrates onto pre-existing staged_writes DBs.
  // Simulates a pre-7.3 DB by raw-creating the table without the column,
  // then opens via the real path which runs applyAdditiveMigrations.
  it('Story 7.3: additive migration adds surety column to staged_writes', async () => {
    const tmp = await mkdtemp(path.join(tmpdir(), 'ancestry-7-3-migration-'));
    try {
      const dbPath = path.join(tmp, '.ancestry-manager-state', 'index.db');
      // First open creates the latest schema (with surety).
      const first = await IndexDatabase.open(dbPath);
      // Simulate pre-7.3: copy old data to a temp table, drop the index,
      // drop the original table, re-create without surety, copy back.
      first.db.exec('DROP INDEX IF EXISTS idx_staged_writes_surety');
      first.db.exec(`
        CREATE TABLE staged_writes_legacy (
          request_id TEXT PRIMARY KEY,
          batch_id TEXT,
          status TEXT NOT NULL,
          proposed_by_agent TEXT NOT NULL,
          proposed_at TEXT NOT NULL,
          target_entity TEXT,
          operation TEXT NOT NULL,
          file_path TEXT NOT NULL
        );
      `);
      first.db.exec('DROP TABLE staged_writes');
      first.db.exec('ALTER TABLE staged_writes_legacy RENAME TO staged_writes');
      const colsAfterDowngrade = first.db
        .prepare<[], { name: string }>('PRAGMA table_info(staged_writes)')
        .all()
        .map((r) => r.name);
      expect(colsAfterDowngrade).not.toContain('surety');
      first.close();

      // Reopen: migration must re-add the column + the partial index.
      const second = await IndexDatabase.open(dbPath);
      const colsAfterReopen = second.db
        .prepare<[], { name: string }>('PRAGMA table_info(staged_writes)')
        .all()
        .map((r) => r.name);
      expect(colsAfterReopen).toContain('surety');
      const idxRows = second.db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_staged_writes_surety'",
        )
        .all();
      expect(idxRows).toHaveLength(1);
      second.close();
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('queryEntities orderBy display_name_asc sorts case-insensitively with NULLs last', () => {
    upsertEntity(idx, { type: 'person', filePath: 'p1.md', file: personFile('Charlie') });
    upsertEntity(idx, { type: 'person', filePath: 'p2.md', file: personFile('bob') });
    upsertEntity(idx, { type: 'person', filePath: 'p3.md', file: personFile('Alice') });
    // Person with NULL display_name (frontmatter without display_name) — explicit field set undefined.
    const noNameFile: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: newPersonId(),
          type: 'person',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
      },
      body: '',
    };
    upsertEntity(idx, { type: 'person', filePath: 'p4.md', file: noNameFile });

    const rows = queryEntities(idx, { orderBy: 'display_name_asc' });
    expect(rows.map((r) => r.display_name)).toEqual(['Alice', 'bob', 'Charlie', null]);
  });

  it('queryEntities orderBy display_name_desc is the reverse with NULLs still last', () => {
    upsertEntity(idx, { type: 'person', filePath: 'p1.md', file: personFile('Alice') });
    upsertEntity(idx, { type: 'person', filePath: 'p2.md', file: personFile('Charlie') });
    const noNameFile: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: newPersonId(),
          type: 'person',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
      },
      body: '',
    };
    upsertEntity(idx, { type: 'person', filePath: 'p3.md', file: noNameFile });

    const rows = queryEntities(idx, { orderBy: 'display_name_desc' });
    expect(rows.map((r) => r.display_name)).toEqual(['Charlie', 'Alice', null]);
  });

  it('queryEntities applies a stable secondary sort by id when primary-sort keys tie (pagination safety)', () => {
    // Three persons sharing the exact same display_name. Without a secondary
    // sort, pagination could shuffle them across pages.
    upsertEntity(idx, { type: 'person', filePath: 'p1.md', file: personFile('Smith, John') });
    upsertEntity(idx, { type: 'person', filePath: 'p2.md', file: personFile('Smith, John') });
    upsertEntity(idx, { type: 'person', filePath: 'p3.md', file: personFile('Smith, John') });

    const a = queryEntities(idx, { orderBy: 'display_name_asc' }).map((r) => r.id);
    const b = queryEntities(idx, { orderBy: 'display_name_asc' }).map((r) => r.id);
    // Same query twice → identical order (no shuffling).
    expect(a).toEqual(b);
    // Secondary sort is `entities.id ASC` (a ULID), so the ids must be
    // monotonically non-decreasing.
    for (let i = 1; i < a.length; i++) {
      expect(a[i]! >= a[i - 1]!).toBe(true);
    }
  });

  it('queryEntities returns 0 rows when limit=0 (does not collapse to default 200)', () => {
    upsertEntity(idx, { type: 'person', filePath: 'p1.md', file: personFile('A') });
    upsertEntity(idx, { type: 'person', filePath: 'p2.md', file: personFile('B') });
    expect(queryEntities(idx, { limit: 0 })).toEqual([]);
  });

  it('display_name index exists and is available to the planner', () => {
    upsertEntity(idx, { type: 'person', filePath: 'p1.md', file: personFile('Alice') });
    // Verify the index was created (CREATE INDEX IF NOT EXISTS in schema.sql).
    const indexes = idx.db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_entities_display_name_nocase'",
      )
      .all();
    expect(indexes).toHaveLength(1);
  });

  it('countEntities returns the unpaginated total matching the same WHERE clause', () => {
    upsertEntity(idx, { type: 'person', filePath: 'p1.md', file: personFile('A') });
    upsertEntity(idx, { type: 'person', filePath: 'p2.md', file: personFile('B') });
    upsertEntity(idx, { type: 'person', filePath: 'p3.md', file: personFile('C') });
    upsertEntity(idx, {
      type: 'source',
      filePath: 's1.md',
      file: {
        frontmatter: {
          ...newFrontmatterBase({
            id: newSourceId(),
            type: 'source',
            schemaVersion: 1,
            now: NOW,
            by: { kind: 'human' },
          }),
        },
        body: '',
      },
    });

    expect(countEntities(idx)).toBe(4);
    expect(countEntities(idx, { type: 'person' })).toBe(3);
    expect(countEntities(idx, { type: 'source' })).toBe(1);
    // Limit/offset must NOT affect the count — the whole point.
    expect(countEntities(idx, { type: 'person', limit: 1, offset: 1 })).toBe(3);
  });

  it('countByType produces per-type counts', () => {
    upsertEntity(idx, { type: 'person', filePath: 'p1.md', file: personFile('A') });
    upsertEntity(idx, { type: 'person', filePath: 'p2.md', file: personFile('B') });
    upsertEntity(idx, {
      type: 'source',
      filePath: 's1.md',
      file: {
        frontmatter: {
          ...newFrontmatterBase({
            id: newSourceId(),
            type: 'source',
            schemaVersion: 1,
            now: NOW,
            by: { kind: 'human' },
          }),
        },
        body: '',
      },
    });

    const counts = countByType(idx);
    expect(counts.person).toBe(2);
    expect(counts.source).toBe(1);
    expect(counts.artifact).toBe(0);
  });

  it('deleteEntity removes the row and cascades to tags + FTS', () => {
    const file = personFile('To Delete', ['tag1', 'tag2']);
    const id = file.frontmatter.id;
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file });
    expect(getEntityRow(idx, id)).toBeDefined();

    removeEntity(idx, id);
    expect(getEntityRow(idx, id)).toBeUndefined();

    const tags = idx.db
      .prepare<[string], { tag: string }>('SELECT tag FROM entity_tags WHERE entity_id = ?')
      .all(id);
    expect(tags).toHaveLength(0);

    const fts = idx.db
      .prepare<[string], { id: string }>('SELECT id FROM entity_fts WHERE id = ?')
      .all(id);
    expect(fts).toHaveLength(0);
  });

  // ── Story 6.4: tag-match backlinks ──

  it('Story 6.4: getBacklinks surfaces a tag_match row when two entities share a tag', () => {
    const person = personFile('Otto', ['place:cologne']);
    const source: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: newSourceId(),
          type: 'source',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        tags: ['place:cologne'],
      },
      body: '',
    };
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file: person });
    upsertEntity(idx, { type: 'source', filePath: 's.md', file: source });

    const rows = getBacklinks(idx, person.frontmatter.id);
    const tagMatch = rows.find((r) => r.linkKind === 'tag_match');
    expect(tagMatch).toBeDefined();
    expect(tagMatch?.sourceId).toBe(source.frontmatter.id);

    // Symmetric: querying the source returns the person as a tag-match too.
    const reverse = getBacklinks(idx, source.frontmatter.id);
    expect(reverse.find((r) => r.linkKind === 'tag_match')?.sourceId).toBe(
      person.frontmatter.id,
    );
  });

  it('Story 6.4: explicit backlinks suppress tag_match for the same (source, target) pair', () => {
    // Source S explicitly references Person P AND they share a tag. Only the
    // explicit row should surface — never a duplicate tag_match.
    const personId = newPersonId();
    const personFm = newFrontmatterBase({
      id: personId,
      type: 'person',
      schemaVersion: 1,
      now: NOW,
      by: { kind: 'human' },
    });
    const person: EntityFile = {
      frontmatter: { ...personFm, display_name: 'Otto', tags: ['place:cologne'] },
      body: '',
    };
    const source: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: newSourceId(),
          type: 'source',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        tags: ['place:cologne'],
      },
      body: `Documenting [[person:${personId}]] — both tagged place:cologne.`,
    };
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file: person });
    upsertEntity(idx, { type: 'source', filePath: 's.md', file: source });

    const rows = getBacklinks(idx, personId);
    const fromSource = rows.filter((r) => r.sourceId === source.frontmatter.id);
    expect(fromSource).toHaveLength(1);
    expect(fromSource[0].linkKind).toBe('explicit');
  });

  it('Story 6.4: tag_match never includes the entity itself', () => {
    // An entity sharing a tag with itself trivially exists in entity_tags.
    // The self-skip clause must keep it out of the backlinks for itself.
    const person = personFile('Otto', ['family:reppot']);
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file: person });
    const rows = getBacklinks(idx, person.frontmatter.id);
    expect(rows.find((r) => r.sourceId === person.frontmatter.id)).toBeUndefined();
  });

  it('Story 6.4: category-prefixed tags are excluded from tag_match', () => {
    // Two Persons sharing only a `category:` tag should NOT tag-match —
    // categories are cross-cutting (FR35) and would produce excessive noise.
    const personA = personFile('Anna', ['category:research-trip-2026']);
    const personB = personFile('Otto', ['category:research-trip-2026']);
    upsertEntity(idx, { type: 'person', filePath: 'a.md', file: personA });
    upsertEntity(idx, { type: 'person', filePath: 'b.md', file: personB });

    const rows = getBacklinks(idx, personA.frontmatter.id);
    expect(rows.find((r) => r.linkKind === 'tag_match')).toBeUndefined();

    // Adding a non-category tag should then surface a tag-match.
    const personC = personFile('Carl', [
      'category:research-trip-2026',
      'place:cologne',
    ]);
    const personD = personFile('Dora', ['place:cologne']);
    upsertEntity(idx, { type: 'person', filePath: 'c.md', file: personC });
    upsertEntity(idx, { type: 'person', filePath: 'd.md', file: personD });
    const cdRows = getBacklinks(idx, personC.frontmatter.id);
    expect(cdRows.find((r) => r.sourceId === personD.frontmatter.id)?.linkKind).toBe(
      'tag_match',
    );
  });

  it('Story 6.4: tag updates immediately change tag_match output (no stale rows)', () => {
    // Two persons sharing tag X. Remove the tag from one — tag_match must
    // vanish on the next read. Guards against the precompute-stale-rows
    // class of bug; the query-time implementation makes this property free.
    const personA = personFile('Anna', ['place:berlin']);
    const personB = personFile('Bob', ['place:berlin']);
    upsertEntity(idx, { type: 'person', filePath: 'a.md', file: personA });
    upsertEntity(idx, { type: 'person', filePath: 'b.md', file: personB });

    let rows = getBacklinks(idx, personA.frontmatter.id);
    expect(rows.find((r) => r.sourceId === personB.frontmatter.id)).toBeDefined();

    // Rewrite B without the shared tag.
    const personBUpdated: EntityFile = {
      frontmatter: { ...personB.frontmatter, tags: [] },
      body: personB.body,
    };
    upsertEntity(idx, { type: 'person', filePath: 'b.md', file: personBUpdated });
    rows = getBacklinks(idx, personA.frontmatter.id);
    expect(rows.find((r) => r.sourceId === personB.frontmatter.id)).toBeUndefined();
  });

  it('Story 6.4: getBacklinksWithDisplayNames returns source_tags + matched_tags on tag_match rows', () => {
    const person = personFile('Otto', ['place:cologne', 'event:1900-census']);
    const source: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: newSourceId(),
          type: 'source',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        display_name: 'Family Bible',
        tags: ['place:cologne', 'event:1900-census', 'trip-2026'],
      },
      body: '',
    };
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file: person });
    upsertEntity(idx, { type: 'source', filePath: 's.md', file: source });

    const rows = getBacklinksWithDisplayNames(idx, person.frontmatter.id);
    const row = rows.find((r) => r.linkKind === 'tag_match' && r.sourceId === source.frontmatter.id);
    expect(row).toBeDefined();
    expect(row?.displayName).toBe('Family Bible');
    // source_tags: the source's full tag set, sorted.
    expect(row?.sourceTags).toEqual(['event:1900-census', 'place:cologne', 'trip-2026']);
    // matched_tags: the intersection, categories already filtered. The two
    // shared non-category tags must appear; `trip-2026` is not on the
    // person; categories never appear.
    expect(row?.matchedTags?.sort()).toEqual(['event:1900-census', 'place:cologne']);
  });

  it('Story 6.4: getBacklinksWithDisplayNames returns empty source_tags/matched_tags on explicit rows', () => {
    const personA = personFile('Otto');
    const personB = personFile('Anna');
    personB.body = `Sibling: [[person:${personA.frontmatter.id}]]`;
    upsertEntity(idx, { type: 'person', filePath: 'a.md', file: personA });
    upsertEntity(idx, { type: 'person', filePath: 'b.md', file: personB });

    const rows = getBacklinksWithDisplayNames(idx, personA.frontmatter.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].linkKind).toBe('explicit');
    expect(rows[0].sourceTags).toEqual([]);
    expect(rows[0].matchedTags).toEqual([]);
  });

  it('Story 6.4 review P1: evidence.subject_refs are indexed as explicit backlinks and suppress tag_match', () => {
    // Repro the broken promote-approve flow: Person + Source share a tag,
    // tag_match surfaces; then Evidence is added linking the Source to the
    // Person (in frontmatter.evidence[]); after re-upsert the tag_match
    // row must vanish in favor of the explicit row.
    const personId = newPersonId();
    const sourceId = newSourceId();
    const person: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: personId,
          type: 'person',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        display_name: 'Otto',
        tags: ['place:cologne'],
      },
      body: '',
    };
    const source: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: sourceId,
          type: 'source',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        display_name: 'Family Bible',
        tags: ['place:cologne'],
      },
      body: '',
    };
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file: person });
    upsertEntity(idx, { type: 'source', filePath: 's.md', file: source });

    // Before Evidence: tag_match only.
    let rows = getBacklinks(idx, personId);
    const fromSourceBefore = rows.filter((r) => r.sourceId === sourceId);
    expect(fromSourceBefore).toHaveLength(1);
    expect(fromSourceBefore[0].linkKind).toBe('tag_match');

    // Stage an Evidence by mutating the frontmatter (simulating the
    // approval of a `create_evidence` promote-to-Evidence write).
    const sourceWithEvidence: EntityFile = {
      frontmatter: {
        ...source.frontmatter,
        // Source frontmatter shape — evidence[] is allowed at type='source'.
        evidence: [
          {
            id: 'EV-01HXEVIDENCE0000000000000A',
            statement: 'Source depicts Otto Reppot ca. 1900 in Cologne.',
            subject_refs: [personId],
            surety: 'medium',
            created: NOW,
            created_by: { kind: 'human' },
          },
        ],
      } as typeof source.frontmatter,
      body: source.body,
    };
    upsertEntity(idx, { type: 'source', filePath: 's.md', file: sourceWithEvidence });

    // After Evidence: exactly one row, link_kind=explicit. tag_match
    // suppressed via NOT EXISTS on the new explicit row.
    rows = getBacklinks(idx, personId);
    const fromSourceAfter = rows.filter((r) => r.sourceId === sourceId);
    expect(fromSourceAfter).toHaveLength(1);
    expect(fromSourceAfter[0].linkKind).toBe('explicit');
  });

  it('Story 6.4: rebuildIndex agreement — incremental writes and rebuild produce the same tag_match graph', async () => {
    // Bulk-insert 20 entities with overlapping tag sets, snapshot the
    // tag_match graph, drop everything, rebuild from canonical files, then
    // snapshot again. The two graphs must be identical.
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-tagmatch-rebuild-'));
    try {
      await initializeDataRepo(dataRoot);
      const ids: string[] = [];
      const tagPalette = ['place:cologne', 'event:1900-census', 'event:1880-census', 'trip-2026'];

      for (let i = 0; i < 20; i += 1) {
        const id = newPersonId();
        ids.push(id);
        // Each entity picks a deterministic subset of the tag palette.
        const tags = tagPalette.filter((_, j) => (i + j) % 3 === 0);
        const file: EntityFile = {
          frontmatter: {
            ...newFrontmatterBase({
              id,
              type: 'person',
              schemaVersion: 1,
              now: NOW,
              by: { kind: 'human' },
            }),
            display_name: `Person ${i}`,
            tags,
          },
          body: '',
        };
        // Write to canonical store and upsert into the (incremental) index.
        // writeEntityFile returns an absolute path; index rows store the
        // path relative to the data-repo root.
        const absPath = await writeEntityFile(dataRoot, 'person', id, file);
        const relPath = path.relative(dataRoot, absPath);
        upsertEntity(idx, { type: 'person', filePath: relPath, file });
      }

      // Snapshot the incremental tag_match graph.
      function snapshot(): Map<string, string[]> {
        const m = new Map<string, string[]>();
        for (const id of ids) {
          const rows = getBacklinks(idx, id)
            .filter((r) => r.linkKind === 'tag_match')
            .map((r) => r.sourceId)
            .sort();
          m.set(id, rows);
        }
        return m;
      }
      const beforeRebuild = snapshot();

      // Clear the index and rebuild from canonical files.
      idx.db.exec('DELETE FROM entities');
      idx.db.exec('DELETE FROM entity_tags');
      idx.db.exec('DELETE FROM entity_backlinks');
      idx.db.exec('DELETE FROM entity_fts');
      await rebuildIndex(idx, dataRoot);
      const afterRebuild = snapshot();

      // Equality across all 20 keys.
      for (const id of ids) {
        expect(afterRebuild.get(id)).toEqual(beforeRebuild.get(id));
      }
    } finally {
      await rm(dataRoot, { recursive: true, force: true });
    }
  });
});

describe('FTS5 full-text search', () => {
  let idx: IndexDatabase;

  beforeEach(async () => {
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(() => {
    idx.close();
  });

  it('matches a word in the body', () => {
    const file = personFile('Otto Reppot');
    file.body = 'Otto Reppot, born in Cologne 1857. Worked as a baker.';
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file });

    const hits = search(idx, 'Cologne');
    expect(hits).toHaveLength(1);
    expect(hits[0].id).toBe(file.frontmatter.id);
    expect(hits[0].snippet).toContain('<mark>');
  });

  it('matches a phrase via quotes', () => {
    const file = personFile('Otto');
    file.body = 'Born in Cologne 1857.';
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file });
    const hits = search(idx, '"Cologne 1857"');
    expect(hits).toHaveLength(1);
  });

  it('filters by type', () => {
    const personF = personFile('Otto');
    personF.body = 'Born Cologne.';
    upsertEntity(idx, { type: 'person', filePath: 'p.md', file: personF });

    const sourceF: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: newSourceId(),
          type: 'source',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        title: 'Cologne parish record',
      },
      body: 'Mentions Cologne.',
    };
    upsertEntity(idx, { type: 'source', filePath: 's.md', file: sourceF });

    expect(search(idx, 'Cologne', { type: 'person' })).toHaveLength(1);
    expect(search(idx, 'Cologne', { type: 'source' })).toHaveLength(1);
    expect(search(idx, 'Cologne')).toHaveLength(2);
  });

  it('respects limit', () => {
    for (let i = 0; i < 10; i++) {
      const file = personFile(`Person ${i}`);
      file.body = 'Cologne 1850 baker';
      upsertEntity(idx, { type: 'person', filePath: `p${i}.md`, file });
    }
    expect(search(idx, 'Cologne', { limit: 3 })).toHaveLength(3);
  });
});

describe('rebuildIndex against real canonical store', () => {
  let dataRoot: string;
  let idx: IndexDatabase;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-rebuild-'));
    await initializeDataRepo(dataRoot);
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(async () => {
    idx.close();
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('rebuilds an empty index from a populated canonical store', async () => {
    // Write three entities to canonical files
    const p1 = personFile('Otto');
    const p2 = personFile('Anna');
    await writeEntityFile(dataRoot, 'person', p1.frontmatter.id, p1);
    await writeEntityFile(dataRoot, 'person', p2.frontmatter.id, p2);

    const sourceF: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: newSourceId(),
          type: 'source',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        title: 'Census 1900',
      },
      body: 'Otto and Anna both enumerated.',
    };
    await writeEntityFile(dataRoot, 'source', sourceF.frontmatter.id, sourceF);

    const result = await rebuildIndex(idx, dataRoot);
    expect(result.indexed).toBe(3);
    expect(result.errors).toEqual([]);

    expect(getEntityRow(idx, p1.frontmatter.id)).toBeDefined();
    expect(getEntityRow(idx, p2.frontmatter.id)).toBeDefined();
    expect(getEntityRow(idx, sourceF.frontmatter.id)).toBeDefined();
  });

  it('rebuilding clears stale entries before reindexing', async () => {
    // Seed index with phantom entries
    const phantom = personFile('Phantom');
    upsertEntity(idx, { type: 'person', filePath: 'phantom.md', file: phantom });
    expect(getEntityRow(idx, phantom.frontmatter.id)).toBeDefined();

    // Canonical store is empty (no files written). Rebuild should clear the phantom.
    const result = await rebuildIndex(idx, dataRoot);
    expect(result.indexed).toBe(0);
    expect(getEntityRow(idx, phantom.frontmatter.id)).toBeUndefined();
  });

  it('rebuild surfaces parse errors without aborting', async () => {
    // Write one valid file + one corrupted file (no frontmatter)
    const valid = personFile('Valid');
    await writeEntityFile(dataRoot, 'person', valid.frontmatter.id, valid);

    const { writeFile } = await import('node:fs/promises');
    await writeFile(
      path.join(dataRoot, 'people', 'P-corrupted.md'),
      '# no frontmatter just body\n',
      'utf8',
    );

    const result = await rebuildIndex(idx, dataRoot);
    expect(result.indexed).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].file).toContain('P-corrupted.md');
  });
});

// ── Story 7.1: batches table CRUD ──

describe('batches table CRUD (Story 7.1)', () => {
  let idx: IndexDatabase;

  beforeEach(async () => {
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(() => {
    idx.close();
  });

  it('createBatch inserts a row with finished_at=NULL and total_writes=0', () => {
    createBatch(idx, {
      batch_id: '01HX710BATCH0000000000000A',
      description: 'inbox import 2026-05-12',
      started_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
      started_at: NOW,
    });
    const row = getBatch(idx, '01HX710BATCH0000000000000A');
    expect(row).toBeDefined();
    expect(row?.description).toBe('inbox import 2026-05-12');
    expect(row?.started_by_agent).toBe('claude-sonnet-4-7@2026-04-30/research-v1');
    expect(row?.started_at).toBe(NOW);
    expect(row?.finished_at).toBeNull();
    expect(row?.total_writes).toBe(0);
  });

  it('createBatch rejects a duplicate batch_id with a typed error', () => {
    createBatch(idx, {
      batch_id: '01HX710BATCH0000000000000B',
      description: null,
      started_by_agent: 'agent',
      started_at: NOW,
    });
    expect(() =>
      createBatch(idx, {
        batch_id: '01HX710BATCH0000000000000B',
        description: 'second attempt',
        started_by_agent: 'agent',
        started_at: NOW,
      }),
    ).toThrow(/duplicate batch_id/);
  });

  it('finishBatch flips finished_at on an open batch and returns true; second call returns false', () => {
    createBatch(idx, {
      batch_id: '01HX710BATCH0000000000000C',
      description: null,
      started_by_agent: 'agent',
      started_at: NOW,
    });
    const FINISHED = '2026-05-12T15:00:00.000Z';
    expect(finishBatch(idx, '01HX710BATCH0000000000000C', FINISHED)).toBe(true);
    const row = getBatch(idx, '01HX710BATCH0000000000000C');
    expect(row?.finished_at).toBe(FINISHED);
    // Re-finishing returns false (no-op).
    expect(finishBatch(idx, '01HX710BATCH0000000000000C', '2026-05-12T16:00:00.000Z')).toBe(false);
    // Original finished_at is preserved.
    expect(getBatch(idx, '01HX710BATCH0000000000000C')?.finished_at).toBe(FINISHED);
  });

  it('finishBatch returns false for an unknown batch_id', () => {
    expect(finishBatch(idx, '01HX710NONEXISTENT0000000A', NOW)).toBe(false);
  });

  it('incrementBatchWriteCount bumps the counter and returns 1; missing batch returns 0', () => {
    createBatch(idx, {
      batch_id: '01HX710BATCH0000000000000D',
      description: null,
      started_by_agent: 'agent',
      started_at: NOW,
    });
    expect(incrementBatchWriteCount(idx, '01HX710BATCH0000000000000D')).toBe(1);
    expect(incrementBatchWriteCount(idx, '01HX710BATCH0000000000000D')).toBe(1);
    expect(getBatch(idx, '01HX710BATCH0000000000000D')?.total_writes).toBe(2);
    // Missing id → benign 0 (legacy free-form _batch_id compat).
    expect(incrementBatchWriteCount(idx, '01HX710MISSING000000000000')).toBe(0);
  });

  it('listBatches returns paginated rows sorted by started_at DESC', () => {
    // Seed three batches with monotonically increasing timestamps.
    for (let i = 0; i < 3; i += 1) {
      createBatch(idx, {
        batch_id: `01HX710BATCH00000000000000${i}`,
        description: `batch ${i}`,
        started_by_agent: 'agent',
        // Pad to a valid ISO 8601 sortable timestamp.
        started_at: `2026-05-12T1${i}:00:00.000Z`,
      });
    }
    const result = listBatches(idx, {});
    expect(result.total).toBe(3);
    expect(result.rows).toHaveLength(3);
    // Newest-first.
    expect(result.rows[0]?.description).toBe('batch 2');
    expect(result.rows[2]?.description).toBe('batch 0');
  });

  it('listBatches filters by status=open vs closed', () => {
    createBatch(idx, {
      batch_id: '01HX710OPEN0000000000000001',
      description: 'still open',
      started_by_agent: 'agent',
      started_at: '2026-05-12T10:00:00.000Z',
    });
    createBatch(idx, {
      batch_id: '01HX710CLOSED000000000000A',
      description: 'closed one',
      started_by_agent: 'agent',
      started_at: '2026-05-12T11:00:00.000Z',
    });
    finishBatch(idx, '01HX710CLOSED000000000000A', '2026-05-12T12:00:00.000Z');

    const open = listBatches(idx, { status: 'open' });
    expect(open.total).toBe(1);
    expect(open.rows[0]?.batch_id).toBe('01HX710OPEN0000000000000001');

    const closed = listBatches(idx, { status: 'closed' });
    expect(closed.total).toBe(1);
    expect(closed.rows[0]?.batch_id).toBe('01HX710CLOSED000000000000A');

    const all = listBatches(idx, { status: 'all' });
    expect(all.total).toBe(2);

    // Default = all.
    const defaultAll = listBatches(idx, {});
    expect(defaultAll.total).toBe(2);
  });

  it('listBatches respects limit + offset for pagination', () => {
    for (let i = 0; i < 5; i += 1) {
      createBatch(idx, {
        batch_id: `01HX710PAG00000000000000${i.toString().padStart(2, '0')}`,
        description: null,
        started_by_agent: 'agent',
        started_at: `2026-05-12T1${i}:00:00.000Z`,
      });
    }
    const firstPage = listBatches(idx, { limit: 2, offset: 0 });
    expect(firstPage.total).toBe(5);
    expect(firstPage.rows).toHaveLength(2);
    const secondPage = listBatches(idx, { limit: 2, offset: 2 });
    expect(secondPage.rows).toHaveLength(2);
    // No overlap between pages.
    expect(firstPage.rows[0]?.batch_id).not.toBe(secondPage.rows[0]?.batch_id);
  });
});

// Story 14.3 — searchAttachments() over the `attachment_text` FTS5 table.
describe('searchAttachments (Story 14.3)', () => {
  let idx: IndexDatabase;

  beforeEach(async () => {
    idx = await IndexDatabase.openInMemory();
    // Seed three fixture rows directly into the FTS5 table — bypasses the
    // create_attachment apply path so this test is unit-scoped.
    const insert = idx.db.prepare(
      'INSERT INTO attachment_text (attachment_id, page_number, content, sha256_of_content) VALUES (?, ?, ?, ?)',
    );
    insert.run(
      'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A',
      1,
      'Königsberg parish baptism record from 1857',
      'a'.repeat(64),
    );
    insert.run(
      'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A',
      2,
      'Marriage of Otto Reppot in Cologne',
      'a'.repeat(64),
    );
    insert.run(
      'AT-01HX5K3J9P0E2VKQ8M2NWNZA0B',
      1,
      'Death certificate for Anna Schmidt 1923',
      'b'.repeat(64),
    );
  });

  afterEach(() => {
    idx.close();
  });

  it('returns matching rows with snippet + page number', () => {
    const hits = searchAttachments(idx, 'Königsberg');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.attachmentId).toBe('AT-01HX5K3J9P0E2VKQ8M2NWNZA0A');
    expect(hits[0]?.pageNumber).toBe(1);
    expect(hits[0]?.snippet).toContain('<mark>');
    expect(hits[0]?.snippet).toContain('Königsberg');
    expect(hits[0]?.sha256OfContent).toBe('a'.repeat(64));
  });

  it('returns the right page number for a multi-page attachment', () => {
    const hits = searchAttachments(idx, 'Otto Reppot');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.pageNumber).toBe(2);
  });

  it('returns an empty array for no matches', () => {
    const hits = searchAttachments(idx, 'NoSuchWord');
    expect(hits).toEqual([]);
  });

  it('respects the limit option', () => {
    const insert = idx.db.prepare(
      'INSERT INTO attachment_text (attachment_id, page_number, content, sha256_of_content) VALUES (?, ?, ?, ?)',
    );
    // Seed 10 additional rows that all match "record".
    for (let i = 0; i < 10; i++) {
      insert.run(`AT-01HX5K3J9P0E2VKQ8M2NWNZA${i.toString().padStart(2, '0')}`, 1, `record ${i}`, 'c'.repeat(64));
    }
    const hits = searchAttachments(idx, 'record', { limit: 3 });
    // Story 14.3 review P21 — strict equality so a regression that returns
    // fewer than the cap is caught (the previous `<= 3` would pass on 1).
    expect(hits).toHaveLength(3);
  });
});

// Story 14.6 — upsertEntity populates entity_attachment_refs from
// frontmatter.attachments[]; findAttachmentParents queries it back.
describe('entity_attachment_refs + findAttachmentParents (Story 14.6)', () => {
  let idx: IndexDatabase;

  beforeEach(async () => {
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(() => {
    idx.close();
  });

  function sourceFileWithAttachments(
    displayName: string,
    attachments: Array<{ attachment_id: string; role?: string; caption?: string }>,
  ): EntityFile {
    return {
      frontmatter: {
        ...newFrontmatterBase({
          id: newSourceId(),
          type: 'source',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        display_name: displayName,
        attachments,
      },
      body: '',
    };
  }

  it('upsertEntity populates entity_attachment_refs from frontmatter.attachments[]', () => {
    const file = sourceFileWithAttachments('Parish register', [
      { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A', role: 'primary_scan' },
      { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0B', role: 'transcript' },
    ]);
    upsertEntity(idx, { type: 'source', filePath: 's.md', file });

    const rows = idx.db
      .prepare<[string], { attachment_id: string; role: string | null }>(
        'SELECT attachment_id, role FROM entity_attachment_refs WHERE entity_id = ? ORDER BY attachment_id',
      )
      .all(file.frontmatter.id);
    expect(rows).toEqual([
      { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A', role: 'primary_scan' },
      { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0B', role: 'transcript' },
    ]);
  });

  it('re-upsertEntity with a smaller attachments[] drops the removed entries', () => {
    const file1 = sourceFileWithAttachments('Parish register', [
      { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A', role: 'primary_scan' },
      { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0B', role: 'transcript' },
    ]);
    upsertEntity(idx, { type: 'source', filePath: 's.md', file: file1 });

    // Re-upsert with only the first attachment (B removed).
    const file2: EntityFile = {
      frontmatter: { ...file1.frontmatter, attachments: [
        { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A', role: 'primary_scan' },
      ] },
      body: '',
    };
    upsertEntity(idx, { type: 'source', filePath: 's.md', file: file2 });

    const remaining = idx.db
      .prepare<[string], { attachment_id: string }>(
        'SELECT attachment_id FROM entity_attachment_refs WHERE entity_id = ?',
      )
      .all(file1.frontmatter.id);
    expect(remaining).toEqual([{ attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A' }]);
  });

  it('upsertEntity skips malformed attachment refs without throwing', () => {
    const file: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: newSourceId(),
          type: 'source',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        display_name: 'Mixed',
        attachments: [
          { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A' },
          { attachment_id: 'NOT-AN-AT-ID' }, // bad shape
          null,
          { role: 'primary_scan' }, // no attachment_id
        ],
      },
      body: '',
    };
    expect(() => upsertEntity(idx, { type: 'source', filePath: 's.md', file })).not.toThrow();
    const rows = idx.db
      .prepare<[string], { attachment_id: string }>(
        'SELECT attachment_id FROM entity_attachment_refs WHERE entity_id = ?',
      )
      .all(file.frontmatter.id);
    expect(rows).toEqual([{ attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A' }]);
  });

  it('findAttachmentParents returns parents ordered by updated DESC', () => {
    const earlier = sourceFileWithAttachments('Earlier source', [
      { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A', role: 'primary_scan' },
    ]);
    earlier.frontmatter.updated = '2026-01-01T00:00:00.000Z';
    const later = sourceFileWithAttachments('Later source', [
      { attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A', role: 'supporting_scan' },
    ]);
    later.frontmatter.updated = '2026-05-01T00:00:00.000Z';

    upsertEntity(idx, { type: 'source', filePath: 'a.md', file: earlier });
    upsertEntity(idx, { type: 'source', filePath: 'b.md', file: later });

    const parents = findAttachmentParents(idx, 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0A');
    expect(parents).toHaveLength(2);
    expect(parents[0]?.entity_id).toBe(later.frontmatter.id);
    expect(parents[0]?.entity_type).toBe('source');
    expect(parents[0]?.display_name).toBe('Later source');
    expect(parents[0]?.role).toBe('supporting_scan');
    expect(parents[1]?.entity_id).toBe(earlier.frontmatter.id);
  });

  it('findAttachmentParents returns [] for an unbound attachment', () => {
    const parents = findAttachmentParents(idx, 'AT-99HX5K3J9P0E2VKQ8M2NWNZA0Z');
    expect(parents).toEqual([]);
  });
});
