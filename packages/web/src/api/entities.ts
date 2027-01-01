import { apiGet, apiGetText, apiPost, type ApiResult } from './client';
import type { RequestId } from './types';
import type { BacklinksResponse } from '../features/backlinks/types';
import type {
  ArtifactResponse,
  PersonResponse,
  PlaceResponse,
  QueryResponse,
  Region,
  SourceResponse,
  RelationPedigree,
} from '../features/person/types';
import { withBranchParam } from '../branch/branch-store';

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
 * Story 3.1 — URL builder for the PATH-based binary endpoint.
 *
 * Story 26.4b: use this only for legacy files that are not Attachment
 * records — a Source's `image_local_path`, a person's filename
 * `portrait_attachment_id`, an artifact's legacy filename `attachment_id`.
 * Anything with an Attachment id goes through `attachmentFileUrl` (id-based,
 * works for blob records, which have no path). NOT a fetch — the browser's
 * `<img>` makes the request natively (progressive decoding and caching; no
 * Range support on either route until Story 26.5).
 *
 * Story 3.1 review patch P6: use `encodeURIComponent` directly rather than
 * `URLSearchParams`. The latter encodes spaces as `+` and leaves literal `+`
 * unencoded; Fastify's qs parser decodes `+` back to space, so a filename
 * containing a real `+` round-trips as a space (silent 404). Manual
 * percent-encoding keeps spaces as `%20` and `+` as `%2B` — both round-trip
 * to the actual filesystem path.
 */
export function getAttachmentUrl(path: string): string {
  return withBranchParam(`/api/attachment?path=${encodeURIComponent(path)}`);
}

