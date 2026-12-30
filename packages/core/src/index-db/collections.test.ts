import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from './database.js';
import { deleteEntity, upsertEntity } from './upsert.js';
import { rebuildIndex } from './rebuild.js';
import {
  backfillCollectionTables,
  collectionSources,
  dateSortKey,
  isCollectionWithin,
  listCollectionTree,
  personDocuments,
  sourceCollections,
  sourcePeopleRows,
} from './collections.js';
import { serializeFrontmatter } from '../canonical-store/parse-frontmatter.js';
import type { EntityFile } from '../types/frontmatter.js';

const U = (n: number) => `01KS${String(n).padStart(22, '0')}`;
const base = (id: string, type: string) => ({
  id,
  type,
  schema_version: 1,
  created: '2026-12-21T00:00:00.000Z',
  created_by: { kind: 'human' },
  updated: '2026-12-21T00:00:00.000Z',
  updated_by: { kind: 'human' },
  visibility: 'private',
  tags: [],
});
const exact = (value: string) => ({ precision: 'exact', value, surety: 'high' });
const CL = (n: number) => `CL-${U(n)}`;
const S = (n: number) => `S-${U(n)}`;
const P = (n: number) => `P-${U(n)}`;

describe('collections and people on sources: index', () => {
  let idx: IndexDatabase;
  beforeEach(async () => {
    idx = await IndexDatabase.openInMemory();
  });
  afterEach(() => idx.close());

  const put = (type: 'collection' | 'source' | 'person', fm: Record<string, unknown>, body = '') =>
    upsertEntity(idx, { type, filePath: `${type}s/${fm.id}.md`, file: { frontmatter: fm, body } as unknown as EntityFile });

  function letters() {
    put('person', { ...base(P(1), 'person'), display_name: 'Anna Beispiel' });
    put('person', { ...base(P(2), 'person'), display_name: 'Karl Muster' });
    put('source', { ...base(S(1), 'source'), title: 'Brief 1923', source_type: 'letter', document_date: exact('1923-04-12'), people: [{ person_id: P(1), role: 'writer' }, { person_id: P(2), role: 'recipient' }] });
    put('source', { ...base(S(2), 'source'), title: 'Brief 1898', source_type: 'letter', document_date: { precision: 'circa', value: '1898', surety: 'low' }, people: [{ person_id: P(2), role: 'writer' }, { person_id: P(1), role: 'mentioned' }] });
    put('source', { ...base(S(3), 'source'), title: 'Undated note', source_type: 'letter', people: [{ person_id: P(1), role: 'writer' }, { person_id: P(1), role: 'mentioned' }] });
    // date_published is the fallback when there is no document_date
    put('source', { ...base(S(4), 'source'), title: 'Brief 1923 later', date_published: exact('1923-09') });
    put('collection', { ...base(CL(1), 'collection'), title: 'Familienbriefe', sources: [S(1), S(2), S(3)] });
    put('collection', { ...base(CL(2), 'collection'), title: '1920s', parent_id: CL(1), sources: [S(4), S(1)] });
  }

  it('date sort keys: value, range start, and nothing for a bad date', () => {
    expect(dateSortKey(exact('1923-04-12'))).toEqual({ key: '1923-04-12', year: 1923, display: '1923-04-12' });
    expect(dateSortKey({ precision: 'between', from: '1908-04', to: '1910', surety: 'high' })).toEqual({ key: '1908-04', year: 1908, display: 'between 1908-04 and 1910' });
    expect(dateSortKey({ precision: 'circa', value: '1898' })?.display).toBe('circa 1898');
    expect(dateSortKey({ precision: 'exact', value: 'spring' })).toBeNull();
    expect(dateSortKey(undefined)).toBeNull();
  });

  it('a collection lists its sources by document date, undated last; nesting and counts', () => {
    letters();
    expect(listCollectionTree(idx).map((c) => [c.title, c.parent_id, c.source_count])).toEqual([
      ['1920s', CL(1), 2],
      ['Familienbriefe', null, 3],
    ]);
    const all = collectionSources(idx, CL(1));
    expect(all.rows.map((r) => r.source_id)).toEqual([S(2), S(1), S(3)]);
    expect(all.rows[0]).toMatchObject({ date_display: 'circa 1898', year: 1898 });
    expect(all.total).toBe(3);
    expect(all.undated).toBe(1);
    expect(all.years).toEqual([
      { year: 1898, count: 1 },
      { year: 1923, count: 1 },
    ]);
    expect(all.people).toEqual([
      { person_id: P(1), display_name: 'Anna Beispiel', count: 3 },
      { person_id: P(2), display_name: 'Karl Muster', count: 2 },
    ]);
    // with sub-collections: S(4) joins, S(1) is not counted twice
    expect(collectionSources(idx, CL(1), { include_subcollections: true }).rows.map((r) => r.source_id)).toEqual([S(2), S(1), S(4), S(3)]);
    expect(isCollectionWithin(idx, CL(2), CL(1))).toBe(true);
    expect(isCollectionWithin(idx, CL(1), CL(2))).toBe(false);
    expect(sourceCollections(idx, S(1)).map((c) => c.title)).toEqual(['1920s', 'Familienbriefe']);
  });

  it('filters by person (any role or one role) and by year', () => {
    letters();
    expect(collectionSources(idx, CL(1), { person_id: P(2) }).rows.map((r) => r.source_id)).toEqual([S(2), S(1)]);
    expect(collectionSources(idx, CL(1), { person_id: P(1), role: 'writer' }).rows.map((r) => r.source_id)).toEqual([S(1), S(3)]);
    expect(collectionSources(idx, CL(1), { year: 1923 }).rows.map((r) => r.source_id)).toEqual([S(1)]);
    expect(collectionSources(idx, CL(1), { person_id: P(2), year: 1898 }).total).toBe(1);
    expect(collectionSources(idx, CL(1), { year: 1950 }).total).toBe(0);
  });

  it("a person's documents carry their roles; a source's people come by role", () => {
    letters();
    const docs = personDocuments(idx, P(1));
    expect(docs.rows.map((r) => [r.source_id, r.roles])).toEqual([
      [S(2), ['mentioned']],
      [S(1), ['writer']],
      [S(3), ['writer', 'mentioned']],
    ]);
    expect(docs.counts).toEqual({ writer: 2, recipient: 0, mentioned: 2 });
    expect(personDocuments(idx, P(1), { role: 'mentioned' }).rows.map((r) => r.source_id)).toEqual([S(2), S(3)]);
    expect(sourcePeopleRows(idx, S(1))).toEqual([
      { person_id: P(1), role: 'writer', display_name: 'Anna Beispiel' },
      { person_id: P(2), role: 'recipient', display_name: 'Karl Muster' },
    ]);
  });

  it('roles are not backlinks: evidence-derived links stay as they were', () => {
    letters();
    const n = idx.db.prepare('SELECT COUNT(*) AS n FROM entity_backlinks WHERE target_id = ?').get(P(1)) as { n: number };
    expect(n.n).toBe(0);
  });

  it('deleting a source or collection clears its rows', () => {
    letters();
    deleteEntity(idx, S(1));
    deleteEntity(idx, CL(2));
    expect(sourcePeopleRows(idx, S(1))).toEqual([]);
    expect(listCollectionTree(idx).map((c) => c.title)).toEqual(['Familienbriefe']);
    // the collection file still lists S(1); the listing only shows sources that exist
    expect(collectionSources(idx, CL(1)).rows.map((r) => r.source_id)).toEqual([S(2), S(3)]);
  });
});

