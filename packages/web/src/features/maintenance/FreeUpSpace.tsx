import { useMemo, useState, type ReactNode } from 'react';
import { Alert, Box, Button, Checkbox, Chip, Stack, Typography } from '@mui/material';
import { EntityLink, Icon } from '../../ui';
import { blobContentUrl, type LastKnown, type UnreferencedBlob, type UnreferencedReport } from '../../api/blob-maintenance';
import { formatBytes } from './format';

/**
 * Story 32.7 — unused stored files, each one viewable and reattachable before
 * anything is deleted. Only the files you tick are deleted; files used
 * recently or of unknown age are listed but can't be ticked.
 */
export type UnusedRow = UnreferencedBlob & { state: 'deletable' | 'kept' | 'unknown_age'; known: LastKnown | undefined };

const PAGE = 10;

export function unusedRows(r: UnreferencedReport): UnusedRow[] {
  const k = r.last_known ?? {};
  return [
    ...r.deletable.map((b): UnusedRow => ({ ...b, state: 'deletable', known: k[b.sha256] })),
    ...r.within_grace.map((b): UnusedRow => ({ ...b, state: 'kept', known: k[b.sha256] })),
    ...r.age_unknown.map((b): UnusedRow => ({ ...b, state: 'unknown_age', known: k[b.sha256] })),
  ];
}

