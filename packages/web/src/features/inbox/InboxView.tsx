import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { ulid } from 'ulid';
import { walkDataTransferItems } from './folder-walk';
import { useInboxUploadQueue, type InboxItem } from './use-inbox-upload-queue';
import { useInboxSelection } from './use-inbox-selection';
import { InboxItemCard } from './InboxItemCard';
import { InboxBulkToolbar } from './InboxBulkToolbar';
import { updateStagedPayload } from '../../api/entities';
import { newRequestId } from '../../api';
import type { ProblemDetails } from '../../api/problem-details';

/**
 * Story 6.1 — Inbox drag-drop ingest surface.
 *
 * Drop zone occupies the upper portion of the page. Below, two sections:
 * the in-flight queue (queued/uploading/staging/failed items) and the
 * "ingested today" section (staged items, each with a PendingReviewChip).
 *
 * The drop zone accepts both single files and folder drops. Folder
 * recursion uses the WebKit `webkitGetAsEntry` API; the fallback path
 * (older Firefox) reads files directly from `event.dataTransfer.files`.
 */

export function InboxView() {
  const queue = useInboxUploadQueue();
  const selection = useInboxSelection();
  const [isHovering, setIsHovering] = useState(false);
  // Defensive against double-fire `drop` from rapid release. Cleared as soon
  // as the file-list extraction finishes.
  const isDroppingRef = useRef(false);
  // P6 review patch: hidden file input that the visible "Choose files…"
  // button triggers. Keyboard users without a drag-drop capable AT can
  // still upload. The `webkitdirectory` attribute lets the picker dialog
  // accept folders too, matching the drop-zone capability.
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onChooseClick = useCallback((): void => {
    fileInputRef.current?.click();
  }, []);
  const onInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>): void => {
      const list = e.target.files;
      if (!list || list.length === 0) return;
      queue.enqueue(Array.from(list));
      // Reset so picking the same file twice in a row still fires `change`.
      e.target.value = '';
    },
    [queue],
  );

  const onDragOver = useCallback((e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setIsHovering(true);
  }, []);
  const onDragLeave = useCallback((): void => {
    setIsHovering(false);
  }, []);
  const onDrop = useCallback(
    async (e: DragEvent<HTMLDivElement>): Promise<void> => {
      e.preventDefault();
      setIsHovering(false);
      if (isDroppingRef.current) return;
      isDroppingRef.current = true;
      try {
        // Prefer the `items` accessor — it supports folder drops via
        // webkitGetAsEntry. When unavailable (old Firefox / test envs),
        // fall back to `files`.
        const dt = e.dataTransfer;
        let files: File[] = [];
        if (dt.items && dt.items.length > 0) {
          files = await walkDataTransferItems(dt.items);
        } else if (dt.files && dt.files.length > 0) {
          files = Array.from(dt.files);
        }
        if (files.length > 0) {
          queue.enqueue(files);
        }
      } finally {
        isDroppingRef.current = false;
      }
    },
    [queue],
  );

  const inFlight = useMemo(
    () =>
      queue.items.filter((i: InboxItem) =>
        i.status === 'queued' || i.status === 'uploading' || i.status === 'staging' || i.status === 'failed',
      ),
    [queue.items],
  );
  const staged = useMemo(
    () => queue.items.filter((i: InboxItem) => i.status === 'staged'),
    [queue.items],
  );
  // Story 6.3: bulk-tag selection operates on the staged list. Compute the
  // ordered id-list for shift-range selection + "Select all in view".
  const stagedIds = useMemo(() => staged.map((i) => i.id), [staged]);
  // P3 review patch: depend on `selection.selectedIds` (stable Set ref) not
  // `selection` (the wrapper object — new identity every render). The old
  // dep made `selectedItems` re-memo every render, which made the toolbar's
  // working-draft useEffect blow away the user's typed tag on every parent
  // re-render.
  const selectedItems = useMemo(
    () => staged.filter((i) => selection.selectedIds.has(i.id)),
    [staged, selection.selectedIds],
  );

  // P10 review patch: extract stable method refs so the useCallback deps
  // don't include the whole queue object (which is re-created every render).
  const setItemTags = queue.setItemTags;
  const setItemError = queue.setItemError;

  // Story 6.3 bulk-apply: for each selected item, compute the new tag set
  // (existing tags ∪ adds) \ removals; issue update_staged_payload; update
  // the queue's optimistic cache on success. All calls share one batch_id
  // so the review queue (Story 7.3) can correlate the bulk operation.
  // P2 review patch: per-item failures now dispatch setItemError so the
  // row renders an error chip; the rest of the batch still proceeds.
  const handleBulkApply = useCallback(
    async (adds: string[], removals: string[]): Promise<void> => {
      const batchId = ulid();
      const addsSet = new Set(adds);
      const removalsSet = new Set(removals);
      const tasks = selectedItems
        .filter((item) => item.requestId !== undefined)
        .map((item) => {
          const requestId = item.requestId!;
          const current = new Set(item.tags ?? []);
          for (const t of addsSet) current.add(t);
          for (const t of removalsSet) current.delete(t);
          const nextTags = [...current];
          return { item, requestId, nextTags };
        });

      const results = await Promise.allSettled(
        tasks.map(async ({ requestId, nextTags }) => {
          const reqId = newRequestId();
          await updateStagedPayload(
            {
              staged_request_id: requestId,
              op: 'create_source',
              patch: { tags: nextTags },
              _batch_id: batchId,
            },
            reqId,
          );
          return nextTags;
        }),
      );

      // Walk results and dispatch success / failure to each item.
      results.forEach((result, idx) => {
        const task = tasks[idx]!;
        if (result.status === 'fulfilled') {
          setItemTags(task.item.id, task.nextTags);
        } else {
          // Surface the failure on the row. The reason carries an ApiError
          // (with `.problem`) or a synthetic Problem for non-API failures.
          const err = result.reason as { problem?: ProblemDetails } | Error;
          const fromApi = (err as { problem?: ProblemDetails }).problem;
          const problem: ProblemDetails = fromApi ?? {
            type: 'about:blank',
            title: 'Bulk-tag failed',
            status: 0,
            detail:
              err instanceof Error ? err.message : 'Unknown error from update_staged_payload',
            instance: `request:${task.requestId}`,
          };
          setItemError(task.item.id, problem);
        }
      });
    },
    [selectedItems, setItemTags, setItemError],
  );

  const hasAnything = queue.items.length > 0;

  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        Inbox
      </Typography>

      <Box
        role="region"
        aria-label="inbox drop zone"
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={(e) => {
          void onDrop(e);
        }}
        sx={{
          py: 6,
          px: 3,
          mb: 3,
          border: '2px dashed',
          borderColor: isHovering ? 'primary.main' : 'divider',
          backgroundColor: isHovering ? 'action.hover' : 'transparent',
          borderRadius: 1,
          textAlign: 'center',
          transition: 'border-color 120ms ease, background-color 120ms ease',
        }}
      >
        <Typography variant="h6" component="p" gutterBottom>
          {hasAnything
            ? 'Drop more files here'
            : 'Drop a folder of photos, scans, or PDFs here'}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {hasAnything
            ? `${queue.items.length} item${queue.items.length === 1 ? '' : 's'} in this session`
            : 'Each file becomes a Source stub awaiting review — no titles or assignments required.'}
        </Typography>
        {/* P6 review patch — keyboard equivalent. Hidden file input
            triggered by a visible button. webkitdirectory hints the picker
            can accept folders too. */}
        <Button
          variant="outlined"
          size="small"
          startIcon={<UploadFileIcon fontSize="small" />}
          onClick={onChooseClick}
        >
          Choose files…
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          // Folder picking — the cast is necessary because webkitdirectory
          // isn't on the HTMLInputElement DOM type yet.
          {...({ webkitdirectory: '' } as Record<string, string>)}
          onChange={onInputChange}
          style={{ display: 'none' }}
          aria-hidden
        />
      </Box>

      {inFlight.length > 0 && (
        // P7 review patch: aria-live region so screen readers are notified
        // when items transition between queued / uploading / staging /
        // failed. Polite (not assertive) so it doesn't interrupt other
        // narration.
        <Box sx={{ mb: 3 }} role="status" aria-live="polite" aria-label="upload progress">
          <Stack
            direction="row"
            sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}
          >
            <Typography variant="h6" component="h2">
              In flight
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {queue.inFlightCount()} active
            </Typography>
          </Stack>
          <Stack spacing={1}>
            {inFlight.map((item) => (
              <InboxItemCard
                key={item.id}
                item={item}
                onRetry={() => queue.retry(item.id)}
                onDismiss={() => queue.dismiss(item.id)}
              />
            ))}
          </Stack>
        </Box>
      )}

      {staged.length > 0 && (
        <Box sx={{ mb: 3 }}>
          <Stack
            direction="row"
            sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}
          >
            <Typography variant="h6" component="h2">
              Ingested this session
            </Typography>
            <Stack direction="row" spacing={1}>
              {/* P4 review patch: `every()` on an empty array is vacuously
                  true, so the button would lie about "Deselect all" when
                  there were no staged items. Gate on length > 0; in the
                  outer `staged.length > 0` branch this is always true at
                  runtime, but the explicit check matches the intent. */}
              <Button
                size="small"
                disabled={stagedIds.length === 0}
                onClick={() => selection.selectAllInView(stagedIds)}
              >
                {stagedIds.length > 0 && stagedIds.every((id) => selection.isSelected(id))
                  ? 'Deselect all'
                  : 'Select all in view'}
              </Button>
              <Button size="small" onClick={() => queue.clearCompleted()}>
                Clear completed
              </Button>
            </Stack>
          </Stack>
          {selection.size() > 0 && (
            <InboxBulkToolbar
              selectedItems={selectedItems}
              onApply={handleBulkApply}
              onClear={() => selection.clear()}
            />
          )}
          <Stack spacing={1}>
            {staged.map((item) => (
              <InboxItemCard
                key={item.id}
                item={item}
                onRetry={() => queue.retry(item.id)}
                onDismiss={() => queue.dismiss(item.id)}
                selectable
                isSelected={selection.isSelected(item.id)}
                onSelectToggle={() => selection.toggle(item.id)}
                onSelectShift={() => selection.toggleRange(item.id, stagedIds)}
              />
            ))}
          </Stack>
        </Box>
      )}
    </Box>
  );
}
