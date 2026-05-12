import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { walkDataTransferItems } from './folder-walk';
import { useInboxUploadQueue, type InboxItem } from './use-inbox-upload-queue';
import { InboxItemCard } from './InboxItemCard';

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
            <Button size="small" onClick={() => queue.clearCompleted()}>
              Clear completed
            </Button>
          </Stack>
          <Stack spacing={1}>
            {staged.map((item) => (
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
    </Box>
  );
}
