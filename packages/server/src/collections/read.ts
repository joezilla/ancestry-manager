/**
 * Collections and people on sources — reading, for the web app and the MCP
 * read tools (list_collections, get_collection, get_source_people).
 */
import {
  collectionSources,
  getCollectionRow,
  getEntityRow,
  listCollectionTree,
  personDocuments,
  readEntity,
  SOURCE_ROLES,
  sourceCollections,
  sourceDocumentDate,
  sourcePeopleRows,
  type CollectionSourceRow,
  type CollectionTreeRow,
  type PersonDocumentRow,
  type SourceRole,
} from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';

type Rec = Record<string, unknown>;
const U = '[0-9A-HJKMNP-TV-Z]{26}';
export const COLLECTION_ID_RE = new RegExp(`^CL-${U}$`);
export const SOURCE_ID_RE = new RegExp(`^S-${U}$`);
export const PERSON_ID_RE = new RegExp(`^P-${U}$`);
const ROLE_SET = new Set<string>(SOURCE_ROLES);

export interface CollectionSummary {
  id: string;
  parent_id: string | null;
  title: string;
  source_count: number;
  sub_collection_count: number;
}

function summaries(rows: CollectionTreeRow[]): CollectionSummary[] {
  const kids = new Map<string, number>();
  for (const r of rows) if (r.parent_id) kids.set(r.parent_id, (kids.get(r.parent_id) ?? 0) + 1);
  return rows.map((r) => ({ id: r.collection_id, parent_id: r.parent_id, title: r.title, source_count: r.source_count, sub_collection_count: kids.get(r.collection_id) ?? 0 }));
}

/** Every collection, flat (parent_id gives the nesting). */
export function listCollections(ctx: ServerContext): { collections: CollectionSummary[] } {
  return { collections: summaries(listCollectionTree(ctx.index)) };
}

export interface CollectionFilter {
  person_id?: string;
  role?: SourceRole;
  year?: number;
  include_subcollections?: boolean;
  limit?: number;
  offset?: number;
}

/** Parse filter values from a query string or MCP args; a string is an error message. */
export function parseCollectionFilter(q: Rec): CollectionFilter | string {
  const out: CollectionFilter = {};
  if (q.person_id !== undefined && q.person_id !== '') {
    if (typeof q.person_id !== 'string' || !PERSON_ID_RE.test(q.person_id)) return 'person_id must be P-<ULID>';
    out.person_id = q.person_id;
  }
  if (q.role !== undefined && q.role !== '') {
    if (typeof q.role !== 'string' || !ROLE_SET.has(q.role)) return `role must be one of ${SOURCE_ROLES.join(', ')}`;
    out.role = q.role as SourceRole;
  }
  const int = (k: string, min: number, max: number): number | string | undefined => {
    const v = q[k];
    if (v === undefined || v === '') return undefined;
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isInteger(n) || n < min || n > max) return `${k} must be a whole number from ${min} to ${max}`;
    return n;
  };
  for (const [k, min, max] of [['year', 1, 9999], ['limit', 1, 1000], ['offset', 0, 1_000_000]] as const) {
    const n = int(k, min, max);
    if (typeof n === 'string') return n;
    if (n !== undefined) out[k] = n;
  }
  const inc = q.include_subcollections;
  if (inc !== undefined && inc !== '') {
    if (inc === true || inc === 'true' || inc === '1') out.include_subcollections = true;
    else if (inc === false || inc === 'false' || inc === '0') out.include_subcollections = false;
    else return 'include_subcollections must be true or false';
  }
  return out;
}

export interface CollectionSourceItem {
  id: string;
  title: string | null;
  source_type: string | null;
  /** The document date for display ('1923-04-12', 'circa 1898'), or null when undated. */
  date: string | null;
  year: number | null;
  people: Array<{ person_id: string; role: SourceRole; display_name: string | null }>;
}

