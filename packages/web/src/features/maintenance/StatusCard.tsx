import { Box, Link, Stack, Typography } from '@mui/material';
import { Icon } from '../../ui';
import { formatBytes } from './format';

/**
 * Story 32.7 — the answer first: are all files there, and is there anything
 * to do. Amber with the count when files need attention, green when all is
 * well, and a row of figures under it.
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
}: {
  problems: number;
  intactFiles: number;
  checkedFiles: number;
  records: number;
  storedFiles: number;
  storedBytes: number;
  queued: number;
  freeable: number;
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
  const tiles: Array<[string, string, boolean?]> = [
    [records.toLocaleString(), 'attachment records'],
    [storedFiles.toLocaleString(), 'files in the store'],
    [formatBytes(storedBytes), 'space used'],
    [queued.toLocaleString(), 'waiting to upload'],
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
    </Box>
  );
}