/** First-page PNG of a PDF Attachment (`kind: doc`), rendered and saved by the server. */
export function getAttachmentThumbnailUrl(attachmentId: string): string {
  return withBranchParam(`/api/attachment_thumbnail/${encodeURIComponent(attachmentId)}`);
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

/**
 * Story 14.2 — URL builder for the ID-based serve route. Returns the URL
 * `<audio>` / `<video>` / `<TranscriptViewer>` use as their `src` /
 * fetch target. Pure URL builder (no fetch).
 */
export function getServeAttachmentUrl(id: string): string {
  return withBranchParam(`/api/serve_attachment/${encodeURIComponent(id)}`);
}

/**
 * Story 26.4b — the one rule for an attachment's bytes URL: by Attachment id
 * whenever one is known (every record: v1, git or blob), else by path for the
 * legacy files that are not records. Returns null when neither is known.
 */
export function attachmentFileUrl(ref: { attachment_id: string; legacy_path?: string | null | undefined }): string;
export function attachmentFileUrl(ref: { attachment_id?: string | null | undefined; legacy_path?: string | null | undefined }): string | null;
export function attachmentFileUrl(ref: { attachment_id?: string | null | undefined; legacy_path?: string | null | undefined }): string | null {
  if (ref.attachment_id) return getServeAttachmentUrl(ref.attachment_id);
  if (ref.legacy_path) return getAttachmentUrl(ref.legacy_path);
  return null;
}

/**
 * Story 14.2 — Fetch an Attachment's bytes as a string. Used by
 * `<TranscriptViewer>` for kind === 'text'. Caller should not use this
 * for binary kinds; the `await response.text()` decode would corrupt.
 *
 * `signal` (AbortSignal) is forwarded to `fetch` so TanStack Query's
 * abort-on-unmount fires correctly. Non-2xx responses throw an Error
 * carrying the status — TanStack's `error` state surfaces it.
 */
export async function getAttachmentTextContent(
  id: string,
  opts?: { signal?: AbortSignal },
): Promise<string> {
  return apiGetText(getServeAttachmentUrl(id), opts);
}

/**
 * Story 14.1 — Fetch an Attachment entity (AT-<ULID>) for in-app rendering.
 * The server route `/api/get_entity` is type-agnostic — it dispatches on the
 * ID prefix via `entityTypeFromId`, so no `type` query param is needed.
 *
 * Accepts an optional `signal` (review patch P5) so callers (notably
 * TanStack `useQuery`'s `queryFn: ({signal}) => …`) can abort in-flight
 * fetches on unmount.
 *
 * The Attachment entity carries `local_path`, `kind`, `mime`, `size_bytes`,
 * etc. — the data `<PDFViewer>`, `<AttachmentSlot>` and future Story 14.2
 * audio/video/transcript renderers need to dispatch on.
 */
export function getAttachmentEntity(
  id: string,
  opts?: { signal?: AbortSignal },
): Promise<ApiResult<import('../features/attachments/types').AttachmentResponse>> {
  const params = new URLSearchParams({ id });
  return apiGet<import('../features/attachments/types').AttachmentResponse>(
    `/api/get_entity?${params.toString()}`,
    opts,
  );
}

export function getBacklinks(id: string): Promise<ApiResult<BacklinksResponse>> {
  const params = new URLSearchParams({ id });
  return apiGet<BacklinksResponse>(`/api/get_backlinks?${params.toString()}`);
}

// ── Story 7.3: review queue list ────────────────────────────────────────

export interface ListStagedWritesArgs {
  status?: Array<'proposed' | 'approved' | 'rejected'> | undefined;
  batch_id?: string | undefined;
  target_entity?: string | undefined;
  proposed_by_agent?: string | undefined;
  entity_type?: 'person' | 'source' | 'artifact' | 'place' | 'event' | undefined;
  surety?: 'negligible' | 'low' | 'medium' | 'high' | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export interface StagedWriteRowDto {
  request_id: string;
  batch_id: string;
  status: 'proposed' | 'approved' | 'rejected';
  proposed_by_agent: string;
  proposed_at: string;
  target_entity: string | null;
  /** Story 32.4: the target's name, when it is in the archive. */
  target_name?: string | null;
  operation: string;
  file_path: string;
  surety: string | null;
}

export interface ListStagedWritesResponse {
  rows: StagedWriteRowDto[];
  total: number;
}

/**
 * Story 7.3 — fetch the review queue list. Translates the SPA's camelCase
 * args to the HTTP boundary's snake_case via URLSearchParams. Status array
 * is comma-joined per the server's existing convention.
 */
// ── Story 7.4: single staged-write detail fetch ────────────────────────

/**
 * Story 7.4 — full-detail shape for one staged write. Mirrors the server
 * route `GET /api/get_staged_write` 1:1 (AC2). The `payload` is `unknown`
 * because its shape varies per `operation`; per-op forms in the
 * `<EditApproveDialog>` whitelist narrow it at use sites.
 */
export interface StagedWriteDetailDto {
  request_id: string;
  batch_id: string;
  status: 'proposed' | 'approved' | 'rejected';
  proposed_by: { kind: 'agent'; model: string; version: string; prompt_template_id: string };
  proposed_at: string;
  target_entity: string | null;
  /** Story 32.4: the target's name, when it is in the archive. */
  target_name?: string | null;
  /** Story 32.4: names of the records the target and payload mention, by ID. */
  names?: Record<string, string>;
  operation: string;
  payload: unknown;
  human_decision: 'approve' | 'reject' | null;
  human_reasoning: string | null;
  updated: string;
  /** Story 35.9 — who last changed the file: the proposer, an editor (35.7) or whoever decided; `user` when known. */
  updated_by:
    | { kind: 'human'; user?: string }
    | { kind: 'agent'; model: string; version: string; prompt_template_id: string; user?: string };
  body: string;
  file_path: string;
}

/**
 * Story 7.4 — fetch the full detail for ONE staged write. The list endpoint
 * returns row metadata only; the proposed payload + markdown body live on
 * disk and are surfaced here for the detail page.
 */
export function getStagedWrite(requestId: string): Promise<ApiResult<StagedWriteDetailDto>> {
  const params = new URLSearchParams({ request_id: requestId });
  return apiGet<StagedWriteDetailDto>(`/api/get_staged_write?${params.toString()}`);
}

export function listStagedWrites(
  args: ListStagedWritesArgs,
): Promise<ApiResult<ListStagedWritesResponse>> {
  const params = new URLSearchParams();
  if (args.status !== undefined && args.status.length > 0) {
    params.set('status', args.status.join(','));
  }
  if (args.batch_id !== undefined && args.batch_id.length > 0) {
    params.set('batch_id', args.batch_id);
  }
  if (args.target_entity !== undefined && args.target_entity.length > 0) {
    params.set('target_entity', args.target_entity);
  }
  if (args.proposed_by_agent !== undefined && args.proposed_by_agent.length > 0) {
    params.set('proposed_by_agent', args.proposed_by_agent);
  }
  if (args.entity_type !== undefined) {
    params.set('entity_type', args.entity_type);
  }
  if (args.surety !== undefined) {
    params.set('surety', args.surety);
  }
  if (args.limit !== undefined) {
    params.set('limit', String(args.limit));
  }
  if (args.offset !== undefined) {
    params.set('offset', String(args.offset));
  }
  const qs = params.toString();
  const url = qs.length > 0 ? `/api/list_staged_writes?${qs}` : '/api/list_staged_writes';
  return apiGet<ListStagedWritesResponse>(url);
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
  /**
   * Optional new reasoning text. At least one of `reasoning` / `preferred`
   * must be supplied per Story 12.5 AC12 (the original Story 2.6 contract
   * was reasoning-only; the field is now optional but at-least-one-of is
   * enforced server-side).
   */
  reasoning?: string;
  /**
   * Story 12.5 AC12 — optional preferred toggle. When `true`, the server
   * atomically demotes sibling conclusions on the same `fact` to
   * `preferred: false` in the same write transaction.
   */
  preferred?: boolean;
  /** Story 21.5 — shallow merge into the fact's object value (null removes a key). */
  value_patch?: Record<string, unknown>;
  /** Story 21.5 — media on the fact; replaces the list ([] clears). */
  attachment_ids?: string[];
  /** Story 21.5 — evidence citations; replaces the list. */
  evidence_refs?: string[];
  _batch_id?: string;
}

export interface StagedWriteResponse {
  request_id: string;
  status: string;
  /**
   * Story 6.1 patch D1: stable id of the entity that will be created or
   * updated when this staged write is approved. Surfaced server-side from
   * `op.targetEntity(args)` so the SPA can render an EntityLink immediately
   * — eg. the inbox's staged-Source row.
   *
   * Undefined for write ops that don't have a single entity target
   * (e.g. approve_staged_write).
   */
  target_entity?: string;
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

/** Story 21.7 — delete a Person Conclusion (a fact). */
export interface DeleteConclusionArgs {
  entity_id: string;
  conclusion_id: string;
  reason?: string;
}

/**
 * Delete a Person Conclusion (Story 21.7). STAGED like every write (FR60);
 * approving it removes the fact in one git commit.
 */
export function deleteConclusion(
  args: DeleteConclusionArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<DeleteConclusionArgs, StagedWriteResponse>(
    '/api/delete_conclusion',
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
  /**
   * Story 7.4 — when present, the server merges these fields into the
   * staged payload and writes the merged version to the canonical store.
   * Validated server-side via the operation's existing `parseArgs` (catches
   * invariants like FR44's "AI cannot self-elevate to surety: certain").
   *
   * The dialog includes ONLY user-edited args-compatible fields here;
   * system fields (`created_by`, `source_id`, ...) are preserved on the
   * server side from the original staged payload.
   */
  edit_payload?: Record<string, unknown>;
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

// ── Story 7.5: bulk-approve / bulk-reject ──────────────────────────────

export interface BulkProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  [extension: string]: unknown;
}

export interface BulkApproveStagedWritesArgs {
  staged_request_ids: string[];
  human_reasoning: string;
  bulk_request_id?: string;
}

export interface BulkApprovePerItem {
  staged_request_id: string;
  status: 'approved' | 'failed' | 'skipped_terminal';
  approval_request_id?: string;
  commit_sha?: string;
  problem?: BulkProblemDetails;
}

export interface BulkApproveStagedWritesResponse {
  bulk_request_id: string;
  total: number;
  succeeded: number;
  failed: number;
  skipped_terminal: number;
  chunks: number;
  per_item: BulkApprovePerItem[];
}

export function bulkApproveStagedWrites(
  args: BulkApproveStagedWritesArgs,
): Promise<ApiResult<BulkApproveStagedWritesResponse>> {
  return apiPost<BulkApproveStagedWritesArgs, BulkApproveStagedWritesResponse>(
    '/api/bulk_approve_staged_writes',
    args,
  );
}

export interface BulkRejectStagedWritesArgs {
  staged_request_ids: string[];
  human_reasoning: string;
  bulk_request_id?: string;
}

export interface BulkRejectPerItem {
  staged_request_id: string;
  status: 'rejected' | 'failed' | 'skipped_terminal';
  rejection_request_id?: string;
  commit_sha?: string;
  problem?: BulkProblemDetails;
}

export interface BulkRejectStagedWritesResponse {
  bulk_request_id: string;
  total: number;
  succeeded: number;
  failed: number;
  skipped_terminal: number;
  chunks: number;
  per_item: BulkRejectPerItem[];
}

export function bulkRejectStagedWrites(
  args: BulkRejectStagedWritesArgs,
): Promise<ApiResult<BulkRejectStagedWritesResponse>> {
  return apiPost<BulkRejectStagedWritesArgs, BulkRejectStagedWritesResponse>(
    '/api/bulk_reject_staged_writes',
    args,
  );
}

// ── Story 3.3 — create_evidence (claim attachment, step 1 of two) ────

export type ClaimSurety = 'negligible' | 'low' | 'medium' | 'high';

/**
 * Story 3.3 — create_evidence arguments. The SPA's two-step claim attachment
 * flow mints `evidence_id` client-side via ulid() so the same id can be
 * threaded through the subsequent `update_source_regions` write. The server
 * accepts the supplied id (and validates the EV-<ULID> shape).
 *
 * `surety: 'certain'` is rejected at the server boundary — Conclusion-level
 * certainty is human-only.
 */
export interface CreateEvidenceArgs {
  target_source_id: string;
  statement: string;
  subject_refs?: string[];
  surety?: ClaimSurety;
  reasoning_note?: string;
  evidence_id?: string;
}

export function createEvidence(
  args: CreateEvidenceArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<CreateEvidenceArgs, StagedWriteResponse>(
    '/api/create_evidence',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

// ── Story 3.4 — update_source_metadata ───────────────────────────────

/**
 * Story 3.4 — fields the SPA's metadata editor may patch. Mirrors the
 * server's `EDITABLE_FIELDS` whitelist; keep in sync if either side adds a
 * field.
 */
export type SourceMetadataPatch = {
  title?: string;
  source_type?: string;
  author?: string;
  date_published?: unknown;
  repository?: string;
  tags?: string[];
  external_image_url?: string;
  visibility?: 'private' | 'family_only' | 'public';
  retained_without_transcription?: boolean;
};

export interface UpdateSourceMetadataArgs {
  source_id: string;
  frontmatter: SourceMetadataPatch;
}

export function updateSourceMetadata(
  args: UpdateSourceMetadataArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<UpdateSourceMetadataArgs, StagedWriteResponse>(
    '/api/update_source_metadata',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

// ── Story 5.1 — Place read + write ───────────────────────────────────

export function getPlaceById(id: string): Promise<ApiResult<PlaceResponse>> {
  const params = new URLSearchParams({ id });
  return apiGet<PlaceResponse>(`/api/get_entity?${params.toString()}`);
}

/**
 * Story 5.1 — Place metadata patch. Mirrors `update-place-metadata.ts`'s
 * server-side `EDITABLE_FIELDS`. `names` / `hierarchy` are array-typed in the
 * patch and are REPLACED wholesale at apply-time (form-as-authoritative).
 */
export type PlaceMetadataPatch = {
  display_name?: string;
  names?: unknown[];
  hierarchy?: unknown[];
  coordinates?: {
    latitude: number;
    longitude: number;
    precision_meters?: number;
  };
  tags?: string[];
  visibility?: 'private' | 'family_only' | 'public';
};

export interface UpdatePlaceMetadataArgs {
  place_id: string;
  frontmatter: PlaceMetadataPatch;
}

export function updatePlaceMetadata(
  args: UpdatePlaceMetadataArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<UpdatePlaceMetadataArgs, StagedWriteResponse>(
    '/api/update_place_metadata',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

// ── Story 5.3 — query?slug + mark_disambiguation_relation ────────────

export interface QueryBySlugArgs {
  slug: string;
  type?: 'person' | 'source' | 'artifact' | 'place' | 'event';
}

export function queryBySlug(args: QueryBySlugArgs): Promise<ApiResult<QueryResponse>> {
  const params = new URLSearchParams();
  params.set('slug', args.slug);
  if (args.type !== undefined) params.set('type', args.type);
  return apiGet<QueryResponse>(`/api/query?${params.toString()}`);
}

export interface MarkDisambiguationRelationArgs {
  entity_id_a: string;
  entity_id_b: string;
  relation: 'different' | 'candidate_same';
  reasoning?: string;
}

export function markDisambiguationRelation(
  args: MarkDisambiguationRelationArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<MarkDisambiguationRelationArgs, StagedWriteResponse>(
    '/api/mark_disambiguation_relation',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

// ── Story 4.1 — Artifact read + create + update ──────────────────────

export interface GetArtifactsListArgs {
  limit?: number;
  offset?: number;
  order_by?: 'created_desc' | 'created_asc' | 'updated_desc' | 'updated_asc';
}

export function getArtifactsList(
  args: GetArtifactsListArgs = {},
): Promise<ApiResult<QueryResponse>> {
  const params = new URLSearchParams();
  params.set('type', 'artifact');
  if (args.limit !== undefined) params.set('limit', String(args.limit));
  if (args.offset !== undefined) params.set('offset', String(args.offset));
  params.set('order_by', args.order_by ?? 'created_desc');
  return apiGet<QueryResponse>(`/api/query?${params.toString()}`);
}

export function getArtifactById(id: string): Promise<ApiResult<ArtifactResponse>> {
  const params = new URLSearchParams({ id });
  return apiGet<ArtifactResponse>(`/api/get_entity?${params.toString()}`);
}

export interface CreateArtifactArgs {
  description: string;
  current_custodian_id: string;
  display_name?: string;
  artifact_type?: string;
  tags?: string[];
  visibility?: 'private' | 'family_only' | 'public';
  artifact_id?: string;
}

export function createArtifact(
  args: CreateArtifactArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<CreateArtifactArgs, StagedWriteResponse>(
    '/api/create_artifact',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

export type ArtifactMetadataPatch = {
  display_name?: string;
  description?: string;
  current_custodian_id?: string;
  artifact_type?: string;
  tags?: string[];
  visibility?: 'private' | 'family_only' | 'public';
  condition_notes?: string;
  // Story 4.2 — full-array replace.
  custody_chain?: import('../features/person/types').CustodyChainEntry[];
  // Story 4.3 — full-array replace.
  acquisition_records?: import('../features/person/types').AcquisitionRecord[];
  /** Story 12.7 review patch — primary photo basename under `attachments/img/`. */
  attachment_id?: string;
};

export interface UpdateArtifactMetadataArgs {
  artifact_id: string;
  frontmatter: ArtifactMetadataPatch;
}

export function updateArtifactMetadata(
  args: UpdateArtifactMetadataArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<UpdateArtifactMetadataArgs, StagedWriteResponse>(
    '/api/update_artifact_metadata',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

// ── Story 12.3 — create_note (NotesTab "Add note") ──

export interface CreateNoteArgs {
  target_id: string;
  body: string;
}

/**
 * Story 12.3 — Wrap the existing `create_note` operation (Story 1.x)
 * for the Person profile NotesTab. Staged via MCP boundary — the
 * server's create_note requires AI provenance; the SPA forwards
 * the human-shaped HUMAN_UI_PROVENANCE_HEADERS that round-trip as the
 * proposer (per Story 2.6's `updateConclusion` pattern).
 *
 * The note appears in the Review queue tab until approved; on
 * approval, the entity body is appended with a `## Note (timestamp,
 * provenance)` section per the server's create-note.ts impl.
 */
export function createNote(
  args: CreateNoteArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<CreateNoteArgs, StagedWriteResponse>('/api/create_note', args, {
    headers: HUMAN_UI_PROVENANCE_HEADERS,
    ...(requestId !== undefined ? { request_id: requestId } : {}),
  });
}

// ── Story 6.1: inbox ingest ──

/**
 * Story 6.2 — EXIF metadata extracted server-side at inbox ingest. Shape
 * mirrors the `exif:` sub-object in `source.schema.json`. All fields
 * optional; missing fields are omitted (never zero-padded or guessed).
 */
export interface ExifPayload {
  datetime_original?: string;
  gps_latitude?: number;
  gps_longitude?: number;
  make?: string;
  model?: string;
  iso_speed?: number;
  focal_length_mm?: number;
}

export interface UploadAttachmentResponse {
  // ── Story 13.3 + 13.6 primary fields ──
  /** Fresh AT-<ULID> minted by the upload route. */
  attachment_id: string;
  /** Hex SHA-256 of the full file content. */
  sha256: string;
  /** Detected AttachmentKind classification. */
  kind: 'img' | 'doc' | 'audio' | 'video' | 'text' | 'gedcom' | 'bin';
  /** Detected MIME (post-parameter-strip). */
  mime: string;
  /** Bytes actually written to disk. */
  size_bytes: number;
  /** Story 26.4 — `blob` (in the blob store, no `local_path`) or `git` (file under attachments/). */
  storage?: 'blob' | 'git' | undefined;
  /** Relative path under data-repo root (git uploads only). */
  local_path?: string | undefined;
  /** Sanitized filename (basename only). */
  original_filename: string;
  /** Story 13.6 — batch_id (caller-supplied or server-minted). Always populated. */
  batch_id: string;
  /** Soft warnings (e.g., size above practical_max). */
  warnings?: readonly string[];

  // ── Back-compat fields (Story 6.x consumers) ──
  /** Set ONLY when `kind === 'img'`; omitted for non-image uploads. */
  image_local_path?: string;
  /** @deprecated — alias of `size_bytes`. */
  bytes_written: number;
  /** @deprecated — alias of `mime` (detected, not declared). */
  content_type: string;
  suggested_create_source_request_id: string;
  /** Story 6.2 — server-extracted EXIF; absent when the file carries none. */
  exif?: ExifPayload;
}

/**
 * Story 6.1 / 13.3 / 13.6 — Upload one binary file. Multipart POST.
 *
 * Story 13.6: optional `batchId` is sent as the `_batch_id` form field
 * BEFORE the file part (busboy stalls on undrained file streams; the
 * server's parts() iterator requires field-before-file ordering).
 *
 * Optional `signal` (AbortSignal) is threaded into `apiPost` so the modal
 * can cancel an in-flight upload when the user closes the dialog (closes
 * the Story 12.7 deferred-work "AbortController on uploadAttachment" item).
 *
 * Story 13.4 + 13.5 still see this call as NOT a staged write — the
 * binary lives in `attachments/<kind>/` outside the staging pipeline.
 */
export function uploadAttachment(
  file: File,
  requestId?: RequestId,
  batchId?: string,
  signal?: AbortSignal,
): Promise<ApiResult<UploadAttachmentResponse>> {
  const form = new FormData();
  // Story 13.6 — field FIRST so the parts() iterator captures it before
  // hitting the file part (which it breaks on).
  if (batchId !== undefined) form.append('_batch_id', batchId);
  // Field name must be `file` to match the server's accessor.
  form.append('file', file, file.name);
  return apiPost<FormData, UploadAttachmentResponse>('/api/upload_attachment', form, {
    ...(requestId !== undefined ? { request_id: requestId } : {}),
    ...(signal !== undefined ? { signal } : {}),
  });
}

// ──────────────────────────────────────────────────────────────────────
// Story 13.4 — `create_attachment` staged write (binary → entity)
// Story 13.5 — `attach_to_entity` staged write (binds Attachment to parent)
// ──────────────────────────────────────────────────────────────────────

export interface CreateAttachmentArgs {
  attachment_id: string;
  kind: 'img' | 'doc' | 'audio' | 'video' | 'text' | 'gedcom' | 'bin';
  mime: string;
  /** Story 26.4 — as returned by upload_attachment. */
  storage?: 'blob' | 'git' | undefined;
  /** Git uploads only; never sent for a blob upload. */
  local_path?: string | undefined;
  sha256: string;
  size_bytes: number;
  original_filename?: string;
  page_count?: number;
  duration_seconds?: number;
  width_px?: number;
  height_px?: number;
  extracted_text_sha256?: string;
  /** Story 13.6 — chain to upload + attach_to_entity via shared batch. */
  _batch_id?: string;
  /** Story 26.4b — apply at once (human edit from the web app). */
  direct_execute?: true;
}

/**
 * Story 26.4b — the content fields of `create_attachment`, from an upload
 * response: `storage: 'blob'` for a blob upload (no `local_path`), else the
 * `local_path` exactly as before (no `storage` key, so requests without a
 * blob store are unchanged). Key order matches the pre-26.4b requests.
 */
export function createAttachmentFieldsFromUpload(
  up: Pick<UploadAttachmentResponse, 'attachment_id' | 'kind' | 'mime' | 'storage' | 'local_path' | 'sha256' | 'size_bytes'>,
): Pick<CreateAttachmentArgs, 'attachment_id' | 'kind' | 'mime' | 'storage' | 'local_path' | 'sha256' | 'size_bytes'> {
  if (up.storage !== 'blob' && up.local_path === undefined) {
    throw new Error('upload_attachment answered without a file path or a blob store; the attachment cannot be created');
  }
  return {
    attachment_id: up.attachment_id,
    kind: up.kind,
    mime: up.mime,
    ...(up.storage === 'blob' ? { storage: 'blob' as const } : { local_path: up.local_path }),
    sha256: up.sha256,
    size_bytes: up.size_bytes,
  };
}

/**
 * Story 26.4b — the uploaded file is in the blob store (no `local_path`).
 * Only an explicit `storage: 'blob'` counts: anything else (an older server,
 * `storage: 'git'`) is the git flow exactly as before.
 */
export const isBlobUpload = (up: Pick<UploadAttachmentResponse, 'storage'>): boolean => up.storage === 'blob';

/**
 * Story 13.4 — Stage a `create_attachment` op via the HTTP route.
 * The matching MCP tool is auto-published via the registry. SPA uses
 * HUMAN provenance headers (the human curator is initiating).
 */
export function createAttachment(
  args: CreateAttachmentArgs,
  requestId?: RequestId,
  signal?: AbortSignal,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<CreateAttachmentArgs, StagedWriteResponse>('/api/create_attachment', args, {
    headers: HUMAN_UI_PROVENANCE_HEADERS,
    ...(requestId !== undefined ? { request_id: requestId } : {}),
    ...(signal !== undefined ? { signal } : {}),
  });
}

export type AttachmentRole =
  | 'primary_scan'
  | 'supporting_scan'
  | 'transcript'
  | 'audio_clip'
  | 'video_clip'
  | 'gedcom_export'
  | 'portrait'
  | 'other';

export interface AttachToEntityArgs {
  target_entity: string;
  attachment_id: string;
  role?: AttachmentRole;
  caption?: string;
  /** Story 13.6 — chain to upload + create_attachment via shared batch. */
  _batch_id?: string;
  /** Story 26.4b — apply at once (human edit from the web app). */
  direct_execute?: true;
}

/**
 * Story 13.5 — Stage an `attach_to_entity` op (post-Story-13.5 shape:
 * stable AT-ULID, no inline binary). Appends `{attachment_id, role?, caption?}`
 * to the target entity's `attachments[]` frontmatter array.
 */
export function attachToEntity(
  args: AttachToEntityArgs,
  requestId?: RequestId,
  signal?: AbortSignal,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<AttachToEntityArgs, StagedWriteResponse>('/api/attach_to_entity', args, {
    headers: HUMAN_UI_PROVENANCE_HEADERS,
    ...(requestId !== undefined ? { request_id: requestId } : {}),
    ...(signal !== undefined ? { signal } : {}),
  });
}

export interface CreateSourceArgs {
  title?: string;
  source_type?: string;
  author?: string;
  external_image_url?: string;
  image_local_path?: string;
  ancestry_source_id?: string;
  /**
   * Story 6.2 — forwarded from the upload response. Validated again at the
   * server's create_source boundary.
   */
  exif?: ExifPayload;
  /** Story 6.3 — initial tag set at create time. */
  tags?: string[];
  /**
   * Story 12.7 review patch — client-minted `S-<ULID>` for post-save
   * navigation + chained createEvidence linkage. Server validates the
   * pattern; when omitted, the server mints one.
   */
  source_id?: string;
  /** Story 26.4b — chain with create_attachment + attach_to_entity (bulk approve applies the batch in order). */
  _batch_id?: string;
}

/**
 * Story 6.1 — Stage a Source-stub with only `image_local_path` set. All other
 * fields are optional (Source schema permits a stub with just the
 * frontmatter-base required keys + the path). The stub appears in the review
 * queue for the user to triage later.
 */
export function createSource(
  args: CreateSourceArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<CreateSourceArgs, StagedWriteResponse>('/api/create_source', args, {
    headers: HUMAN_UI_PROVENANCE_HEADERS,
    ...(requestId !== undefined ? { request_id: requestId } : {}),
  });
}

// ── Story 6.3: bulk-tag inbox items ──

export interface UpdateStagedPayloadArgs {
  staged_request_id: string;
  op: 'create_source';
  patch: { tags?: string[] };
  /**
   * Story 6.3 P1 review patch: client-minted bulk-apply correlation id.
   * Echoed back in the response so callers can stitch parallel calls into
   * a single user-visible operation. Story 7.3's review queue will use it
   * for grouping.
   */
  _batch_id?: string;
}

export interface UpdateStagedPayloadResponse {
  request_id: string;
  staged_request_id: string;
  /** Review 35.7 — `unchanged` when the patch left the payload as it was (no commit). */
  status: 'updated' | 'unchanged';
  batch_id?: string;
}

/**
 * Story 6.3 — Modify a still-`proposed` staged write's payload in place. v0.5
 * use case: bulk-tag inbox items pre-approval. Each call mutates one staged
 * write; callers issue N calls sharing a `_batch_id` for review-queue grouping.
 *
 * Not an MCP tool — HTTP-only. The route performs the mutation synchronously
 * (does NOT itself go through the staging pipeline).
 */
export function updateStagedPayload(
  args: UpdateStagedPayloadArgs,
  requestId?: RequestId,
): Promise<ApiResult<UpdateStagedPayloadResponse>> {
  return apiPost<UpdateStagedPayloadArgs, UpdateStagedPayloadResponse>(
    '/api/update_staged_payload',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

// ── Story 12.4 — Person editing backend wrappers ──

export type PersonSex = 'male' | 'female' | 'unknown' | 'other';
export type Visibility = 'private' | 'family_only' | 'public';
export type Surety = 'negligible' | 'low' | 'medium' | 'high' | 'certain';
export type RelationKind =
  | 'parent'
  | 'child'
  | 'spouse'
  | 'partner'
  | 'sibling'
  | 'guardian'
  | 'ward'
  | 'godparent'
  | 'godchild';

export interface CreatePersonArgs {
  display_name: string;
  sex?: PersonSex;
  ancestry_record_id?: string;
  visibility?: Visibility;
  tags?: string[];
  living?: boolean;
  /**
   * Story 12.4 Task 4: when true, the route bypasses staging and creates
   * the Person immediately with HumanProvenance. Response shape becomes
   * `{person_id, status: 'created'}` instead of `{request_id, status: 'staged'}`.
   * Used by AddRelativeModal (Story 12.7) "Create new" mode where the
   * chained update_person_relations(action:'add') needs the new id back.
   */
  direct_execute?: boolean;
}

export interface CreatedPersonResponse {
  person_id: string;
  status: 'created';
}

/**
 * Story 12.4 — Mint a new Person entity. Standard mode stages the write;
 * `direct_execute: true` creates immediately with HumanProvenance.
 */
export function createPerson(
  args: CreatePersonArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse | CreatedPersonResponse>> {
  return apiPost<CreatePersonArgs, StagedWriteResponse | CreatedPersonResponse>(
    '/api/create_person',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

export interface PersonMetadataPatch {
  display_name?: string;
  sex?: PersonSex;
  ancestry_record_id?: string;
  visibility?: Visibility;
  tags?: string[];
  living?: boolean;
}

export interface UpdatePersonMetadataArgs {
  entity_id: string;
  frontmatter: PersonMetadataPatch;
}

/**
 * Story 12.4 — Patch a Person's editable metadata fields. Mirrors the
 * `update_source_metadata` wrapper. Staged write (FR60); curator
 * approves via the Review queue tab.
 */
export function updatePersonMetadata(
  args: UpdatePersonMetadataArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<UpdatePersonMetadataArgs, StagedWriteResponse>(
    '/api/update_person_metadata',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

export interface ConclusionQualifiers {
  start_time?: string;
  end_time?: string;
}

export interface CreateConclusionArgs {
  target_entity: string;
  fact: string;
  value: unknown;
  surety: Surety;
  evidence_refs?: string[];
  reasoning?: string;
  qualifiers?: ConclusionQualifiers;
  preferred?: boolean;
}

/**
 * Story 12.4 — Append a new Conclusion to a Person's conclusions[].
 * When `preferred: true`, the server atomically demotes sibling
 * Conclusions on the same fact. Surety-divergence rule: when
 * `evidence_refs` is non-empty and surety differs from cited evidence
 * by >1 step, `reasoning` becomes required (server enforces).
 */
export function createConclusion(
  args: CreateConclusionArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<CreateConclusionArgs, StagedWriteResponse>(
    '/api/create_conclusion',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

/**
 * Story 12.6 — Relation qualifiers extend conclusion qualifiers with
 * `end_reason` (free-text context for why the relation ended, e.g.
 * "divorced", "his death"). Schema-allowlisted on the server.
 */
export interface RelationQualifiers extends ConclusionQualifiers {
  end_reason?: string;
}

export interface UpdatePersonRelationsAddArgs {
  entity_id: string;
  action: 'add';
  kind: RelationKind;
  other_id: string;
  surety: Surety;
  evidence_refs?: string[];
  qualifiers?: RelationQualifiers;
  reasoning?: string;
  /** Story 18.1 — parent/child relations only. */
  pedigree?: RelationPedigree;
  auto_mirror?: boolean;
}

export interface UpdatePersonRelationsUpdateArgs {
  entity_id: string;
  action: 'update';
  relation_index?: number;
  kind?: RelationKind;
  other_id?: string;
  patch: Partial<{
    kind: RelationKind;
    other_id: string;
    surety: Surety;
    evidence_refs: string[];
    qualifiers: RelationQualifiers;
    reasoning: string;
    pedigree: RelationPedigree;
  }>;
  auto_mirror?: boolean;
}

export interface UpdatePersonRelationsDeleteArgs {
  entity_id: string;
  action: 'delete';
  relation_index?: number;
  kind?: RelationKind;
  other_id?: string;
  auto_mirror?: boolean;
}

export type UpdatePersonRelationsArgs =
  | UpdatePersonRelationsAddArgs
  | UpdatePersonRelationsUpdateArgs
  | UpdatePersonRelationsDeleteArgs;

/**
 * Story 12.4 — Add / update / delete a relation on a Person. The
 * `auto_mirror` flag (default ON) queues a paired write on the other
 * person in the same transaction so both directions land atomically.
 * Mirror failure for update/delete is best-effort (server logs warning,
 * completes primary).
 */
export function updatePersonRelations(
  args: UpdatePersonRelationsArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<UpdatePersonRelationsArgs, StagedWriteResponse>(
    '/api/update_person_relations',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}

export interface AttachPortraitToPersonArgs {
  person_id: string;
  /** Relative basename under `attachments/img/` (e.g. '01HX2YZ3AB04-otto-portrait.jpg'). */
  attachment_id: string;
  /**
   * Story 12.7 portrait-fix — when true, the server bypasses staging
   * and applies the patch immediately with HumanProvenance. Used by
   * `PhotoUploadModal` so the curator's own portrait pick lands on the
   * page without a review-queue round-trip. The route-only field is
   * NOT in the operation's argsSchema; MCP callers cannot trigger this
   * path. Response shape becomes `{status: 'attached'}` instead of
   * `{request_id, status: 'staged'}`.
   */
  direct_execute?: boolean;
}

export interface AttachedPortraitResponse {
  status: 'attached';
}

/**
 * Story 12.4 — Link an existing attachment as a Person's portrait.
 * The image must be a jpg/png/heic/tiff ≤25 MB stored under
 * `attachments/img/` (uploaded via the existing `upload-attachment`
 * route). Server validates file existence + MIME + size cap on apply.
 *
 * Story 12.7 portrait-fix — Pass `direct_execute: true` to bypass the
 * review queue (SPA-initiated, human-driven). Server requires HumanProvenance.
 */
export function attachPortraitToPerson(
  args: AttachPortraitToPersonArgs,
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse | AttachedPortraitResponse>> {
  return apiPost<AttachPortraitToPersonArgs, StagedWriteResponse | AttachedPortraitResponse>(
    '/api/attach_portrait_to_person',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}


// ── Story 21.6 — person gallery ───────────────────────────────────────

export interface GalleryFactRef {
  conclusion_id: string;
  fact: string;
  title?: string;
  date?: string;
}

export interface GalleryItem {
  attachment_id: string;
  kind: 'img' | 'doc' | 'audio' | 'video' | 'text' | 'gedcom' | 'bin' | string;
  mime?: string;
  /** Story 26.4 — `blob` records have no `local_path`. */
  storage?: 'blob' | 'git' | undefined;
  local_path?: string;
  /** Story 26.4b — for the "waiting to upload" badge. */
  sha256?: string | undefined;
  original_filename?: string;
  size_bytes?: number;
  width_px?: number;
  height_px?: number;
  page_count?: number;
  created?: string;
  caption?: string;
  role?: string;
  /** In the person's own gallery (attachments[]); false when only on a fact or a source. */
  on_person: boolean;
  is_portrait: boolean;
  facts: GalleryFactRef[];
}

export interface PersonGallery {
  items: GalleryItem[];
  from_sources: Array<{ source_id: string; title: string | null; items: GalleryItem[] }>;
  legacy_portrait?: { local_path: string };
}

export function getPersonGallery(id: string, opts?: { signal?: AbortSignal }): Promise<ApiResult<PersonGallery>> {
  const params = new URLSearchParams({ id });
  return apiGet<PersonGallery>(`/api/person_gallery?${params.toString()}`, opts);
}

export interface PersonAttachmentEdit {
  attachment_id: string;
  caption?: string | null;
  role?: 'portrait' | 'primary_scan' | 'supporting_scan' | 'other';
  remove?: true;
}

export function updatePersonAttachments(
  args: { person_id: string; edits: PersonAttachmentEdit[]; direct_execute?: true },
  requestId?: RequestId,
): Promise<ApiResult<StagedWriteResponse>> {
  return apiPost<{ person_id: string; edits: PersonAttachmentEdit[]; direct_execute?: true }, StagedWriteResponse>(
    '/api/update_person_attachments',
    args,
    {
      headers: HUMAN_UI_PROVENANCE_HEADERS,
      ...(requestId !== undefined ? { request_id: requestId } : {}),
    },
  );
}
