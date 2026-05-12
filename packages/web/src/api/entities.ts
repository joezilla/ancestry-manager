import { apiGet, apiPost, type ApiResult } from './client';
import type { RequestId } from './types';
import type {
  BacklinksResponse,
  PersonResponse,
  QueryResponse,
  Region,
  SourceResponse,
} from '../features/person/types';

/**
 * Typed wrappers around the generic `apiGet` for known HTTP endpoints.
 * Per architecture.md > Project Structure (line ~1351), this is the intended
 * home for endpoint-specific shapes. Components and hooks call these instead
 * of constructing URLs themselves — keeps URL drift contained.
 */

export interface GetPeopleListArgs {
  limit?: number;
  offset?: number;
  order_by?: 'display_name_asc' | 'display_name_desc' | 'updated_desc' | 'updated_asc';
}

/**
 * Story 2.7 — Recent edits across all entity types, ordered by `updated DESC`.
 * Uses the same `/api/query` endpoint as `getPeopleList` but without a type
 * filter and with `updated_desc` ordering.
 */
export function getRecentEdits(limit = 20): Promise<ApiResult<QueryResponse>> {
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  params.set('order_by', 'updated_desc');
  return apiGet<QueryResponse>(`/api/query?${params.toString()}`);
}

/**
 * Story 3.1 — Paginated Sources list (type='source', default created_desc).
 *
 * Mirrors {@link getPeopleList} but defaults the sort to `created_desc` per
 * AC1: Sources stay sorted by when they were first added regardless of later
 * edits. The RecentEdits dashboard uses `updated_desc` for a different
 * concept (most-recently-touched).
 */
export interface GetSourcesListArgs {
  limit?: number;
  offset?: number;
  order_by?: 'created_desc' | 'created_asc' | 'updated_desc' | 'updated_asc';
}

export function getSourcesList(args: GetSourcesListArgs = {}): Promise<ApiResult<QueryResponse>> {
  const params = new URLSearchParams();
  params.set('type', 'source');
  if (args.limit !== undefined) params.set('limit', String(args.limit));
  if (args.offset !== undefined) params.set('offset', String(args.offset));
  params.set('order_by', args.order_by ?? 'created_desc');
  return apiGet<QueryResponse>(`/api/query?${params.toString()}`);
}

/**
 * Story 3.1 — URL builder for the binary attachment endpoint.
 *
 * Returns the `<img src>` URL for a Source's `image_local_path`. NOT a fetch
 * — the browser's `<img>` makes the request natively, which preserves
 * progressive decoding, range requests, and caching. The SPA never reads the
 * bytes itself.
 *
 * Story 3.1 review patch P6: use `encodeURIComponent` directly rather than
 * `URLSearchParams`. The latter encodes spaces as `+` and leaves literal `+`
 * unencoded; Fastify's qs parser decodes `+` back to space, so a filename
 * containing a real `+` round-trips as a space (silent 404). Manual
 * percent-encoding keeps spaces as `%20` and `+` as `%2B` — both round-trip
 * to the actual filesystem path.
 */
export function getAttachmentUrl(path: string): string {
  return `/api/attachment?path=${encodeURIComponent(path)}`;
}

export function getPeopleList(args: GetPeopleListArgs = {}): Promise<ApiResult<QueryResponse>> {
  const params = new URLSearchParams();
  params.set('type', 'person');
  if (args.limit !== undefined) params.set('limit', String(args.limit));
  if (args.offset !== undefined) params.set('offset', String(args.offset));
  params.set('order_by', args.order_by ?? 'display_name_asc');
  return apiGet<QueryResponse>(`/api/query?${params.toString()}`);
}

export function getPersonById(id: string): Promise<ApiResult<PersonResponse>> {
  const params = new URLSearchParams({ id });
  return apiGet<PersonResponse>(`/api/get_entity?${params.toString()}`);
}

/**
 * Fetch a Source by ID. Story 2.5: used to resolve `Conclusion.evidence_refs`
 * (composite `S-...#EV-...`) into the parent Source's frontmatter.evidence
 * array, where the actual Evidence rows live (architecturally embedded).
 */
