import { apiDelete, apiGet, apiPost, type ApiResult } from './client';
import { HUMAN_UI_PROVENANCE_HEADERS } from './entities';
import { newRequestId } from './types';

/**
 * Collections of sources and the people on a source by role. Writes from the
 * web app use `direct_execute`, so your own edits apply at once (agents'
 * proposals still go through review).
 */

export type SourceRole = 'writer' | 'recipient' | 'mentioned';
export const SOURCE_ROLES: readonly SourceRole[] = ['writer', 'recipient', 'mentioned'];
export const ROLE_LABEL: Record<SourceRole, string> = { writer: 'Writer', recipient: 'Recipient', mentioned: 'Mentioned' };

export interface CollectionNode {
  id: string;
  parent_id: string | null;
  title: string;
  source_count: number;
  sub_collection_count: number;
}

export interface SourcePerson {
  person_id: string;
  role: SourceRole;
  display_name: string | null;
}

export interface CollectionSource {
  id: string;
  title: string | null;
  source_type: string | null;
  /** The document date for display, or null when undated. */
  date: string | null;
  year: number | null;
  people: SourcePerson[];
}

export interface CollectionDetail {
  collection: { id: string; title: string; description: string; parent_id: string | null; visibility: string; source_count: number };
  breadcrumb: Array<{ id: string; title: string }>;
  sub_collections: CollectionNode[];
  sources: CollectionSource[];
  total: number;
  filters: {
    people: Array<{ person_id: string; display_name: string | null; count: number }>;
    years: Array<{ year: number; count: number }>;
    undated: number;
  };
}

export interface CollectionFilter {
  person_id?: string;
  role?: SourceRole;
  year?: number;
  include_subcollections?: boolean;
  limit?: number;
  offset?: number;
}

export interface SourcePeopleDetail {
  source_id: string;
  title: string | null;
  document_date: unknown;
  date: string | null;
  people: SourcePerson[];
  collections: Array<{ id: string; title: string }>;
}

export interface PersonDocuments {
  person_id: string;
  total: number;
  counts: Record<SourceRole, number>;
  documents: Array<{ id: string; title: string | null; source_type: string | null; roles: SourceRole[]; date: string | null }>;
}

type Opts = { signal?: AbortSignal };

export const listCollections = (opts?: Opts): Promise<ApiResult<{ collections: CollectionNode[] }>> => apiGet('/api/collections', opts);

export function getCollection(id: string, filter: CollectionFilter = {}, opts?: Opts): Promise<ApiResult<CollectionDetail>> {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) if (v !== undefined && v !== false && v !== '') p.set(k, String(v));
  const q = p.toString();
  return apiGet(`/api/collections/${encodeURIComponent(id)}${q ? `?${q}` : ''}`, opts);
}

export const getSourcePeople = (sourceId: string, opts?: Opts): Promise<ApiResult<SourcePeopleDetail>> =>
  apiGet(`/api/source_people/${encodeURIComponent(sourceId)}`, opts);

export const getPersonDocuments = (personId: string, role?: SourceRole, opts?: Opts): Promise<ApiResult<PersonDocuments>> =>
  apiGet(`/api/person_documents/${encodeURIComponent(personId)}${role ? `?role=${role}` : ''}`, opts);

export interface CollectionWriteResult {
  status: 'applied' | 'unchanged' | 'exists';
  detail?: string;
  collection_id?: string;
}

function direct<T extends object>(op: string, body: T): Promise<ApiResult<CollectionWriteResult>> {
  return apiPost(`/api/${op}`, { ...body, direct_execute: true }, { headers: HUMAN_UI_PROVENANCE_HEADERS, request_id: newRequestId() });
}

export const createCollection = (a: { title: string; description?: string; parent_id?: string; sources?: string[] }) => direct('create_collection', a);
export const updateCollection = (a: { collection_id: string; title?: string; description?: string; parent_id?: string | null }) => direct('update_collection', a);
export const updateCollectionItems = (a: {
  collection_id: string;
  add_sources?: string[];
  remove_sources?: string[];
  add_subcollections?: string[];
  remove_subcollections?: string[];
}) => direct('update_collection_items', a);
export const updateSourcePeople = (a: {
  source_id: string;
  add?: Array<{ person_id: string; role: SourceRole }>;
  remove?: Array<{ person_id: string; role: SourceRole }>;
  set?: Array<{ person_id: string; role: SourceRole }>;
}) => direct('update_source_people', a);

/** Set (or clear, with null) when a source was written — your own edit, applied at once. */
export const setDocumentDate = (sourceId: string, documentDate: unknown) =>
  direct('update_source_metadata', { source_id: sourceId, frontmatter: { document_date: documentDate } });

/** Delete a collection: its sub-collections move up a level; its sources are never deleted. */
export const deleteCollection = (collectionId: string) => apiDelete<{ deleted: string }>(`/api/collections/${encodeURIComponent(collectionId)}`);

/** Sources redesign — one source in the library (GET /api/collections/library). */
export interface LibrarySource {
  id: string;
  title: string | null;
  source_type: string | null;
  date: string | null;
  year: number | null;
  sort_key: string | null;
  people: Array<{ person_id: string; role: SourceRole; name: string | null }>;
  /** Has an attached file (a scan, a PDF). */
  scan: boolean;
  /** An attached file has a transcription. */
  transcribed: boolean;
  /** The start of the first transcription, as plain text. */
  excerpt: string | null;
}

export interface LibraryCollection extends CollectionNode {
  description: string;
}

export interface SourceLibrary {
  collections: LibraryCollection[];
  sources: LibrarySource[];
  /** Each collection's own source ids (not those of the collections inside it). */
  collection_items: Record<string, string[]>;
}

/** Under ['collections'], so every collection write refreshes it. */
export const sourceLibraryKey = ['collections', '_library'] as const;

export const getSourceLibrary = (opts?: Opts): Promise<ApiResult<SourceLibrary>> => apiGet('/api/collections/library', opts);