const TYPE_WORD: Array<[RegExp, string]> = [
  [/^image\//, 'Image'],
  [/^application\/pdf/, 'PDF'],
  [/^audio\//, 'Audio file'],
  [/^video\//, 'Video'],
  [/^text\//, 'Text file'],
];

/** The name to show: the last file name, else the type, else "File". */
export function unusedName(row: Pick<UnusedRow, 'known'>): { name: string; known: boolean } {
  if (row.known?.original_filename) return { name: row.known.original_filename, known: true };
  const word = TYPE_WORD.find(([re]) => row.known?.mime && re.test(row.known.mime))?.[1];
  return { name: word ?? 'File', known: false };
}

export function isImage(row: Pick<UnusedRow, 'known'>): boolean {
  return !!row.known?.mime?.startsWith('image/') && !/tiff|heic|heif/.test(row.known.mime);
}

function iconFor(row: UnusedRow): string {
  const m = row.known?.mime ?? '';
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf') return 'picture_as_pdf';
  if (m.startsWith('audio/')) return 'audio_file';
  if (m.startsWith('video/')) return 'movie';
  return 'description';
}

const date = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : null);

/** Story 32.8 — this copy against GitHub, for the "sync before deleting" notice. */
export interface SyncNotice {
  /** null: not known (not checked, or GitHub unreachable). */
  behind: number | null;
  ahead: number | null;
  checkedAt: string | null;
  problem: string | null;
  syncing: boolean;
  result: { severity: 'success' | 'info' | 'warning' | 'error'; text: string } | null;
  onSync: () => void;
}

export function FreeUpSpace({
  report,
  sync,
  onView,
  onReattach,
  onDelete,
}: {
  report: UnreferencedReport;
  sync?: SyncNotice | undefined;
  onView: (row: UnusedRow) => void;
  onReattach: (row: UnusedRow) => void;
  onDelete: (rows: UnusedRow[]) => void;
}) {
  const rows = useMemo(() => unusedRows(report), [report]);
  const deletable = rows.filter((r) => r.state === 'deletable');
  // Why nothing can be deleted now (the server refuses too), or null.
  const others = report.other_branches ?? 0;
  const blocked = report.off_main_branch
    ? `The data repo’s checkout is on “${report.off_main_branch}”, not main. Files used only on main look unused here, so nothing can be deleted until the checkout is back on main. Viewing and reattaching still work.`
    : others > 0
      ? `${others} other ${others === 1 ? 'branch exists' : 'branches exist'}. Files used only there would look unused, so nothing can be deleted until ${others === 1 ? 'it is' : 'they are'} discarded or merged (Branches and snapshots). Viewing and reattaching still work.`
      : null;
  const kept = rows.filter((r) => r.state === 'kept').length;
  const unknown = rows.filter((r) => r.state === 'unknown_age').length;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const chosen = deletable.filter((r) => selected.has(r.sha256));
  const shown = showAll ? rows : rows.slice(0, PAGE);
  const total = deletable.reduce((s, b) => s + b.size, 0);
  const toggle = (sha: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(sha)) n.delete(sha);
      else n.add(sha);
      return n;
    });
  const allChosen = deletable.length > 0 && chosen.length === deletable.length;
  // Not level with GitHub: newer records elsewhere may use these files (the server refuses the delete too).
  const notLevel = !!sync && ((sync.behind ?? 0) > 0 || (sync.ahead ?? 0) > 0);

  return (
    <Box component="section" aria-labelledby="maint-space" data-testid="maintenance-unused">
      <Typography id="maint-space" variant="h6" component="h2" sx={{ mb: 1.5 }}>
        Free up space
      </Typography>
      <Box sx={{ borderRadius: 'var(--radius-lg, 16px)', bgcolor: 'var(--surface)', border: '1px solid var(--border-1)', p: { xs: 1.75, sm: 2.25 } }}>
        <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
          <Icon name="cleaning_services" style={{ fontSize: 28, color: rows.length ? 'var(--primary-40)' : 'var(--fg-3)' }} aria-hidden />
          <Box sx={{ minWidth: 0 }}>
            <Typography component="p" sx={{ fontSize: 16, fontWeight: 600 }}>
              {deletable.length > 0
                ? `${deletable.length} unused ${deletable.length === 1 ? 'file' : 'files'} · ${formatBytes(total)}`
                : rows.length > 0
                  ? `Nothing to delete yet · ${rows.length} unused ${rows.length === 1 ? 'file is' : 'files are'} kept for now`
                  : 'Nothing to delete'}
            </Typography>
            <Typography variant="body2" sx={{ color: 'var(--fg-2)', mt: 0.25 }}>
              {deletable.length > 0
                ? 'No record uses these files any more. Look at each one first: reattach what you still want, then delete the rest. Deleting doesn’t change your records.'
                : rows.length > 0
                  ? `No record uses them, but they were stored or used in the last ${report.grace_days} days, so they are kept in case a record still comes. You can look at them and reattach them now.`
                  : 'Every stored file is used by a record.'}
            </Typography>
          </Box>
        </Stack>
        {!blocked && sync && <SyncBeforeDeleting sync={sync} hasRows={rows.length > 0} />}
        {blocked && (
          <Alert severity="info" sx={{ mt: 1.5 }} data-testid="maintenance-off-main">
            {blocked}
          </Alert>
        )}
        {(kept > 0 || unknown > 0) && (
          <Stack direction="row" spacing={2.25} useFlexGap sx={{ flexWrap: 'wrap', mt: 1.5, color: 'var(--fg-3)', fontSize: 13 }}>
            {kept > 0 && (
              <span>
                <Icon name="schedule" style={{ fontSize: 16, verticalAlign: -3 }} aria-hidden /> {kept} stored or used in the last {report.grace_days} days: kept until the grace period ends
              </span>
            )}
            {unknown > 0 && (
              <span>
                <Icon name="help" style={{ fontSize: 16, verticalAlign: -3 }} aria-hidden /> {unknown} of unknown age: never deleted
              </span>
            )}
          </Stack>
        )}
        {rows.length > 0 && (
          <Box sx={{ borderTop: '1px solid var(--border-1)', mt: 1.75 }}>
            {deletable.length > 0 && !blocked && (
              <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', py: 1, borderBottom: '1px solid var(--border-1)' }}>
                <Checkbox
                  size="small"
                  checked={allChosen}
                  indeterminate={chosen.length > 0 && !allChosen}
                  onChange={() => setSelected(allChosen ? new Set() : new Set(deletable.map((r) => r.sha256)))}
                  slotProps={{ input: { 'aria-label': `Select all ${deletable.length} files that can be deleted` } }}
                />
                <Typography variant="body2" sx={{ flex: 1, color: 'var(--fg-2)' }}>
                  {chosen.length} of {deletable.length} selected
                </Typography>
                <Button variant="outlined" color="error" size="small" disabled={chosen.length === 0 || !!blocked || notLevel} startIcon={<Icon name="delete" aria-hidden />} onClick={() => onDelete(chosen)}>
                  Delete {chosen.length > 0 ? `${chosen.length} ` : ''}selected…
                </Button>
              </Stack>
            )}
            {shown.map((r) => (
              <UnusedFileRow key={r.sha256} row={r} graceDays={report.grace_days} offMain={!!blocked} selected={selected.has(r.sha256)} onToggle={() => toggle(r.sha256)} onView={() => onView(r)} onReattach={() => onReattach(r)} />
            ))}
            {rows.length > PAGE && (
              <Button size="small" sx={{ mt: 1 }} onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show fewer' : `Show all ${rows.length}`}
              </Button>
            )}
          </Box>
        )}
      </Box>
    </Box>
  );
}

function UnusedFileRow({ row, graceDays, offMain, selected, onToggle, onView, onReattach }: { row: UnusedRow; graceDays: number; offMain: boolean; selected: boolean; onToggle: () => void; onView: () => void; onReattach: () => void }) {
  const { name, known } = unusedName(row);
  const [thumbFailed, setThumbFailed] = useState(false);
  const last = row.known?.last_used_by;
  // Kept until the grace period after the later of its last use and its storing ends.
  const from = Math.max(row.known?.unused_since ? Date.parse(row.known.unused_since) : 0, row.modified ? Date.parse(row.modified) : 0);
  const keptUntil = row.state === 'kept' && from > 0 ? date(new Date(from + graceDays * 86_400_000).toISOString()) : null;
  return (
    <Box
      data-testid="maintenance-unused-row"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        py: 1.5,
        borderBottom: '1px solid var(--border-1)',
        flexWrap: { xs: 'wrap', sm: 'nowrap' },
        bgcolor: selected ? 'var(--primary-95)' : undefined,
        mx: { xs: -1.75, sm: -2.25 },
        px: { xs: 1.75, sm: 2.25 },
      }}
    >
      {row.state === 'deletable' && !offMain ? (
        <Checkbox size="small" checked={selected} onChange={onToggle} slotProps={{ input: { 'aria-label': `Select ${name}` } }} />
      ) : (
        <Box sx={{ width: 38, flexShrink: 0 }} />
      )}
      <Box aria-hidden sx={{ width: 56, height: 44, borderRadius: 'var(--radius-sm)', flexShrink: 0, overflow: 'hidden', bgcolor: 'var(--surface-variant)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {(isImage(row) || !row.known?.mime) && !thumbFailed ? (
          // An unknown type is tried as a picture too; anything else falls back to an icon.
          <Box component="img" src={blobContentUrl(row.sha256)} alt="" loading="lazy" onError={() => setThumbFailed(true)} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          <Icon name={iconFor(row)} style={{ color: 'var(--fg-3)' }} />
        )}
      </Box>
      <Box sx={{ flex: { xs: '1 1 calc(100% - 130px)', sm: 1 }, minWidth: 0 }}>
        <Typography component="p" sx={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>
          {name}
          {!known && (
            <Box component="span" sx={{ fontWeight: 400, color: 'var(--fg-3)' }}>
              {' '}
              · name not known
            </Box>
          )}
          {row.state === 'kept' && <Chip size="small" label={keptUntil ? `Kept until ${keptUntil}` : 'Recent, kept'} sx={{ ml: 1 }} />}
          {row.state === 'unknown_age' && <Chip size="small" label="Unknown age, kept" sx={{ ml: 1 }} />}
        </Typography>
        <Typography variant="body2" sx={{ color: 'var(--fg-2)', mt: 0.25, fontSize: 13 }}>
          {last ? (
            <>
              Last used by {last.deleted ? <span>{last.display_name ?? 'a record'}</span> : <EntityLink id={last.id} displayName={last.display_name} />}{' '}
              <Box component="span" sx={{ color: 'var(--fg-3)' }}>
                ({last.type ?? 'record'}
                {last.deleted ? ', deleted' : ''})
              </Box>
            </>
          ) : row.known?.still_used_by && row.known.still_used_by.length > 0 ? (
            <>Replaced by a newer file in its attachment</>
          ) : (
            <>No record of where it was used</>
          )}
          {' · '}
          {formatBytes(row.size)}
          {row.known?.unused_since ? ` · unused since ${date(row.known.unused_since)}` : row.modified ? ` · stored ${date(row.modified)}` : ''}
        </Typography>
      </Box>
      <Stack direction="row" spacing={1} sx={{ ml: { xs: '50px', sm: 0 }, flexShrink: 0 }}>
        <Button size="small" startIcon={<Icon name="visibility" aria-hidden />} onClick={onView}>
          View
        </Button>
        <Button size="small" variant="outlined" startIcon={<Icon name="add_link" aria-hidden />} onClick={onReattach}>
          Reattach…
        </Button>
      </Stack>
    </Box>
  );
}

