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
  getBacklinks,
  getEntityRow,
  countEntities,
  getBacklinksWithDisplayNames,
  queryEntities,
  rebuildIndex,
  removeEntity,
  search,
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
