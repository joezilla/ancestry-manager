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
