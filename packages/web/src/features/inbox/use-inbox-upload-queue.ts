import { useCallback, useEffect, useReducer, useRef } from 'react';
import { ulid } from 'ulid';
import {
  attachToEntity,
  bulkRejectStagedWrites,
  createAttachment,
  createAttachmentFieldsFromUpload,
  createSource,
  isBlobUpload,
  uploadAttachment,
  type CreateSourceArgs,
  type ExifPayload,
  type UploadAttachmentResponse,
} from '../../api/entities';
import { ROLE_FOR_SOURCE } from '../person/modals/SourceUploadModal';
import { newRequestId, type RequestId } from '../../api';
import type { ProblemDetails } from '../../api/problem-details';

/**
 * Story 6.1 — Inbox upload queue with bounded parallelism.
 *
 * Each enqueued `File` flows through two server calls:
 *   1. POST /api/upload_attachment (binary; not staged) → image_local_path
 *   2. POST /api/create_source ({ image_local_path }) → staged-write request_id
 *
 * Story 26.4b — when the upload went to the blob store (`storage: 'blob'`,
 * no `local_path`), the item instead stages, in one `_batch_id`:
 * `create_attachment` → `create_source` (client-minted `S-` id) →
 * `attach_to_entity` (the scan on the Source). Bulk approve applies the
 * batch in that order; the card approves or rejects all three together.
 * Without a store the flow above is unchanged.
 *
 * Per-item state transitions:
 *   queued → uploading → staging → staged   (happy path)
 *                     ↘         ↘
 *                       failed    failed
 *
 * Concurrency: at most MAX_PARALLEL_UPLOADS items are in `uploading` OR
 * `staging` at once. The pool refills as soon as a slot frees.
 *
 * State engine: `useReducer` over a `Map<id, InboxItem>` (held immutably as
 * an array slice for React identity). The dispatch loop is driven from a
 * ref-based scheduler so the parent component doesn't have to re-render to
 * pick up the next item.
 */

export const MAX_PARALLEL_UPLOADS = 4;

export type InboxItemStatus = 'queued' | 'uploading' | 'staging' | 'staged' | 'failed';

export interface InboxItem {
  id: string;
  file: File;
  status: InboxItemStatus;
  /** Staged-write request_id once create_source returns. Drives PendingReviewChip. */
  requestId?: RequestId | undefined;
  /** The `attachments/img/...` relative path written server-side. */
  imageLocalPath?: string | undefined;
  /**
   * Story 6.1 patch D1: Source id (`S-<ULID>`) the staged write will create
   * on approval. Surfaced in the response of `create_source` via the new
   * `target_entity` field. Drives the post-stage EntityLink rendering.
   */
  sourceId?: string | undefined;
  /**
   * Story 6.2 — EXIF block extracted server-side during the upload step.
   * Cached on the item so the retry-skip-upload path (Story 6.1 P2) doesn't
   * lose the EXIF from the original upload and waste a re-extract on the
   * server. Forwarded into the create_source `args.exif`.
   */
  exif?: ExifPayload | undefined;
  /**
   * Story 6.3 — tags applied to the staged Source. Updated optimistically
   * by the bulk-tag flow before / after the `update_staged_payload` round-
   * trip; persists across the queue's lifetime so subsequent bulk-tag
   * operations can compute set differences.
   */
  tags?: string[] | undefined;
  /**
   * Story 6.3 review P2: per-item error from the most recent bulk-tag
   * Apply. Distinct from `error` (which carries upload/staging failures
   * for the `failed` status). A row can be `staged` and STILL have a
   * `bulkApplyError` if a tag mutation rejected; the rest of the batch
   * proceeded around it.
   */
  bulkApplyError?: ProblemDetails | undefined;
  error?: ProblemDetails | undefined;
  bytesUploaded?: number | undefined;
  /** Story 26.4b — the blob upload's response (kept for retries: no re-upload). */
  blobUpload?: UploadAttachmentResponse | undefined;
  /** Story 26.4b — the batch the three blob-flow writes share. */
  batchId?: string | undefined;
  /** Story 26.4b — blob-flow steps already staged (retry resumes after them). */
  blobSteps?: ReadonlyArray<'attachment' | 'source' | 'attach'> | undefined;
  /** Story 26.4b — every staged request of the item (the blob flow has three). */
  requestIds?: RequestId[] | undefined;
  /**
   * Story 26.4b review — the request ids of the blob flow's create_attachment
   * and attach_to_entity, minted once: a retry after a lost response replays
   * the same staged call (the server answers with the original) instead of
   * staging a duplicate.
   */
  stepRequestIds?: { attachment: RequestId; attach: RequestId } | undefined;
  /** Story 26.4b — the uploaded file's sha256 (the "waiting to upload" badge). */
  sha256?: string | undefined;
}

