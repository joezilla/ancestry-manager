import {
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  IconButton,
  LinearProgress,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import RefreshIcon from '@mui/icons-material/Refresh';
import { EntityLink } from '../../ui';
import { PendingReviewChip } from '../person/PendingReviewChip';
import { InboxBatchReview } from './InboxBatchReview';
import { UploadPendingBadge } from '../attachments/UploadPendingBadge';
import type { InboxItem } from './use-inbox-upload-queue';

/**
 * Story 6.1 — one card per file in the upload queue. Visual states:
 *   - queued: neutral chip
 *   - uploading: blue chip + byte counter
 *   - staging: orange chip + "staging…" caption
 *   - staged: PendingReviewChip linking to the staged request_id
 *   - failed: red chip + error detail + Retry button
 */

function humanBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

const STATUS_LABEL: Record<InboxItem['status'], string> = {
  queued: 'Queued',
  uploading: 'Uploading',
  staging: 'Staging',
  staged: 'Staged',
  failed: 'Failed',
};

const STATUS_COLOR: Record<InboxItem['status'], 'default' | 'primary' | 'success' | 'error' | 'warning'> = {
  queued: 'default',
  uploading: 'primary',
  staging: 'warning',
  staged: 'success',
  failed: 'error',
};

export interface InboxItemCardProps {
  readonly item: InboxItem;
  readonly onRetry: () => void;
  readonly onDismiss: () => void;
  /**
   * Story 6.3 — bulk-tag selection. When `selectable` is true, render a
   * leading checkbox driven by `isSelected` / `onSelectToggle`. Shift-click
   * is forwarded to `onSelectShift` so the parent's selection hook can
   * compute the contiguous range against the current ordered list.
   */
  readonly selectable?: boolean;
  readonly isSelected?: boolean;
  readonly onSelectToggle?: () => void;
  readonly onSelectShift?: () => void;
}

export function InboxItemCard({
  item,
  onRetry,
  onDismiss,
  selectable = false,
  isSelected = false,
  onSelectToggle,
  onSelectShift,
}: InboxItemCardProps) {
  return (
    <Box
      sx={{
        p: 1.5,
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        backgroundColor: 'var(--elev-1, transparent)',
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        {selectable && (
          <Tooltip title={isSelected ? 'Selected' : 'Select for bulk action'}>
            <Checkbox
              size="small"
              checked={isSelected}
              slotProps={{
                input: {
                  'aria-label': `select ${item.file.name} for bulk action`,
                },
              }}
              onClick={(e) => {
                if (e.shiftKey && onSelectShift) {
                  // Suppress the default toggle — the parent will compute
                  // the range and update the selection set.
                  e.preventDefault();
                  onSelectShift();
                } else {
                  onSelectToggle?.();
                }
              }}
              sx={{ p: 0.5 }}
            />
          </Tooltip>
        )}
        <Box sx={{ minWidth: 0, flexGrow: 1 }}>
          <Typography
            variant="body2"
            sx={{
              fontFamily: 'monospace',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
            title={item.file.name}
          >
            {item.file.name}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {humanBytes(item.file.size)}
            {item.imageLocalPath ? ` → ${item.imageLocalPath}` : item.blobUpload ? ` → ${item.blobUpload.original_filename}` : ''}
          </Typography>
        </Box>
        <UploadPendingBadge sha256={item.sha256} />
        <Chip
          size="small"
          label={STATUS_LABEL[item.status]}
          color={STATUS_COLOR[item.status]}
          variant={item.status === 'staged' ? 'filled' : 'outlined'}
        />
        {/* P11 review patch: explicit Spinner + "staging…" caption per AC7. */}
        {item.status === 'staging' && (
          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
            <CircularProgress size={14} thickness={5} />
            <Typography variant="caption" color="text.secondary">
              staging…
            </Typography>
          </Stack>
        )}
        {item.status === 'staged' && (
          <>
            {/* D1: render an EntityLink to the future Source when we have
                its id. Falls back to plain text if the server didn't supply
                target_entity (shouldn't happen for create_source). */}
            {item.sourceId && <EntityLink id={item.sourceId} />}
            {/* Story 26.4b — the blob flow's three writes are approved together. */}
            {item.requestIds && item.requestIds.length > 1 ? (
              <InboxBatchReview requestIds={item.requestIds} fileName={item.file.name} {...(onDismiss ? { onResolved: onDismiss } : {})} />
            ) : item.requestId && (
              <PendingReviewChip
                requestId={item.requestId}
                scope={
                  // D1: thread the real Source id through PendingReviewChip's
                  // scope-aware invalidation. Fall back to a non-routable
                  // placeholder only if the server didn't supply it.
                  item.sourceId
                    ? { entityType: 'source', entityId: item.sourceId }
                    : { entityType: 'source', entityId: 'inbox' }
                }
                proposedReasoning={`Inbox: stub Source from ${item.file.name}`}
                onResolved={onDismiss}
              />
            )}
          </>
        )}
        {item.status === 'failed' && (
          <Button
            size="small"
            startIcon={<RefreshIcon fontSize="small" />}
            onClick={onRetry}
            aria-label={`retry upload of ${item.file.name}`}
          >
            Retry
          </Button>
        )}
        <IconButton
          size="small"
          onClick={onDismiss}
          aria-label={`dismiss ${item.file.name}`}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>
      {/* P10 review patch: per-row LinearProgress for the `uploading` state.
          Determinate when we have a `bytesUploaded`/`file.size` ratio,
          indeterminate otherwise. Lives at the bottom of the row so the
          status chip stays readable. */}
      {item.status === 'uploading' && (
        <Box sx={{ mt: 0.75 }}>
          <LinearProgress
            variant={item.bytesUploaded ? 'determinate' : 'indeterminate'}
            value={
              item.bytesUploaded && item.file.size > 0
                ? Math.min(100, (item.bytesUploaded / item.file.size) * 100)
                : undefined
            }
            aria-label={`uploading ${item.file.name}`}
          />
        </Box>
      )}
      {item.status === 'failed' && item.error && (
        <Typography
          variant="caption"
          color="error"
          sx={{ display: 'block', mt: 0.5, fontStyle: 'italic' }}
        >
          {item.error.detail || item.error.title}
        </Typography>
      )}
      {/* Story 6.3 — show currently-applied tags so the user knows what's on each row. */}
      {(item.tags?.length ?? 0) > 0 && (
        <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', mt: 0.75 }}>
          {item.tags!.map((t) => (
            <Chip key={t} label={t} size="small" variant="outlined" />
          ))}
        </Stack>
      )}
      {/* Story 6.3 P2 review patch: per-row bulk-apply error chip. Stays
          alongside an otherwise-successful staged row so users see WHICH
          item in the batch failed without losing the rest of the work. */}
      {item.bulkApplyError && (
        <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', mt: 0.75 }}>
          <Chip
            size="small"
            color="error"
            variant="outlined"
            label={`Tag apply failed: ${item.bulkApplyError.detail || item.bulkApplyError.title}`}
            aria-label={`bulk-tag failure on ${item.file.name}: ${item.bulkApplyError.detail || item.bulkApplyError.title}`}
          />
        </Stack>
      )}
    </Box>
  );
}
