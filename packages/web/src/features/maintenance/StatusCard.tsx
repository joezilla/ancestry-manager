import { Box, Link, Stack, Typography } from '@mui/material';
import type { BlobQueueItem, OutboxStatus } from '../../api/health';
import { EntityLink, IdCopy, Icon } from '../../ui';
import { formatRelativeTime } from '../../ui/format-relative-time';
import { formatBytes } from './format';

/**
 * The answer first: are all files there, and is there anything
 * to do. Amber with the count when files need attention, green when all is
 * well, and a row of figures under it. With file storage (S3) the figures
 * include the upload queue (waiting, sending, stuck, bytes, oldest, the
 * last-10-minutes rate) and the stuck files are listed by name.
 */
export function StatusCard({
  problems,
  intactFiles,
  checkedFiles,
  records,
  storedFiles,
  storedBytes,
  queued,
  freeable,
  outbox,
  stuckFiles = [],
}: {
  problems: number;
  intactFiles: number;
  checkedFiles: number;
  records: number;
  storedFiles: number;
  storedBytes: number;
  queued: number;
  freeable: number;
  /** The upload queue from `/api/health` (S3 only). */
  outbox?: OutboxStatus | null | undefined;
  /** Stuck files from `/api/blob_queue?names=1`. */
  stuckFiles?: BlobQueueItem[] | undefined;
}) {
  const bad = problems > 0;
  const headline = bad ? `${problems} ${problems === 1 ? 'file needs' : 'files need'} attention` : `All ${checkedFiles.toLocaleString()} files are stored and intact`;
  const detail = [
    bad ? `${intactFiles.toLocaleString()} of ${checkedFiles.toLocaleString()} stored files are intact.` : 'Nothing needs attention.',
    queued > 0 ? `${queued} waiting to upload.` : 'Nothing is waiting to upload.',
    freeable > 0 ? `You can free ${formatBytes(freeable)}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const queueTiles: Array<[string, string, boolean?]> = outbox
    ? (() => {
        // The three add up to `pending` (a stuck file being retried counts as stuck, not as sending).
        const sending = outbox.in_flight ?? 0;
        const stuck = outbox.stuck ?? 0;
        const waiting = Math.max(0, outbox.pending - sending - stuck);
        const tiles: Array<[string, string, boolean?]> = [
          [waiting.toLocaleString(), 'waiting to upload'],
          [sending.toLocaleString(), 'sending now'],
          [stuck.toLocaleString(), 'stuck', stuck > 0],
        ];
        // Set aside (checksum mismatch, blob-outbox/failed): not in the queue, so a figure of its own.
        if (outbox.failed > 0) tiles.push([outbox.failed.toLocaleString(), 'set aside (checksum)', true]);
        return [
          ...tiles,
          [formatBytes(outbox.bytes), 'waiting in all'],
          [outbox.oldest ? formatRelativeTime(outbox.oldest) : '—', 'oldest waiting'],
          [(outbox.sent_last_10_min ?? 0).toLocaleString(), 'sent in the last 10 min'],
        ];
      })()
    : [[queued.toLocaleString(), 'waiting to upload']];
  const tiles: Array<[string, string, boolean?]> = [
    [records.toLocaleString(), 'attachment records'],
    [storedFiles.toLocaleString(), 'files in the store'],
    [formatBytes(storedBytes), 'space used'],
    ...queueTiles,
    [freeable > 0 ? formatBytes(freeable) : '0 MB', 'can be freed', freeable > 0],
  ];
  return (
    <Box
      component="section"
      aria-label="Status"
      data-testid="maintenance-status"
      data-state={bad ? 'attention' : 'ok'}
      sx={{
        borderRadius: 'var(--radius-xl)',
        bgcolor: bad ? 'var(--warning-container)' : 'var(--success-container)',
        border: '1px solid var(--border-1)',
        p: { xs: 2, sm: 2.5 },
      }}
    >
      <Stack direction="row" spacing={1.75} sx={{ alignItems: 'flex-start' }}>
        <Icon name={bad ? 'error' : 'verified'} filled style={{ fontSize: 32, color: bad ? 'var(--secondary-30)' : 'var(--primary-40)' }} aria-hidden />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="p" sx={{ fontSize: { xs: 17, sm: 22 }, fontWeight: 600 }}>
            {headline}
          </Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-2)', mt: 0.25 }}>
            {detail}
          </Typography>
        </Box>
        {bad && (
          <Link href="#maint-attention" underline="hover" sx={{ display: { xs: 'none', sm: 'inline-flex' }, alignItems: 'center', gap: 0.5, fontWeight: 600, fontSize: 14, pt: 0.5, whiteSpace: 'nowrap' }}>
            See what to do
            <Icon name="arrow_downward" style={{ fontSize: 18 }} aria-hidden />
          </Link>
        )}
      </Stack>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.25, mt: 2 }}>
        {tiles.map(([n, label, accent]) => (
          <Box key={label} sx={{ flex: { xs: '1 1 40%', sm: '1 1 150px' }, minWidth: 0, p: { xs: 1.25, sm: 1.75 }, borderRadius: 'var(--radius-md)', bgcolor: 'var(--surface)', border: '1px solid var(--border-1)' }}>
            <Typography component="p" sx={{ fontSize: { xs: 18, sm: 24 }, fontWeight: 600, lineHeight: 1.2, color: accent ? 'var(--primary-40)' : undefined }}>
              {n}
            </Typography>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
              {label}
            </Typography>
          </Box>
        ))}
      </Box>
      {stuckFiles.length > 0 && (
        <Box component="section" aria-label="Stuck uploads" data-testid="maintenance-stuck" sx={{ mt: 2 }}>
          <Typography component="h2" sx={{ fontSize: 15, fontWeight: 600 }}>
            Stuck uploads
          </Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-2)', mb: 1 }}>
            File storage keeps refusing these. They stay on this server, are served from here and are retried every few minutes; fix the cause (keys, bucket policy, size limit) and they go up on their own.
          </Typography>
          <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {stuckFiles.map((f) => (
              <Box component="li" key={f.sha256} sx={{ p: 1.25, borderRadius: 'var(--radius-md)', bgcolor: 'var(--surface)', border: '1px solid var(--border-1)', minWidth: 0 }}>
                <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', minWidth: 0 }}>
                  <Box sx={{ minWidth: 0, overflowWrap: 'anywhere', fontWeight: 600, fontSize: 14 }}>
                    {f.attachment_id ? <EntityLink id={f.attachment_id} displayName={f.name ?? null} /> : (f.name ?? 'File not attached yet')}
                  </Box>
                  <IdCopy id={f.attachment_id ?? f.sha256} />
                </Stack>
                <Typography variant="caption" component="p" sx={{ color: 'var(--fg-3)', overflowWrap: 'anywhere' }}>
                  {formatBytes(f.size)}
                  {f.attempts ? ` · tried ${f.attempts} ${f.attempts === 1 ? 'time' : 'times'}` : ''}
                  {f.last_error ? ` · ${f.last_error}` : ''}
                </Typography>
              </Box>
            ))}
          </Stack>
        </Box>
      )}
    </Box>
  );
}