function items(ctx: ServerContext, rows: CollectionSourceRow[]): CollectionSourceItem[] {
  return rows.map((r) => ({
    id: r.source_id,
    title: r.title,
    source_type: r.source_type,
    date: r.date_display,
    year: r.year,
    people: sourcePeopleRows(ctx.index, r.source_id),
  }));
}

/** One collection: details, breadcrumb, sub-collections, and its sources by document date. */
export async function getCollection(ctx: ServerContext, id: string, f: CollectionFilter = {}) {
  const row = getCollectionRow(ctx.index, id);
  if (!row) return null;
  let description = '';
  let visibility = 'private';
  try {
    const e = await readEntity(ctx.dataRepoRoot, 'collection', id);
    description = e.body.trim();
    visibility = String((e.frontmatter as Rec).visibility ?? 'private');
  } catch {
    // index row without a file: show what the index knows
  }
  const all = listCollectionTree(ctx.index);
  const byId = new Map(all.map((c) => [c.collection_id, c]));
  const breadcrumb: Array<{ id: string; title: string }> = [];
  for (let cur = row.parent_id, guard = 0; cur && guard < 100; guard++) {
    const p = byId.get(cur);
    if (!p) break;
    breadcrumb.unshift({ id: p.collection_id, title: p.title });
    cur = p.parent_id;
  }
  const res = collectionSources(ctx.index, id, f);
  return {
    collection: { id, title: row.title, description, parent_id: row.parent_id, visibility, source_count: row.source_count },
    breadcrumb,
    sub_collections: summaries(all).filter((c) => c.parent_id === id),
    sources: items(ctx, res.rows),
    total: res.total,
    filters: { people: res.people, years: res.years, undated: res.undated },
  };
}

/** A source's people by role, its document date, and the collections it is in. */
export async function getSourcePeople(ctx: ServerContext, sourceId: string) {
  const row = getEntityRow(ctx.index, sourceId);
  if (!row || row.type !== 'source') return null;
  let documentDate: unknown = null;
  let date: string | null = null;
  try {
    const fm = (await readEntity(ctx.dataRepoRoot, 'source', sourceId)).frontmatter as Rec;
    documentDate = fm.document_date ?? null;
    date = sourceDocumentDate(fm)?.display ?? null;
  } catch {
    // fall back to the index only
  }
  return {
    source_id: sourceId,
    title: row.display_name ?? null,
    document_date: documentDate,
    date,
    people: sourcePeopleRows(ctx.index, sourceId),
    collections: sourceCollections(ctx.index, sourceId).map((c) => ({ id: c.collection_id, title: c.title })),
  };
}

/** The sources a person wrote, received or is mentioned in. */
export function getPersonDocuments(ctx: ServerContext, personId: string, f: { role?: SourceRole; limit?: number; offset?: number } = {}) {
  const res = personDocuments(ctx.index, personId, f);
  return {
    person_id: personId,
    total: res.total,
    counts: res.counts,
    documents: res.rows.map((r: PersonDocumentRow) => ({ id: r.source_id, title: r.title, source_type: r.source_type, roles: r.roles, date: r.date_display })),
  };
}

/** Sources redesign — one source in the library: what the Sources page lists, filters and counts by. */
export interface LibrarySource {
  id: string;
  title: string | null;
  source_type: string | null;
  /** The document date for display, or null when undated. */
  date: string | null;
  year: number | null;
  /** 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD'; sorts as text. */
  sort_key: string | null;
  people: Array<{ person_id: string; role: SourceRole; name: string | null }>;
  /** Has at least one attached file (a scan, a PDF). */
  scan: boolean;
  /** At least one attached file has a transcription. */
  transcribed: boolean;
  /** The start of the first transcription, as plain text (about 200 characters). */
  excerpt: string | null;
}

export interface LibraryCollection extends CollectionSummary {
  description: string;
}

/** Markdown to one line of plain text, cut at about `max` characters on a word. */
export function plainExcerpt(md: string, max = 200): string | null {
  const text = md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`~|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:–-]+$/, '')}…`;
}