interface State {
  items: InboxItem[];
}

type Action =
  | { type: 'enqueue'; files: File[] }
  | { type: 'mark'; id: string; patch: Partial<InboxItem> }
  | { type: 'dismiss'; id: string }
  | { type: 'clearCompleted' };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'enqueue': {
      const newItems: InboxItem[] = action.files.map((file) => ({
        id: ulid(),
        file,
        status: 'queued',
      }));
      return { items: [...state.items, ...newItems] };
    }
    case 'mark': {
      const items = state.items.map((i) =>
        i.id === action.id ? { ...i, ...action.patch } : i,
      );
      return { items };
    }
    case 'dismiss': {
      return { items: state.items.filter((i) => i.id !== action.id) };
    }
    case 'clearCompleted': {
      return { items: state.items.filter((i) => i.status !== 'staged') };
    }
    default:
      return state;
  }
}

export interface InboxUploadQueueApi {
  items: InboxItem[];
  enqueue: (files: File[]) => void;
  retry: (id: string) => void;
  dismiss: (id: string) => void;
  clearCompleted: () => void;
  /**
   * Story 6.3 — replace an item's tags optimistically (called by the bulk-
   * tag flow after the server's `update_staged_payload` succeeds). The id
   * must match a staged item; no-op for missing ids.
   */
  setItemTags: (id: string, tags: string[]) => void;
  /**
   * Story 6.3 P2 review patch: record a bulk-tag failure on an item without
   * changing its `status`. The row stays `staged` (the underlying create
   * succeeded); only the tag mutation failed. Pass `null` to clear.
   */
  setItemError: (id: string, error: ProblemDetails | null) => void;
  /**
   * Test/observability hook — number of items currently in-flight (uploading
   * or staging). Used by the parallelism test.
   */
  inFlightCount: () => number;
}

