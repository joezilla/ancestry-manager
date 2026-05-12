import { Box, Button, Chip, IconButton, Stack, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import RefreshIcon from '@mui/icons-material/Refresh';
import { PendingReviewChip } from '../person/PendingReviewChip';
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
}

export function InboxItemCard({ item, onRetry, onDismiss }: InboxItemCardProps) {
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
            {item.imageLocalPath ? ` → ${item.imageLocalPath}` : ''}
          </Typography>
        </Box>
        <Chip
          size="small"
          label={STATUS_LABEL[item.status]}
          color={STATUS_COLOR[item.status]}
          variant={item.status === 'staged' ? 'filled' : 'outlined'}
        />
        {item.status === 'staged' && item.requestId && (
          <PendingReviewChip
            requestId={item.requestId}
            scope={{ entityType: 'source', entityId: 'inbox' }}
            proposedReasoning={`Inbox: stub Source from ${item.file.name}`}
            onResolved={onDismiss}
          />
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
      {item.status === 'failed' && item.error && (
        <Typography
          variant="caption"
          color="error"
          sx={{ display: 'block', mt: 0.5, fontStyle: 'italic' }}
        >
          {item.error.detail || item.error.title}
        </Typography>
      )}
    </Box>
  );
}