/**
 * Every collection (with its description) and every source in one, plus each
 * collection's own source ids. The Sources page lists, filters and counts on
 * this (period, people, kind, files, needs work) without a request per filter.
 */
export async function sourceLibrary(ctx: ServerContext): Promise<{ collections: LibraryCollection[]; sources: LibrarySource[]; collection_items: Record<string, string[]> }> {
  const db = ctx.index.db;
  const collections = await Promise.all(
    summaries(listCollectionTree(ctx.index)).map(async (c) => {
      let description = '';
      try {
        description = (await readEntity(ctx.dataRepoRoot, 'collection', c.id)).body.trim();
      } catch {
        // index row without a file
      }
      return { ...c, description };
    }),
  );
  const collection_items: Record<string, string[]> = {};
  for (const r of db.prepare('SELECT collection_id, source_id FROM collection_sources ORDER BY collection_id, source_id').all() as Array<{ collection_id: string; source_id: string }>) {
    (collection_items[r.collection_id] ??= []).push(r.source_id);
  }
  const rows = db
    .prepare(
      `SELECT e.id, e.display_name AS title, e.source_type, d.display AS date, d.year, d.sort_key
       FROM entities e JOIN (SELECT DISTINCT source_id FROM collection_sources) m ON m.source_id = e.id
       LEFT JOIN source_dates d ON d.source_id = e.id
       WHERE e.type = 'source'
       ORDER BY (d.sort_key IS NULL), d.sort_key, e.display_name COLLATE NOCASE, e.id`,
    )
    .all() as Array<{ id: string; title: string | null; source_type: string | null; date: string | null; year: number | null; sort_key: string | null }>;
  const people = new Map<string, LibrarySource['people']>();
  for (const p of db
    .prepare(
      `SELECT sp.source_id, sp.person_id, sp.role, pe.display_name AS name
       FROM source_people sp JOIN (SELECT DISTINCT source_id FROM collection_sources) m ON m.source_id = sp.source_id
       LEFT JOIN entities pe ON pe.id = sp.person_id
       ORDER BY sp.source_id, CASE sp.role WHEN 'writer' THEN 0 WHEN 'recipient' THEN 1 ELSE 2 END, pe.display_name`,
    )
    .all() as Array<{ source_id: string; person_id: string; role: SourceRole; name: string | null }>) {
    const list = people.get(p.source_id) ?? [];
    list.push({ person_id: p.person_id, role: p.role, name: p.name });
    people.set(p.source_id, list);
  }
  // Attached files and their transcriptions (an attachment's body is its transcription).
  const files = new Map<string, { scan: boolean; text: string | null }>();
  for (const a of db
    .prepare(
      `SELECT r.entity_id AS source_id, f.body
       FROM entity_attachment_refs r JOIN (SELECT DISTINCT source_id FROM collection_sources) m ON m.source_id = r.entity_id
       LEFT JOIN entity_fts f ON f.id = r.attachment_id
       ORDER BY r.entity_id, CASE r.role WHEN 'primary_scan' THEN 0 ELSE 1 END, r.attachment_id`,
    )
    .all() as Array<{ source_id: string; body: string | null }>) {
    const cur = files.get(a.source_id) ?? { scan: true, text: null };
    if (!cur.text && a.body && a.body.trim()) cur.text = a.body;
    files.set(a.source_id, cur);
  }
  return {
    collections,
    sources: rows.map((r) => {
      const f = files.get(r.id);
      return {
        id: r.id,
        title: r.title,
        source_type: r.source_type,
        date: r.date,
        year: r.year,
        sort_key: r.sort_key,
        people: people.get(r.id) ?? [],
        scan: !!f,
        transcribed: !!f?.text,
        excerpt: f?.text ? plainExcerpt(f.text) : null,
      };
    }),
    collection_items,
  };
}
