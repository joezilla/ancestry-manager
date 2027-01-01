import { useRef, useState, type ReactNode } from 'react';
import { Alert, Box, Button, Chip, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from '../../ui/Link';
import { EntityLink, Icon, IdCopy, entityHref, recordType } from '../../ui';
import { uploadAttachment } from '../../api/entities';
import { verifyBlob, type AttachmentInfo, type BlobAuditReport, type UsedBy } from '../../api/blob-maintenance';
import { formatBytes } from './format';

/**
 * Story 32.7 — one card per file that needs attention: the file by name, the
 * records that use it by name, the problem in plain words, and the fixes.
 */
export type Problem =
  | { kind: 'missing'; attachmentId: string; sha256: string }
  | { kind: 'size'; attachmentId: string; sha256: string; recordSize: number; storedSize: number }
  | { kind: 'invalid'; attachmentId: string; detail: string };

export function problemsOf(audit: BlobAuditReport): Problem[] {
  return [
    ...audit.missing_blobs.map((m): Problem => ({ kind: 'missing', attachmentId: m.attachment_id, sha256: m.sha256 })),
    ...audit.size_mismatches.map((m): Problem => ({ kind: 'size', attachmentId: m.attachment_id, sha256: m.sha256, recordSize: m.record_size, storedSize: m.stored_size })),
    ...audit.invalid_records.map((m): Problem => ({ kind: 'invalid', attachmentId: m.attachment_id, detail: m.problem })),
  ];
}

const LABEL: Record<Problem['kind'], { text: string; color: 'error' | 'warning' }> = {
  missing: { text: 'Missing from the store', color: 'error' },
  size: { text: 'Size doesn’t match', color: 'warning' },
  invalid: { text: 'Record can’t be read', color: 'warning' },
};

export function NeedsAttention({ problems, attachments, onFixed }: { problems: Problem[]; attachments: Record<string, AttachmentInfo>; onFixed: () => void }) {
  if (problems.length === 0) return null;
  return (
    <Box component="section" aria-labelledby="maint-attention" data-testid="maintenance-attention">
      <Typography id="maint-attention" variant="h6" component="h2" sx={{ mb: 1.5, scrollMarginTop: 'var(--sh-sticky-top, 80px)' }}>
        Needs attention <Box component="span" sx={{ color: 'var(--fg-3)', fontWeight: 400 }}>· {problems.length}</Box>
      </Typography>
      <Stack spacing={1.5}>
        {problems.map((p) => (
          <ProblemCard key={`${p.kind}-${p.attachmentId}`} problem={p} info={attachments[p.attachmentId]} onFixed={onFixed} />
        ))}
      </Stack>
    </Box>
  );
}

function UsedByLine({ usedBy }: { usedBy: UsedBy[] }) {
  if (usedBy.length === 0) return <>Not attached to any record.</>;
  return (
    <>
      Used by{' '}
      {usedBy.map((u, n) => (
        <span key={`${u.id}-${u.role ?? ''}`}>
          {n > 0 ? (n === usedBy.length - 1 ? ' and ' : ', ') : ''}
          <EntityLink id={u.id} displayName={u.display_name} />{' '}
          <Box component="span" sx={{ color: 'var(--fg-3)' }}>
            ({u.type ?? recordType(u.id)})
          </Box>
        </span>
      ))}
    </>
  );
}

function ProblemCard({ problem, info, onFixed }: { problem: Problem; info: AttachmentInfo | undefined; onFixed: () => void }) {
  const usedBy = info?.used_by ?? [];
  const first = usedBy.find((u) => entityHref(u.id));
  const name = info?.name || 'Unknown attachment';
  const label = LABEL[problem.kind];
  const [note, setNote] = useState<{ severity: 'success' | 'warning' | 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const reupload = async (file: File) => {
    if (problem.kind !== 'missing') return;
    setBusy(true);
    setNote(null);
    try {
      const up = (await uploadAttachment(file)).data;
      if (up.sha256 === problem.sha256) {
        setNote({ severity: 'success', text: 'The file is back in the store.' });
        onFixed();
      } else {
        setNote({ severity: 'warning', text: 'That is a different file (its contents don’t match what the record expects), so nothing was fixed. The copy you uploaded is unused and will show under “Free up space”.' });
      }
    } catch (err) {
      setNote({ severity: 'error', text: `Upload failed: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    if (problem.kind !== 'size') return;
    setBusy(true);
    setNote(null);
    try {
      const r = (await verifyBlob(problem.sha256)).data;
      if (r.ok) setNote({ severity: 'info', text: `The stored copy is intact (${formatBytes(r.size ?? 0)}): nothing is lost, only the size written in the record is wrong.` });
      else if (r.problem === 'hash_mismatch') setNote({ severity: 'error', text: 'The stored copy is damaged (its contents don’t match). Upload the original again from the record’s page.' });
      else setNote({ severity: 'error', text: r.problem === 'not_stored' ? 'The file is no longer in the store.' : `The file could not be read: ${r.detail ?? 'unknown error'}` });
    } catch (err) {
      setNote({ severity: 'error', text: `Check failed: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  let explanation: ReactNode;
  if (problem.kind === 'missing') explanation = 'The record points to a file the store doesn’t have, so it can’t open. Upload the original again; it is matched by its contents, so any copy of the same file works.';
  else if (problem.kind === 'size') explanation = `The store has ${formatBytes(problem.storedSize)}, the record expects ${formatBytes(problem.recordSize)}. Check the stored copy to see which one is wrong.`;
  else explanation = `The attachment record has a problem: ${problem.detail}.`;

  return (
    <Box
      data-testid="maintenance-problem"
      sx={{ borderRadius: 'var(--radius-lg, 16px)', bgcolor: 'var(--surface)', border: '1px solid var(--border-1)', p: { xs: 1.75, sm: 2.25 }, display: 'flex', gap: 2, alignItems: 'flex-start' }}
    >
      <Icon name={problem.kind === 'missing' ? 'broken_image' : 'report'} style={{ fontSize: 28, color: label.color === 'error' ? 'var(--error)' : 'var(--secondary-40)' }} aria-hidden />
      <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography component="span" sx={{ fontSize: 16, fontWeight: 600, overflowWrap: 'anywhere' }}>
            {name}
          </Typography>
          <IdCopy id={problem.attachmentId} />
          <Chip size="small" color={label.color} variant="outlined" label={label.text} />
        </Stack>
        <Typography variant="body2" sx={{ color: 'var(--fg-2)' }}>
          <UsedByLine usedBy={usedBy} />
        </Typography>
        <Typography variant="body2" sx={{ color: 'var(--fg-2)' }}>
          {explanation}
        </Typography>
        {note && (
          <Alert severity={note.severity} sx={{ mt: 0.5 }} data-testid="maintenance-problem-note">
            {note.text}
          </Alert>
        )}
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mt: 0.75 }}>
          {problem.kind === 'missing' && (
            <>
              <input ref={fileInput} type="file" hidden data-testid="maintenance-reupload-input" onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void reupload(f);
              }} />
              <Button variant="contained" size="small" disabled={busy} startIcon={<Icon name="upload" aria-hidden />} onClick={() => fileInput.current?.click()}>
                {busy ? 'Uploading…' : 'Upload the file again'}
              </Button>
            </>
          )}
          {problem.kind === 'size' && (
            <Button variant="contained" size="small" disabled={busy} startIcon={<Icon name="fact_check" aria-hidden />} onClick={() => void check()}>
              {busy ? 'Checking…' : 'Check the stored copy'}
            </Button>
          )}
          {first && (
            <Button component={RouterLink} to={entityHref(first.id)!} variant="outlined" size="small" startIcon={<Icon name="open_in_new" aria-hidden />}>
              Open the {first.type ?? recordType(first.id)}
            </Button>
          )}
        </Stack>
      </Stack>
    </Box>
  );
}
