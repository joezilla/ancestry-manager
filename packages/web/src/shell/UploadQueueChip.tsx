import { Chip, Tooltip } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { getHealth, type OutboxStatus } from '../api/health';

/**
 * Story 26.3 — "N uploads waiting" in the app header, shown only while files
 * wait to upload to the blob store (or were refused by it). Polls
 * `/api/health`: every 30 s, every 5 s while something is queued.
 */
export function useOutboxStatus(): OutboxStatus | null {
  const q = useQuery({
    queryKey: ['health'],
    queryFn: async () => (await getHealth()).data ?? null,
    refetchInterval: (query) => ((query.state.data?.blob_store?.outbox?.pending ?? 0) > 0 ? 5_000 : 30_000),
    staleTime: 4_000,
    retry: false,
  });
  // No stale chip while health is failing: it describes the queue as last known, which may be gone.
  if (q.isError) return null;
  const ob = q.data?.blob_store?.outbox;
  if (!ob) return null;
  const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  return { ...ob, pending: count(ob.pending), failed: count(ob.failed), online: ob.online !== false };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function UploadQueueChip() {
  const ob = useOutboxStatus();
  if (!ob || (ob.pending === 0 && ob.failed === 0)) return null;
  const label =
    ob.failed > 0
      ? `${plural(ob.failed, 'upload', 'uploads')} failed${ob.pending > 0 ? `, ${ob.pending} waiting` : ''}`
      : `${plural(ob.pending, 'upload', 'uploads')} waiting`;
  const lines = [
    ob.online ? 'Uploading to file storage…' : 'Offline: files upload when file storage is reachable again.',
    ob.oldest ? `Waiting since ${new Date(ob.oldest).toLocaleString()}.` : null,
    ob.last_error ? `Last problem: ${ob.last_error}` : null,
    ob.failed > 0 ? 'Some files were refused by file storage and kept aside (blob-outbox/failed); see the blob store guide.' : null,
  ].filter((l): l is string => l !== null);
  return (
    <Tooltip title={<span style={{ whiteSpace: 'pre-line' }}>{lines.join('\n')}</span>}>
      <Chip
        size="small"
        color={ob.failed > 0 ? 'error' : 'warning'}
        variant="outlined"
        aria-label={`${label}. ${lines.join(' ')}`}
        icon={
          <span className="material-symbols-rounded" aria-hidden="true" style={{ fontSize: 18 }}>
            {ob.online ? 'cloud_upload' : 'cloud_off'}
          </span>
        }
        label={label}
        sx={{ alignSelf: 'center' }}
      />
    </Tooltip>
  );
}