export function useInboxUploadQueue(): InboxUploadQueueApi {
  const [state, dispatch] = useReducer(reducer, { items: [] });
  // `itemsRef` mirrors `state.items` so the async scheduler can read the
  // latest snapshot without depending on the render cycle. Cheap to keep
  // in sync — we just write it on every render.
  const itemsRef = useRef<InboxItem[]>(state.items);
  itemsRef.current = state.items;

  // Track in-flight ids in a ref (not state) — flipping a Set wouldn't
  // re-render anything observable; using state would loop the scheduler.
  const inFlightRef = useRef<Set<string>>(new Set());

  // P9 review patch: tombstones for items the user dismissed mid-flight.
  // `processOne` checks this set before each dispatch so a dismiss while
  // the upload is in flight no longer races back as a "zombie" mark dispatch
  // on a non-existent item id. Server-side work continues (best-effort cancel
  // — no abort signal is threaded yet); the staged Source still surfaces in
  // the review queue if the create_source call completes successfully.
  const dismissedRef = useRef<Set<string>>(new Set());

  // P8 review patch: prevent setState-after-unmount warnings from in-flight
  // uploads when the page unmounts.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const safeDispatch = useCallback((a: Action): void => {
    if (!mountedRef.current) return;
    dispatch(a);
  }, []);

  /**
   * Story 26.4b — stage the blob flow's three writes in one batch, skipping
   * the ones a previous attempt already staged. Throws on the first failure
   * (the item goes to `failed`; Retry resumes here without re-uploading).
   */
  /** Story 26.4b review — best-effort reject of an abandoned blob item's staged writes. */
  const rejectAbandoned = useCallback((ids: readonly string[]): void => {
    if (ids.length === 0) return;
    void bulkRejectStagedWrites({ staged_request_ids: [...ids], human_reasoning: 'Inbox: upload dismissed before it was fully staged' }).catch(() => undefined);
  }, []);

  const stageBlobItem = useCallback(
    async (id: string, up: UploadAttachmentResponse, item: InboxItem): Promise<void> => {
      const batchId = item.batchId ?? `inbox-${ulid()}`;
      const done = new Set(item.blobSteps ?? []);
      const requestIds = [...(item.requestIds ?? [])];
      const sourceId = item.sourceId ?? `S-${ulid()}`;
      const stepIds = item.stepRequestIds ?? { attachment: newRequestId(), attach: newRequestId() };
      const mark = (patch: Partial<InboxItem>) =>
        safeDispatch({ type: 'mark', id, patch: { batchId, sourceId, stepRequestIds: stepIds, blobSteps: [...done], requestIds: [...requestIds], ...patch } });
      // Dismissed while a step was in flight: that step staged anyway — reject
      // what this item staged so nothing is left orphaned in the review queue.
      const abandoned = (): boolean => {
        if (!dismissedRef.current.has(id)) return false;
        rejectAbandoned(requestIds);
        return true;
      };
      safeDispatch({ type: 'mark', id, patch: { status: 'staging', batchId, sourceId, stepRequestIds: stepIds } });
      if (!done.has('attachment')) {
        const r = await createAttachment({ ...createAttachmentFieldsFromUpload(up), original_filename: up.original_filename, _batch_id: batchId }, stepIds.attachment);
        requestIds.push(r.data.request_id as RequestId);
        if (abandoned()) return;
        done.add('attachment');
        mark({});
      }
      let sourceRequestId = item.requestId;
      if (!done.has('source')) {
        const args: CreateSourceArgs = {
          source_id: sourceId,
          ...(item.exif !== undefined ? { exif: item.exif } : up.exif !== undefined ? { exif: up.exif } : {}),
          _batch_id: batchId,
        };
        const r = await createSource(args, up.suggested_create_source_request_id as unknown as RequestId);
        sourceRequestId = r.data.request_id as RequestId;
        requestIds.push(sourceRequestId);
        if (abandoned()) return;
        done.add('source');
        mark({ requestId: sourceRequestId });
      }
      if (!done.has('attach')) {
        const r = await attachToEntity({ target_entity: sourceId, attachment_id: up.attachment_id, role: ROLE_FOR_SOURCE[up.kind], _batch_id: batchId }, stepIds.attach);
        requestIds.push(r.data.request_id as RequestId);
        if (abandoned()) return;
        done.add('attach');
      }
      mark({ status: 'staged', ...(sourceRequestId !== undefined ? { requestId: sourceRequestId } : {}) });
    },
    [safeDispatch, rejectAbandoned],
  );

  const processOne = useCallback(async (id: string): Promise<void> => {
    // Snapshot the item *before* slot accounting so the early-return path
    // (no startItem) doesn't strand the reserved slot. P1 review patch.
    const startItem = itemsRef.current.find((i) => i.id === id);
    if (!startItem) {
      inFlightRef.current.delete(id);
      return;
    }
    inFlightRef.current.add(id);
    try {
      safeDispatch({ type: 'mark', id, patch: { status: 'uploading' } });
      // P2 review patch: if a prior attempt already succeeded at the upload
      // step (item is being retried after a failed staging), skip directly
      // to staging. Re-uploading the same File would orphan the previous
      // server-side bytes.
      // Story 26.4b — blob flow (resumed on retry, or right after the upload).
      if (startItem.blobUpload) {
        await stageBlobItem(id, startItem.blobUpload, startItem);
        return;
      }
      let image_local_path: string;
      let stageReq: RequestId;
      let exif: ExifPayload | undefined;
      if (startItem.imageLocalPath) {
        // P2 retry-skip-upload path. Cached EXIF from the original upload
        // attempt comes along for the ride (Story 6.2 lesson: don't lose
        // EXIF when staging is the only step we're retrying).
        image_local_path = startItem.imageLocalPath;
        stageReq = newRequestId();
        exif = startItem.exif;
        safeDispatch({ type: 'mark', id, patch: { status: 'staging' } });
      } else {
        const uploadReq = newRequestId();
        // No `_batch_id` on the upload (the request stays as before without a
        // store); the blob flow reuses the batch id the server minted.
        const uploadResult = await uploadAttachment(startItem.file, uploadReq);
        if (dismissedRef.current.has(id)) return;
        if (isBlobUpload(uploadResult.data)) {
          const patch: Partial<InboxItem> = {
            status: 'staging',
            blobUpload: uploadResult.data,
            batchId: uploadResult.data.batch_id,
            sha256: uploadResult.data.sha256,
            bytesUploaded: uploadResult.data.bytes_written,
            ...(uploadResult.data.exif !== undefined ? { exif: uploadResult.data.exif } : {}),
          };
          safeDispatch({ type: 'mark', id, patch });
          await stageBlobItem(id, uploadResult.data, { ...startItem, ...patch });
          return;
        }
        // Story 13.3: `image_local_path` is now an optional back-compat alias
        // of `local_path` (set only when `kind === 'img'`). Inbox uploads here
        // are image-only by design, so prefer the canonical `local_path` which
        // is always populated.
        const gitPath = uploadResult.data.local_path ?? uploadResult.data.image_local_path;
        if (gitPath === undefined) throw new Error('upload_attachment answered without a file path or a blob store; nothing was staged');
        image_local_path = gitPath;
        stageReq = uploadResult.data.suggested_create_source_request_id as unknown as RequestId;
        exif = uploadResult.data.exif;
        safeDispatch({
          type: 'mark',
          id,
          patch: {
            status: 'staging',
            imageLocalPath: image_local_path,
            bytesUploaded: uploadResult.data.bytes_written,
            ...(exif !== undefined ? { exif } : {}),
          },
        });
      }
      const stageArgs: CreateSourceArgs = {
        image_local_path,
        ...(exif !== undefined ? { exif } : {}),
      };
      const stageResult = await createSource(stageArgs, stageReq);
      if (dismissedRef.current.has(id)) return;
      safeDispatch({
        type: 'mark',
        id,
        patch: {
          status: 'staged',
          requestId: stageResult.data.request_id as RequestId,
          sourceId: stageResult.data.target_entity,
        },
      });
    } catch (err) {
      if (dismissedRef.current.has(id)) return;
      // ApiError carries a ProblemDetails; everything else is bagged into a
      // synthetic Problem so the UI has something stable to show.
      const fromApiError = (err as { problem?: ProblemDetails }).problem;
      const problem: ProblemDetails =
        fromApiError ??
        {
          type: 'about:blank',
          title: 'Upload failed',
          status: 0,
          detail: err instanceof Error ? err.message : String(err),
          instance: `request:${id}`,
        };
      safeDispatch({ type: 'mark', id, patch: { status: 'failed', error: problem } });
    } finally {
      inFlightRef.current.delete(id);
      // Drain the queue — fill empty slots until parallelism cap hits.
      scheduleNext();
    }
  }, [safeDispatch, stageBlobItem]);

  const scheduleNext = useCallback((): void => {
    while (inFlightRef.current.size < MAX_PARALLEL_UPLOADS) {
      const next = itemsRef.current.find(
        (i) => i.status === 'queued' && !inFlightRef.current.has(i.id),
      );
      if (!next) return;
      // Reserve the slot synchronously so two consecutive `find()` calls
      // don't both pick the same item before processOne flips its status.
      inFlightRef.current.add(next.id);
      // Fire-and-forget — processOne tracks its own lifecycle.
      void processOne(next.id);
    }
  }, [processOne]);

  const enqueue = useCallback((files: File[]): void => {
    if (files.length === 0) return;
    dispatch({ type: 'enqueue', files });
    // Don't fire scheduleNext here — itemsRef hasn't been updated yet
    // because the dispatch hasn't flushed. The useEffect below picks up
    // the new queued items on the next render and starts them.
  }, []);

  const retry = useCallback((id: string): void => {
    // Clear any tombstone (user re-engaged with the row) and reset to queued.
    dismissedRef.current.delete(id);
    dispatch({
      type: 'mark',
      id,
      patch: { status: 'queued', error: undefined },
    });
  }, []);

  // Drive the scheduler from state-change. Whenever items change (after any
  // dispatch settles), pick up newly-queued or retried items and fill the
  // parallelism pool. The scheduler reads from itemsRef (refreshed at the
  // top of every render) so it always sees the latest snapshot.
  useEffect(() => {
    scheduleNext();
  }, [state.items, scheduleNext]);

  const dismiss = useCallback((id: string): void => {
    // P9 review patch: tombstone the id so any in-flight `processOne` for
    // this file becomes a no-op for its subsequent mark dispatches. The
    // server work continues (no abort signal threaded yet); if the
    // create_source call completes the staged Source will still surface in
    // the review queue — the user simply won't see it in this session's
    // ingested list.
    dismissedRef.current.add(id);
    // Story 26.4b review: a blob item that failed part-way (not in flight; an
    // in-flight one cleans up after its current step) leaves some of its three
    // writes staged — reject them. A fully staged item keeps its proposals.
    const item = itemsRef.current.find((i) => i.id === id);
    if (item?.blobUpload && item.status === 'failed') rejectAbandoned(item.requestIds ?? []);
    dispatch({ type: 'dismiss', id });
  }, [rejectAbandoned]);

  const clearCompleted = useCallback((): void => {
    dispatch({ type: 'clearCompleted' });
  }, []);

  const setItemTags = useCallback((id: string, tags: string[]): void => {
    // Tag update is a success path — also clears any prior bulkApplyError
    // so a retry that succeeds wipes the inline chip.
    dispatch({ type: 'mark', id, patch: { tags: [...tags], bulkApplyError: undefined } });
  }, []);

  const setItemError = useCallback((id: string, error: ProblemDetails | null): void => {
    dispatch({
      type: 'mark',
      id,
      patch: { bulkApplyError: error === null ? undefined : error },
    });
  }, []);

  return {
    items: state.items,
    enqueue,
    retry,
    dismiss,
    clearCompleted,
    setItemTags,
    setItemError,
    inFlightCount: () => inFlightRef.current.size,
  };
}
