import { useState } from 'react';
import { Box, Chip, Tooltip, useMediaQuery, useTheme } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { getHealth, type OutboxStatus } from '../api/health';
import { Icon } from '../ui';

/**
 * The header chip for files on their way to file storage. Uploads
 * are stored on this server at once and sent to file storage in the
 * background; the chip shows that backlog:
 * - "Sending N files to storage" (neutral) while storage is reachable;
 * - "N files waiting: storage unreachable" (warning) while it is not (or
 *   the queue is paused);
 * - "N files waiting to retry" (warning) while storage answers but every
 *   waiting file is backing off after a failed send (nothing is moving);
 * - "N uploads stuck" (error) when storage refuses some files or their
 *   bytes no longer match, with the reason in the tooltip.
 * Hidden when nothing waits. Polls `/api/health`: every 30 s, every 5 s
 * while something is queued.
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
  return {
    ...ob,
    pending: count(ob.pending),
    failed: count(ob.failed),
    online: ob.online !== false,
    in_flight: count(ob.in_flight),
    stuck: count(ob.stuck),
    retrying: count(ob.retrying),
    sent_last_10_min: count(ob.sent_last_10_min),
  };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export interface UploadQueueChipState {
  tone: 'stuck' | 'offline' | 'retrying' | 'sending';
  label: string;
  /** The count alone, for phone widths (the full words are in the tooltip and the accessible name). */
  short: string;
  icon: string;
  lines: string[];
}

/** The chip's words for a queue state; null when there is nothing to show. */
export function uploadQueueChipState(ob: OutboxStatus): UploadQueueChipState | null {
  if (ob.pending === 0 && ob.failed === 0) return null;
  const stuckQueued = ob.stuck ?? 0;
  const stuck = stuckQueued + ob.failed;
  const since = ob.oldest ? `Waiting since ${new Date(ob.oldest).toLocaleString()}.` : null;
  const present = (lines: Array<string | null>): string[] => lines.filter((l): l is string => l !== null);
  if (stuck > 0) {
    const others = ob.pending - stuckQueued;
    return {
      tone: 'stuck',
      label: `${plural(stuck, 'upload', 'uploads')} stuck`,
      short: String(stuck),
      icon: 'error',
      lines: present([
        stuckQueued > 0 ? `File storage keeps refusing ${plural(stuckQueued, 'file', 'files')}; they stay on this server and are retried every few minutes.` : null,
        ob.stuck_reason ? `Reason: ${ob.stuck_reason}` : null,
        ob.failed > 0 ? `${plural(ob.failed, 'file no longer matches', 'files no longer match')} its checksum and ${ob.failed === 1 ? 'was' : 'were'} set aside (blob-outbox/failed); see the blob store guide.` : null,
        others > 0 ? `${plural(others, 'other file is', 'other files are')} on the way.` : null,
        'Storage maintenance lists the stuck files.',
      ]),
    };
  }
  // Paused (the whole queue waits out an outage): never "Sending".
  if (!ob.online || ob.next_attempt) {
    return {
      tone: 'offline',
      label: `${plural(ob.pending, 'file', 'files')} waiting: storage unreachable`,
      short: String(ob.pending),
      icon: 'cloud_off',
      lines: present([
        'File storage is unreachable. The files are safe on this server and are sent when it is back.',
        since,
        ob.last_error ? `Last problem: ${ob.last_error}` : null,
      ]),
    };
  }
  // Storage answers, but nothing is being sent and every waiting file is backing off after a failure.
  const retrying = ob.retrying ?? 0;
  if ((ob.in_flight ?? 0) === 0 && retrying > 0 && retrying >= ob.pending - stuckQueued) {
    return {
      tone: 'retrying',
      label: `${plural(ob.pending, 'file', 'files')} waiting to retry`,
      short: String(ob.pending),
      icon: 'schedule',
      lines: present([
        'Sending failed for now; the files are safe on this server and are tried again shortly.',
        since,
      ]),
    };
  }
  return {
    tone: 'sending',
    label: `Sending ${plural(ob.pending, 'file', 'files')} to storage`,
    short: String(ob.pending),
    icon: 'cloud_upload',
    lines: present([
      'Stored on this server and usable now; being sent to file storage in the background.',
      (ob.sent_last_10_min ?? 0) > 0 ? `${ob.sent_last_10_min} sent in the last 10 minutes.` : null,
      since,
    ]),
  };
}

export function UploadQueueChip() {
  const ob = useOutboxStatus();
  const below = useTheme().breakpoints.down;
  const phone = useMediaQuery(below('sm'));
  const touch = useMediaQuery(below('md'));
  const [open, setOpen] = useState(false);
  const state = ob ? uploadQueueChipState(ob) : null;
  if (!state) return null;
  // Phones: the count only (the header must not overflow); the words are in the tooltip (tap, click or focus).
  const tip = phone ? [state.label, ...state.lines] : state.lines;
  return (
    // A polite live region: a change to "stuck" or "unreachable" is announced.
    <Box role="status" aria-live="polite" sx={{ display: 'inline-flex', alignSelf: 'center' }}>
      <Tooltip
        open={open}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
        enterTouchDelay={0}
        title={<span style={{ whiteSpace: 'pre-line' }}>{tip.join('\n')}</span>}
      >
        <Chip
          size="small"
          color={state.tone === 'stuck' ? 'error' : state.tone === 'offline' || state.tone === 'retrying' ? 'warning' : 'default'}
          variant="outlined"
          data-testid="upload-queue-chip"
          data-tone={state.tone}
          // A button that shows the details (tap on phones, click or Enter elsewhere).
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={`${state.label}. ${state.lines.join(' ')}`}
          icon={<Icon name={state.icon} style={{ fontSize: 18 }} />}
          label={phone ? state.short : state.label}
          // Touch targets are at least 40 x 40 px below md.
          sx={touch ? { minHeight: 40, minWidth: 40, borderRadius: 'var(--radius-full)' } : undefined}
        />
      </Tooltip>
    </Box>
  );
}