export function getSourceById(id: string): Promise<ApiResult<SourceResponse>> {
  const params = new URLSearchParams({ id });
  return apiGet<SourceResponse>(`/api/get_entity?${params.toString()}`);
}

export function getBacklinks(id: string): Promise<ApiResult<BacklinksResponse>> {
  const params = new URLSearchParams({ id });
  return apiGet<BacklinksResponse>(`/api/get_backlinks?${params.toString()}`);
}

/**
 * Story 2.6 — "human-shaped" agent provenance for SPA-initiated writes.
 * The operations layer requires agent provenance (model/version/template);
 * for human edits we send a stable, semantically-honest identifier that
 * round-trips as the proposer in staged-write metadata.
 *
 * Future Epic 7 story refactors the operations layer to natively
 * distinguish human vs agent provenance; until then this is the v0.5
 * contract.
 */
export const HUMAN_UI_PROVENANCE_HEADERS: Record<string, string> = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-reasoning-edit-v1',
};

export interface UpdateConclusionArgs {
  entity_id: string;
  conclusion_id: string;
  reasoning: string;
}

export interface StagedWriteResponse {
  request_id: string;
  status: string;
}

/**
 * Update a Person Conclusion's reasoning. Story 2.6 — first SPA write path.
 * The write is STAGED (FR60); the human must approve via approve_staged_write.
 *
 * `requestId` (Story 2.6 review patch P11): caller-provided ULID so a
 * double-click or retry doesn't fire two distinct staged writes. Server's
 * `processed_requests` dedupe table (Top-10 Rule 8) treats same-id retries
 * as idempotent.
 */
export function updateConclusion(
  args: UpdateConclusionArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<UpdateConclusionArgs, StagedWriteResponse>(
    '/api/update_conclusion',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

/**
 * Story 2.6 review patch P15: split approve and reject arg types. The shapes
 * are identical today but separating them prevents silent drift if a future
 * story adds e.g. `reject_reason_code` to the reject path.
 *
 * Story 3.2 review D2: `approval_request_id` / `rejection_request_id` are
 * optional client-supplied ULIDs for retry-after-disconnect idempotency. The
 * server's `processed_requests` table dedupes on this id so a re-click after
 * a transport drop returns the original result instead of a terminal-state
 * error. Server mints a fresh ULID if omitted (back-compat with v0.5 callers).
 */
export interface ApproveStagedWriteArgs {
  staged_request_id: string;
  human_reasoning: string;
  approval_request_id?: string;
}

export interface RejectStagedWriteArgs {
  staged_request_id: string;
  human_reasoning: string;
  rejection_request_id?: string;
}

export interface UpdateSourceRegionsArgs {
  entity_id: string; // S-<ULID>
  regions: Region[];
}

/**
 * Story 3.2 — replace a Source's regions[] array atomically.
 *
 * Caller is responsible for a stable `requestId` per debounce window so
 * rapid Annotorious edits coalesce into one staged write via the server's
 * `processed_requests` idempotency table (Top-10 Rule 8). The SPA mints a
 * fresh ULID on each new debounce window; mid-window retries reuse it.
 */
export function updateSourceRegions(
  args: UpdateSourceRegionsArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<UpdateSourceRegionsArgs, StagedWriteResponse>(
    '/api/update_source_regions',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

export function approveStagedWrite(
  args: ApproveStagedWriteArgs,
): Promise<ApiResult<{ request_id: string; status: string }>> {
  return apiPost<ApproveStagedWriteArgs, { request_id: string; status: string }>(
    '/api/approve_staged_write',
    args,
  );
}

export function rejectStagedWrite(
  args: RejectStagedWriteArgs,
): Promise<ApiResult<{ request_id: string; status: string }>> {
  return apiPost<RejectStagedWriteArgs, { request_id: string; status: string }>(
    '/api/reject_staged_write',
    args,
  );
}