describe('collections: one-time backfill of an existing index', () => {
  let repo: string;
  beforeEach(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'am-coll-'));
  });
  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  async function writeEntity(dir: string, fm: Record<string, unknown>) {
    await mkdir(path.join(repo, dir), { recursive: true });
    await writeFile(path.join(repo, dir, `${fm.id}.md`), serializeFrontmatter({ frontmatter: fm, body: '' } as unknown as EntityFile));
  }

  it('fills only the new tables, backs up the index first, and runs once', async () => {
    await writeEntity('sources', { ...base(S(1), 'source'), title: 'Brief', document_date: exact('1923-04-12'), people: [{ person_id: P(1), role: 'writer' }] });
    await writeEntity('collections', { ...base(CL(1), 'collection'), title: 'Briefe', sources: [S(1)] });
    const dbPath = path.join(repo, 'state', 'index.db');
    const idx = await IndexDatabase.open(dbPath);
    try {
      await rebuildIndex(idx, repo);
      // simulate an index built before the collection tables existed
      idx.db.exec("DELETE FROM collection_tree; DELETE FROM collection_sources; DELETE FROM source_people; DELETE FROM source_dates; DELETE FROM index_meta");
      const entitiesBefore = (idx.db.prepare('SELECT COUNT(*) AS n FROM entities').get() as { n: number }).n;
      const first = await backfillCollectionTables(idx, repo, { indexPath: dbPath, now: () => new Date('2026-12-30T10:00:00Z') });
      expect(first).toMatchObject({ ran: true, sources: 1, collections: 1 });
      expect(first.backup).toMatch(/^index\.db\.before-collections-2026-12-30T10-00-00-000Z$/);
      expect(await readdir(path.join(repo, 'state'))).toContain(first.backup);
      expect(collectionSources(idx, CL(1)).rows.map((r) => r.date_display)).toEqual(['1923-04-12']);
      expect(sourcePeopleRows(idx, S(1)).map((r) => r.role)).toEqual(['writer']);
      expect((idx.db.prepare('SELECT COUNT(*) AS n FROM entities').get() as { n: number }).n).toBe(entitiesBefore);
      const again = await backfillCollectionTables(idx, repo, { indexPath: dbPath });
      expect(again).toEqual({ ran: false, sources: 0, collections: 0, backup: null });
    } finally {
      idx.close();
    }
  });

  it('a full rebuild fills the tables itself and marks the backfill done', async () => {
    await writeEntity('collections', { ...base(CL(1), 'collection'), title: 'Briefe', sources: [] });
    const idx = await IndexDatabase.openInMemory();
    try {
      await rebuildIndex(idx, repo);
      expect(listCollectionTree(idx).map((c) => c.title)).toEqual(['Briefe']);
      expect((await backfillCollectionTables(idx, repo)).ran).toBe(false);
    } finally {
      idx.close();
    }
  });
});
