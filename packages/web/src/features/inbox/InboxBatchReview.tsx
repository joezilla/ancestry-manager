import { useState } from 'react';
import { Button, Stack, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { ProblemDetailsDisplay } from '../../ui';
import { bulkApproveStagedWrites, bulkRejectStagedWrites } from '../../api/entities';

/**
 * Story 26.4b — approve or reject an inbox item's batch as one unit: the
 * blob flow stages three writes (create_attachment, create_source,
 * attach_to_entity) that only make sense together. Bulk approve applies them
 * in dependency order on the server.
 */
export function InboxBatchReview({
  requestIds,
  fileName,
  onResolved,
}: {
  requestIds: readonly string[];
  fileName: string;
  onResolved?: () => void;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<'approved' | 'rejected' | null>(null);

  const run = async (action: 'approve' | 'reject') => {
    setBusy(action);
    setError(null);
    try {
      const args = { staged_request_ids: [...requestIds], human_reasoning: `Inbox: ${action === 'approve' ? 'approved' : 'rejected'} ${fileName}` };
      const res = action === 'approve' ? await bulkApproveStagedWrites(args) : await bulkRejectStagedWrites(args);
      // Already resolved elsewhere (review queue, an earlier partial run) counts as done.
      const failed = res.data.per_item.filter((i) => i.status === 'failed');
      for (const key of [['staged-writes'], ['review-queue'], ['source'], ['sources'], ['attachment']]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
      if (failed.length > 0) {
        setError(
          new Error(
            `${failed.length} of ${requestIds.length} changes could not be ${action === 'approve' ? 'approved' : 'rejected'}${
              action === 'approve' ? ' (the others were applied; the source may be missing its scan until you fix it)' : ''
            }; see the review queue.`,
          ),
        );
        return;
      }
      setDone(action === 'approve' ? 'approved' : 'rejected');
      onResolved?.();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  if (done) {
    return (
      <Typography variant="caption" color="text.secondary" data-testid="inbox-batch-review">
        {done === 'approved' ? 'Approved' : 'Rejected'}
      </Typography>
    );
  }
  return (
    <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }} data-testid="inbox-batch-review">
      <Button size="small" variant="contained" disabled={busy !== null} onClick={() => void run('approve')} aria-label={`approve ${fileName}`}>
        {busy === 'approve' ? 'Approving…' : 'Approve'}
      </Button>
      <Button size="small" disabled={busy !== null} onClick={() => void run('reject')} aria-label={`reject ${fileName}`}>
        {busy === 'reject' ? 'Rejecting…' : 'Reject'}
      </Button>
      {error !== null && <ProblemDetailsDisplay error={error} />}
    </Stack>
  );
}
