import { Box, Tooltip } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { getBlobQueue } from '../../api/health';
import { useOutboxStatus } from '../../shell/UploadQueueChip';

/**
 * Story 26.4b — which files are still waiting to upload to the blob store.
 *
 * Rides on the header chip's `['health']` query (no extra polling when the
 * outbox is empty, when there is no store, or with the local driver, which has
 * no outbox). Only while health reports pending uploads does it fetch the
 * list of queued sha256s, every 5 s, and stop again once they are gone.
 * A failing list hides the badges (never an error on a tile).
 */
export function useQueuedBlobs(): ReadonlySet<string> {
  const outbox = useOutboxStatus();
  const pending = (outbox?.pending ?? 0) > 0;
  const q = useQuery({
    queryKey: ['blob-queue'],
    queryFn: async () => (await getBlobQueue()).data,
    enabled: pending,
    refetchInterval: pending ? 5_000 : false,
    staleTime: 4_000,
    retry: false,
  });
  if (!pending || q.isError || !q.data) return EMPTY;
  return new Set(q.data.queued.map((b) => b.sha256));
}

const EMPTY: ReadonlySet<string> = new Set();

/** A small "waiting to upload" marker for a tile or row; renders nothing unless `sha256` is queued. */
export function UploadPendingBadge({ sha256, overlay = false, small = false }: { sha256: string | null | undefined; overlay?: boolean; small?: boolean }) {
  if (!sha256) return null;
  return <QueuedMarker sha256={sha256} overlay={overlay} small={small} />;
}

function QueuedMarker({ sha256, overlay, small }: { sha256: string; overlay: boolean; small: boolean }) {
  const queued = useQueuedBlobs();
  if (!queued.has(sha256)) return null;
  const label = 'Waiting to upload to file storage';
  return (
    <Tooltip title={`${label}. It is kept on this computer until then.`}>
      <Box
        role="status"
        aria-label={label}
        data-testid="upload-pending-badge"
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: small ? 14 : 24,
          height: small ? 14 : 24,
          borderRadius: 999,
          backgroundColor: 'var(--warning-95, #fff4e5)',
          color: 'var(--warning-40, #b26a00)',
          border: '1px solid var(--warning-80, #ffcc80)',
          ...(overlay ? { position: 'absolute', top: small ? 1 : 6, left: small ? 1 : 6, zIndex: 1 } : { flexShrink: 0 }),
        }}
      >
        <span className="material-symbols-rounded" aria-hidden="true" style={{ fontSize: small ? 10 : 16 }}>
          cloud_upload
        </span>
      </Box>
    </Tooltip>
  );
}
