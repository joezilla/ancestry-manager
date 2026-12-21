import { apiGet, type ApiOptions, type ApiResult } from './client';

/**
 * Story 8.1 — typed wrapper for `GET /api/search`.
 *
 * Mirrors the core/index-db/search.ts return shape verbatim — `displayName`
 * is camelCase on the wire (pre-snake_case-discipline; see Dev Notes /
 * Completion Notes for the rationale). If/when the wire shape is normalized
 * to snake_case, this file becomes a one-line rename plus the core wrapper.
 */

export interface SearchHit {
  id: string;
  type: 'person' | 'source' | 'artifact' | 'place' | 'event' | 'smart_group' | 'attachment' | 'album' | 'photo' | 'todo' | (string & {});
  displayName: string | null;
  /** For a document (attachment) hit: the record it is attached to, where the result opens. */
  parent?: { id: string; type: string | null; displayName: string | null };
  /** FTS5 snippet around the matched text; contains `<mark>…</mark>` highlights. */
  snippet: string;
  /** FTS5 relevance score; lower = more relevant by default ranking. */
  rank: number;
}

/**
 * Story 14.6 — single AttachmentHit enriched with parent-entity attribution
 * and Attachment-entity metadata. Returned only when the search request
 * carries `include_attachments=true` (opt-in; Epic 8 back-compat default).
 */
export interface AttachmentHitWithParent {
  attachment_id: string;
  page_number: number;
  /** FTS5 snippet with `<mark>` highlights (~16 tokens of context). */
  snippet: string;
  rank: number;
  sha256_of_content: string;
  /** May be empty when the attachment is unbound to any entity. */
  parents: Array<{
    entity_id: string;
    entity_type: 'person' | 'source' | 'artifact' | 'place' | 'event' | 'smart_group' | 'attachment' | null;
    display_name: string | null;
    role: string | null;
  }>;
  /** From Attachment.frontmatter.original_filename. */
  attachment_filename?: string;
  /** From Attachment.frontmatter.kind. */
  attachment_kind?: 'img' | 'doc' | 'audio' | 'video' | 'text' | 'gedcom' | 'bin';
  /** From Attachment.frontmatter.mime. */
  attachment_mime?: string;
  /** From Attachment.frontmatter.page_count (PDFs only). */
  page_count?: number;
}

export interface SearchHitsResponse {
  hits: SearchHit[];
  /**
   * Story 14.6 — present only when the request set `include_attachments=true`.
   * When the toggle is off, the field is omitted entirely (Epic 8 back-compat).
   */
  attachmentHits?: AttachmentHitWithParent[];
}

export interface SearchArgs {
  text: string;
  limit?: number | undefined;
  /** Story 14.6 — opt-in toggle for attachment-content matches. */
  include_attachments?: boolean | undefined;
}

/**
 * Fire one search request. `opts.signal` is plumbed through to `apiGet` so
 * TanStack Query's stale-query cancellation (Story 8.1 AC11) actually aborts
 * the underlying `fetch`.
 */
export function searchEntities(
  args: SearchArgs,
  opts?: ApiOptions,
): Promise<ApiResult<SearchHitsResponse>> {
  const params = new URLSearchParams({ text: args.text });
  if (args.limit !== undefined) params.set('limit', String(args.limit));
  if (args.include_attachments === true) params.set('include_attachments', 'true');
  return apiGet<SearchHitsResponse>(`/api/search?${params.toString()}`, opts);
}