/**
 * Story 32.8 — get the latest from GitHub before deleting: files used by
 * records made on another copy look unused here until this copy has them.
 */
function SyncBeforeDeleting({ sync, hasRows }: { sync: SyncNotice; hasRows: boolean }) {
  const behind = sync.behind ?? 0;
  const ahead = sync.ahead ?? 0;
  const button = (
    <Button size="small" variant="contained" color="inherit" disabled={sync.syncing} onClick={sync.onSync} startIcon={<Icon name="sync" aria-hidden />} sx={{ whiteSpace: 'nowrap' }}>
      {sync.syncing ? 'Syncing…' : 'Sync with GitHub'}
    </Button>
  );
  let body: ReactNode;
  let severity: 'warning' | 'info' | 'success' = 'info';
  if (behind > 0 || ahead > 0) {
    severity = 'warning';
    body = (
      <>
        This copy isn’t up to date with GitHub
        {behind > 0 ? ` (${behind} new ${behind === 1 ? 'change' : 'changes'} there` : ' ('}
        {behind > 0 && ahead > 0 ? ', ' : ''}
        {ahead > 0 ? `${ahead} here not sent yet` : ''}). Files used by records made on another copy look unused here, so nothing can be deleted until you sync.
      </>
    );
  } else if (sync.behind === null || sync.problem) {
    body = <>Couldn’t check GitHub{sync.problem ? ` (${sync.problem})` : ''}. Before deleting anything, sync with GitHub so records made on your other copies are here.</>;
  } else {
    if (!hasRows) return null;
    severity = 'success';
    body = <>Up to date with GitHub{sync.checkedAt ? ` (checked ${new Date(sync.checkedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })})` : ''}, so the list above is complete.</>;
  }
  return (
    <Stack spacing={1} sx={{ mt: 1.5 }}>
      <Alert severity={severity} data-testid="maintenance-sync" action={severity === 'success' ? undefined : button} sx={{ alignItems: 'center' }}>
        {body}
      </Alert>
      {sync.result && (
        <Alert severity={sync.result.severity} data-testid="maintenance-sync-result">
          {sync.result.text}
        </Alert>
      )}
    </Stack>
  );
}
