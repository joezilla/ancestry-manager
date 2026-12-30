import { copyFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { IndexDatabase } from './database.js';
import type { FrontmatterBase } from '../types/frontmatter.js';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { scanEntityFiles } from '../canonical-store/paths.js';

/**
 * Collections of sources (CL-) and the people on a source by role.
 *
 * Derived tables (schema.sql): collection_tree, collection_sources,
 * source_people, source_dates. Written on every upsert of a collection or a
 * source, cleared on delete and on a full rebuild. Evidence and its backlinks
 * are untouched: a role on a source is not a backlink.
 */

type Rec = Record<string, unknown>;

export const SOURCE_ROLES = ['writer', 'recipient', 'mentioned'] as const;
export type SourceRole = (typeof SOURCE_ROLES)[number];
const ROLE_SET = new Set<string>(SOURCE_ROLES);

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const PARTIAL = /^(\d{4})(-\d{2})?(-\d{2})?$/;

export interface DateSortKey {
  /** 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD'; sorts correctly as text. */
  key: string;
  year: number;
  /** A short human form ('1923-04-12', 'circa 1920', 'between 1908 and 1910'). */
  display: string;
}

/** Sort key of a DateValue (SPEC §8): its value, or `from` for a range. Null when it has no usable date. */
export function dateSortKey(dv: unknown): DateSortKey | null {
  if (!dv || typeof dv !== 'object') return null;
  const d = dv as Rec;
  const precision = str(d['precision']) ?? 'exact';
  const value = precision === 'between' ? str(d['from']) : str(d['value']);
  if (!value || !PARTIAL.test(value)) return null;
  const year = Number.parseInt(value.slice(0, 4), 10);
  let display = value;
  if (precision === 'circa') display = `circa ${value}`;
  else if (precision === 'before') display = `before ${value}`;
  else if (precision === 'after') display = `after ${value}`;
  else if (precision === 'between') display = `between ${value} and ${str(d['to']) ?? '?'}`;
  return { key: value, year, display };
}

/** The date a source is listed by: document_date, else date_published. */
export function sourceDocumentDate(fm: Rec): DateSortKey | null {
  return dateSortKey(fm['document_date']) ?? dateSortKey(fm['date_published']);
}

/** The people entries of a source, cleaned (valid role, one per person and role). */
export function sourcePeopleOf(fm: Rec): Array<{ person_id: string; role: SourceRole }> {
  const out: Array<{ person_id: string; role: SourceRole }> = [];
  const seen = new Set<string>();
  for (const p of Array.isArray(fm['people']) ? (fm['people'] as Rec[]) : []) {
    const pid = str(p?.['person_id']);
    const role = str(p?.['role']);
    if (!pid || !role || !ROLE_SET.has(role)) continue;
    const k = `${pid}|${role}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ person_id: pid, role: role as SourceRole });
  }
  return out;
}

/* ------------------------------------------------------------ write side */

export function clearCollectionRows(idx: IndexDatabase, id: string): void {
  if (id.startsWith('CL-')) {
    idx.db.prepare('DELETE FROM collection_tree WHERE collection_id = ?').run(id);
    idx.db.prepare('DELETE FROM collection_sources WHERE collection_id = ?').run(id);
  } else if (id.startsWith('S-')) {
    idx.db.prepare('DELETE FROM source_people WHERE source_id = ?').run(id);
    idx.db.prepare('DELETE FROM source_dates WHERE source_id = ?').run(id);
  }
}

export function upsertCollectionRows(idx: IndexDatabase, fm: FrontmatterBase): void {
  const f = fm as unknown as Rec;
  clearCollectionRows(idx, fm.id);
  idx.db.prepare('INSERT INTO collection_tree (collection_id, parent_id, title) VALUES (?, ?, ?)').run(fm.id, str(f['parent_id']), str(f['title']) ?? fm.id);
  const ins = idx.db.prepare('INSERT OR IGNORE INTO collection_sources (collection_id, source_id) VALUES (?, ?)');
  for (const s of Array.isArray(f['sources']) ? (f['sources'] as unknown[]) : []) if (typeof s === 'string') ins.run(fm.id, s);
}

export function upsertSourceCollectionRows(idx: IndexDatabase, fm: FrontmatterBase): void {
  const f = fm as unknown as Rec;
  clearCollectionRows(idx, fm.id);
  const ins = idx.db.prepare('INSERT OR IGNORE INTO source_people (source_id, person_id, role) VALUES (?, ?, ?)');
  for (const p of sourcePeopleOf(f)) ins.run(fm.id, p.person_id, p.role);
  const d = sourceDocumentDate(f);
  if (d) idx.db.prepare('INSERT INTO source_dates (source_id, sort_key, year, display) VALUES (?, ?, ?, ?)').run(fm.id, d.key, d.year, d.display);
}

export function clearAllCollectionTables(idx: IndexDatabase): void {
  idx.db.exec('DELETE FROM collection_tree; DELETE FROM collection_sources; DELETE FROM source_people; DELETE FROM source_dates');
}

const BACKFILL_KEY = 'collections_backfill_v1';

/**
 * One-time fill of the collection tables in an index built before they
 * existed (the tables are created empty on open). Reads every source and
 * collection file and writes only the new tables; nothing else in the index
 * and nothing in the data repo changes. Before it writes, a copy of the index
 * file is made next to it (`index.db.before-collections-<time>`), unless the
 * index is in memory. Runs once: a marker in index_meta records it.
 */
export async function backfillCollectionTables(
  idx: IndexDatabase,
  dataRepoRoot: string,
  opts: { indexPath?: string | null; now?: () => Date } = {},
): Promise<{ ran: boolean; sources: number; collections: number; backup: string | null }> {
  const done = idx.db.prepare('SELECT value FROM index_meta WHERE key = ?').get(BACKFILL_KEY) as { value: string } | undefined;
  if (done) return { ran: false, sources: 0, collections: 0, backup: null };
  let backup: string | null = null;
  if (opts.indexPath) {
    const stamp = (opts.now?.() ?? new Date()).toISOString().replace(/[:.]/g, '-');
    backup = `${opts.indexPath}.before-collections-${stamp}`;
    // Flush the WAL into the main file first so the copy is complete.
    idx.db.pragma('wal_checkpoint(TRUNCATE)');
    await copyFile(opts.indexPath, backup);
  }
  const read = async (absPath: string): Promise<FrontmatterBase | null> => {
    try {
      return parseFrontmatter(await readFile(absPath, 'utf8')).frontmatter;
    } catch {
      return null; // a broken file is the rebuild's problem, not this job's
    }
  };
  const sources: FrontmatterBase[] = [];
  for (const f of (await scanEntityFiles(dataRepoRoot, 'source')).files) {
    const fm = await read(f.absPath);
    if (fm && fm.type === 'source') sources.push(fm);
  }
  const collections: FrontmatterBase[] = [];
  for (const f of (await scanEntityFiles(dataRepoRoot, 'collection')).files) {
    const fm = await read(f.absPath);
    if (fm && fm.type === 'collection') collections.push(fm);
  }
  idx.transaction(() => {
    for (const fm of sources) upsertSourceCollectionRows(idx, fm);
    for (const fm of collections) upsertCollectionRows(idx, fm);
    idx.db.prepare('INSERT OR REPLACE INTO index_meta (key, value) VALUES (?, ?)').run(BACKFILL_KEY, (opts.now?.() ?? new Date()).toISOString());
  });
  return { ran: true, sources: sources.length, collections: collections.length, backup: backup ? path.basename(backup) : null };
}

/** Mark the backfill as done (a full rebuild fills the tables itself). */
export function markCollectionBackfillDone(idx: IndexDatabase, now: Date = new Date()): void {
  idx.db.prepare('INSERT OR REPLACE INTO index_meta (key, value) VALUES (?, ?)').run(BACKFILL_KEY, now.toISOString());
}

/* ------------------------------------------------------------ read side */

export interface CollectionTreeRow {
  collection_id: string;
  parent_id: string | null;
  title: string;
  /** Sources directly in this collection. */
  source_count: number;
}

export function listCollectionTree(idx: IndexDatabase): CollectionTreeRow[] {
  return idx.db
    .prepare(
      `SELECT t.collection_id, t.parent_id, t.title,
              (SELECT COUNT(*) FROM collection_sources s WHERE s.collection_id = t.collection_id) AS source_count
       FROM collection_tree t ORDER BY t.title COLLATE NOCASE`,
    )
    .all() as CollectionTreeRow[];
}

export function getCollectionRow(idx: IndexDatabase, id: string): CollectionTreeRow | undefined {
  return idx.db
    .prepare(
      `SELECT t.collection_id, t.parent_id, t.title,
              (SELECT COUNT(*) FROM collection_sources s WHERE s.collection_id = t.collection_id) AS source_count
       FROM collection_tree t WHERE t.collection_id = ?`,
    )
    .get(id) as CollectionTreeRow | undefined;
}

/** True when `candidate` is `collectionId` or sits somewhere below it. */
export function isCollectionWithin(idx: IndexDatabase, candidate: string, collectionId: string): boolean {
  const parents = new Map(
    (idx.db.prepare('SELECT collection_id, parent_id FROM collection_tree').all() as Array<{ collection_id: string; parent_id: string | null }>).map((r) => [
      r.collection_id,
      r.parent_id,
    ]),
  );
  let cur: string | null | undefined = candidate;
  for (let guard = 0; cur && guard < 10_000; guard++) {
    if (cur === collectionId) return true;
    cur = parents.get(cur);
  }
  return false;
}

/** The collection and every collection below it. */
export function collectionDescendants(idx: IndexDatabase, collectionId: string): string[] {
  const rows = idx.db.prepare('SELECT collection_id, parent_id FROM collection_tree').all() as Array<{ collection_id: string; parent_id: string | null }>;
  const children = new Map<string, string[]>();
  for (const r of rows) if (r.parent_id) children.set(r.parent_id, [...(children.get(r.parent_id) ?? []), r.collection_id]);
  const out: string[] = [];
  const stack = [collectionId];
  const seen = new Set<string>();
  while (stack.length) {
    const c = stack.pop()!;
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(c);
    stack.push(...(children.get(c) ?? []));
  }
  return out;
}

export interface CollectionSourceRow {
  source_id: string;
  title: string | null;
  source_type: string | null;
  date_sort: string | null;
  date_display: string | null;
  year: number | null;
}

export interface CollectionSourcesFilter {
  person_id?: string;
  /** Only this role of person_id (default any). */
  role?: SourceRole;
  year?: number;
  include_subcollections?: boolean;
  limit?: number;
  offset?: number;
}

/**
 * A collection's sources by document date (undated last, then by title), with
 * optional person and year filters, plus the facets for those filters: who
 * appears (with counts) and which years.
 */
export function collectionSources(
  idx: IndexDatabase,
  collectionId: string,
  f: CollectionSourcesFilter = {},
): {
  rows: CollectionSourceRow[];
  total: number;
  people: Array<{ person_id: string; display_name: string | null; count: number }>;
  years: Array<{ year: number; count: number }>;
  undated: number;
} {
  const ids = f.include_subcollections ? collectionDescendants(idx, collectionId) : [collectionId];
  const inList = ids.map(() => '?').join(',');
  const base = `SELECT DISTINCT cs.source_id FROM collection_sources cs WHERE cs.collection_id IN (${inList})`;
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.person_id) {
    where.push(`e.id IN (SELECT source_id FROM source_people WHERE person_id = ?${f.role ? ' AND role = ?' : ''})`);
    args.push(f.person_id, ...(f.role ? [f.role] : []));
  }
  if (f.year !== undefined) {
    where.push('d.year = ?');
    args.push(f.year);
  }
  const clause = where.length ? `AND ${where.join(' AND ')}` : '';
  const from = `FROM entities e JOIN (${base}) m ON m.source_id = e.id LEFT JOIN source_dates d ON d.source_id = e.id WHERE e.type = 'source' ${clause}`;
  const total = (idx.db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...ids, ...args) as { n: number }).n;
  const rows = idx.db
    .prepare(
      `SELECT e.id AS source_id, e.display_name AS title, e.source_type, d.sort_key AS date_sort, d.display AS date_display, d.year
       ${from}
       ORDER BY (d.sort_key IS NULL), d.sort_key, e.display_name COLLATE NOCASE, e.id
       LIMIT ? OFFSET ?`,
    )
    .all(...ids, ...args, Math.min(Math.max(f.limit ?? 200, 1), 1000), Math.max(f.offset ?? 0, 0)) as CollectionSourceRow[];
  // Facets over the whole collection (not narrowed by the filters), so the filters can be changed freely.
  const people = idx.db
    .prepare(
      `SELECT sp.person_id, p.display_name, COUNT(DISTINCT sp.source_id) AS count
       FROM source_people sp JOIN (${base}) m ON m.source_id = sp.source_id
       LEFT JOIN entities p ON p.id = sp.person_id
       GROUP BY sp.person_id ORDER BY count DESC, p.display_name COLLATE NOCASE`,
    )
    .all(...ids) as Array<{ person_id: string; display_name: string | null; count: number }>;
  const years = idx.db
    .prepare(
      `SELECT d.year, COUNT(*) AS count FROM source_dates d JOIN (${base}) m ON m.source_id = d.source_id
       GROUP BY d.year ORDER BY d.year`,
    )
    .all(...ids) as Array<{ year: number; count: number }>;
  const undated = (
    idx.db
      .prepare(`SELECT COUNT(*) AS n FROM (${base}) m LEFT JOIN source_dates d ON d.source_id = m.source_id WHERE d.source_id IS NULL`)
      .get(...ids) as { n: number }
  ).n;
  return { rows, total, people, years, undated };
}

/** The collections a source is in. */
export function sourceCollections(idx: IndexDatabase, sourceId: string): Array<{ collection_id: string; title: string }> {
  return idx.db
    .prepare(
      `SELECT t.collection_id, t.title FROM collection_sources s JOIN collection_tree t ON t.collection_id = s.collection_id
       WHERE s.source_id = ? ORDER BY t.title COLLATE NOCASE`,
    )
    .all(sourceId) as Array<{ collection_id: string; title: string }>;
}

/** The people on a source by role, with their names. */
export function sourcePeopleRows(idx: IndexDatabase, sourceId: string): Array<{ person_id: string; role: SourceRole; display_name: string | null }> {
  return idx.db
    .prepare(
      `SELECT sp.person_id, sp.role, p.display_name FROM source_people sp LEFT JOIN entities p ON p.id = sp.person_id
       WHERE sp.source_id = ?
       ORDER BY CASE sp.role WHEN 'writer' THEN 0 WHEN 'recipient' THEN 1 ELSE 2 END, p.display_name COLLATE NOCASE`,
    )
    .all(sourceId) as Array<{ person_id: string; role: SourceRole; display_name: string | null }>;
}

export interface PersonDocumentRow {
  source_id: string;
  title: string | null;
  source_type: string | null;
  /** The person's roles on this source, e.g. ['writer', 'mentioned']. */
  roles: SourceRole[];
  date_sort: string | null;
  date_display: string | null;
}

/** Sources a person wrote, received or is mentioned in, by document date. */
export function personDocuments(idx: IndexDatabase, personId: string, f: { role?: SourceRole; limit?: number; offset?: number } = {}): { rows: PersonDocumentRow[]; total: number; counts: Record<SourceRole, number> } {
  const roleClause = f.role ? 'AND sp.role = ?' : '';
  const args: unknown[] = [personId, ...(f.role ? [f.role] : [])];
  const total = (idx.db.prepare(`SELECT COUNT(DISTINCT sp.source_id) AS n FROM source_people sp WHERE sp.person_id = ? ${roleClause}`).get(...args) as { n: number }).n;
  const raw = idx.db
    .prepare(
      `SELECT e.id AS source_id, e.display_name AS title, e.source_type, d.sort_key AS date_sort, d.display AS date_display,
              (SELECT GROUP_CONCAT(role) FROM source_people x WHERE x.source_id = e.id AND x.person_id = ?) AS roles
       FROM entities e
       JOIN (SELECT DISTINCT sp.source_id FROM source_people sp WHERE sp.person_id = ? ${roleClause}) m ON m.source_id = e.id
       LEFT JOIN source_dates d ON d.source_id = e.id
       ORDER BY (d.sort_key IS NULL), d.sort_key, e.display_name COLLATE NOCASE, e.id
       LIMIT ? OFFSET ?`,
    )
    .all(personId, ...args, Math.min(Math.max(f.limit ?? 200, 1), 1000), Math.max(f.offset ?? 0, 0)) as Array<Omit<PersonDocumentRow, 'roles'> & { roles: string | null }>;
  const order = (r: string) => SOURCE_ROLES.indexOf(r as SourceRole);
  const rows = raw.map((r) => ({ ...r, roles: (r.roles ?? '').split(',').filter((x): x is SourceRole => ROLE_SET.has(x)).sort((a, b) => order(a) - order(b)) }));
  const counts: Record<SourceRole, number> = { writer: 0, recipient: 0, mentioned: 0 };
  for (const c of idx.db.prepare('SELECT role, COUNT(*) AS n FROM source_people WHERE person_id = ? GROUP BY role').all(personId) as Array<{ role: string; n: number }>) {
    if (ROLE_SET.has(c.role)) counts[c.role as SourceRole] = c.n;
  }
  return { rows, total, counts };
}
