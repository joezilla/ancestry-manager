import { useState } from 'react';
import { Alert, Box, Button, Skeleton, Stack, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EntityLink, Icon, ProblemDetailsDisplay } from '../../ui';
import { formatRelativeTime } from '../../ui/format-relative-time';
import { getBlobQueue, getHealth } from '../../api/health';
import { useOutboxStatus } from '../../shell/UploadQueueChip';
import {
  blobMaintenanceKeys,
  deleteUnreferencedBlobsInBatches,
  getBlobAudit,
  getUnreferencedBlobs,
  type DeleteUnreferencedResult,
} from '../../api/blob-maintenance';
import { DeleteUnusedFilesDialog } from './DeleteUnusedFilesDialog';
import { DuplicateUploads } from './DuplicateUploads';
import { FreeUpSpace, unusedName, type UnusedRow } from './FreeUpSpace';
import { dataSyncKey, getSyncStatus, syncOutcomeText } from '../../api/data-sync';
import { useSyncNow } from '../settings/GitHubSyncPanel';
import { NeedsAttention, problemsOf } from './NeedsAttention';
import { StatusCard } from './StatusCard';
import { UnusedFileDialog } from './UnusedFileDialog';
import { formatBytes } from './format';

/**
 * Storage maintenance, overview first:
 * a status card (all good, or how many files need attention), then one card
 * per problem with its fix, then the unused files (each viewable and
 * reattachable; only ticked ones are deleted), then files uploaded more than
 * once. Files and records are shown by name. Human-only: the routes behind it
 * are not MCP tools. Re-hashing every file (`--verify`) stays on the command line.
 */
export function MaintenancePage() {
  const health = useQuery({ queryKey: ['health'], queryFn: async () => (await getHealth()).data ?? null, staleTime: 4_000, retry: false });
  const configured = health.data?.blob_store?.configured === true;

  return (
    <Box sx={{ maxWidth: 1120, mx: 'auto', px: { xs: 2, md: 4 }, py: 3 }} data-testid="maintenance-page">
      <Typography variant="h4" component="h1">
        Storage maintenance
      </Typography>
      <Typography variant="body2" sx={{ color: 'var(--fg-2)', mt: 0.5, mb: 2.5 }}>
        The files behind your attachments (scans, PDFs and photos), checked against your file store.
      </Typography>
      {health.isLoading ? (
        <Skeleton variant="rectangular" height={120} />
      ) : health.isError ? (
        <ProblemDetailsDisplay error={health.error} />
      ) : !configured ? (
        <Alert severity="info" data-testid="maintenance-no-store">
          Files are kept in git; there is no blob store to check or clean up. See the blob store guide to set one up.
        </Alert>
      ) : (
        <StoreMaintenance />
      )}
    </Box>
  );
}

function StoreMaintenance() {
  const queryClient = useQueryClient();
  const audit = useQuery({ queryKey: blobMaintenanceKeys.audit, queryFn: async () => (await getBlobAudit()).data });
  const unref = useQuery({ queryKey: blobMaintenanceKeys.unreferenced, queryFn: async () => (await getUnreferencedBlobs()).data });
  // The list shown in the dialog is a snapshot taken when it opened: a refetch
  // while it is open must not change what the user confirmed.
  const [confirming, setConfirming] = useState<UnusedRow[] | null>(null);
  const [result, setResult] = useState<DeleteUnreferencedResult | null>(null);
  const [viewing, setViewing] = useState<{ row: UnusedRow; mode: 'view' | 'reattach' } | null>(null);
  const [attached, setAttached] = useState<{ id: string; name: string | null; file: string } | null>(null);
  const del = useMutation({
    mutationFn: (shas: string[]) => deleteUnreferencedBlobsInBatches(shas),
    onSuccess: (r) => {
      setResult(r);
      setConfirming(null);
      void queryClient.invalidateQueries({ queryKey: ['blob-maintenance'] });
    },
  });
  // Where this copy stands against GitHub (asks GitHub; shared with the header cue).
  const syncStatus = useQuery({ queryKey: [...dataSyncKey, 'checked'], queryFn: ({ signal }) => getSyncStatus(true, { signal }), staleTime: 60_000, retry: false });
  const syncNow = useSyncNow();
  // The upload queue (S3): figures from health, stuck files by name only when there are any.
  const outbox = useOutboxStatus();
  const stuckCount = outbox?.stuck ?? 0;
  const stuckList = useQuery({
    // Keyed by the count, so the list follows the figure when files get stuck or go through.
    queryKey: ['blob-queue', 'names', stuckCount],
    queryFn: async () => (await getBlobQueue({ names: true })).data ?? null,
    enabled: stuckCount > 0,
    staleTime: 5_000,
    retry: false,
  });
  const refresh = () => {
    setResult(null);
    setAttached(null);
    syncNow.reset();
    void queryClient.invalidateQueries({ queryKey: ['blob-maintenance'] });
    void queryClient.invalidateQueries({ queryKey: dataSyncKey });
  };

  if (audit.isLoading || unref.isLoading) return <Skeleton variant="rectangular" height={160} sx={{ borderRadius: 'var(--radius-xl)' }} />;
  if (audit.isError) return <ProblemDetailsDisplay error={audit.error} />;
  if (!audit.data) return null;

  const a = audit.data;
  const problems = problemsOf(a);
  const names = a.attachments ?? {};
  const deletable = unref.data?.deletable ?? [];
  const freeable = deletable.reduce((s, b) => s + b.size, 0);
  const checked = a.totals.blob_records;
  const broken = new Set(problems.filter((p) => p.kind !== 'invalid').map((p) => p.attachmentId)).size;

  return (
    <Stack spacing={3.5}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', justifyContent: 'flex-end', mt: -1 }}>
        <Typography variant="body2" sx={{ color: 'var(--fg-3)' }} aria-live="polite">
          {audit.isFetching || unref.isFetching ? 'Checking…' : `Checked ${formatRelativeTime(new Date(audit.dataUpdatedAt).toISOString())}`}
        </Typography>
        <Button variant="outlined" size="small" onClick={refresh} disabled={audit.isFetching || unref.isFetching} startIcon={<Icon name="refresh" aria-hidden />}>
          Check again
        </Button>
      </Stack>

      <StatusCard
        problems={problems.length}
        intactFiles={Math.max(0, checked - broken)}
        checkedFiles={checked}
        records={a.totals.records}
        storedFiles={a.totals.stored_blobs}
        storedBytes={a.totals.stored_bytes}
        queued={a.totals.queued}
        freeable={freeable}
        outbox={outbox}
        stuckFiles={stuckCount > 0 ? (stuckList.data?.stuck ?? (stuckList.data?.queued ?? []).filter((q) => q.state === 'stuck')) : []}
      />

      <NeedsAttention problems={problems} attachments={names} onFixed={refresh} />

      {result && <DeleteResult result={result} />}
      {attached && (
        <Alert severity="success" onClose={() => setAttached(null)} data-testid="maintenance-attached">
          Attached {attached.file} to <EntityLink id={attached.id} displayName={attached.name} />.
        </Alert>
      )}
      {unref.isError ? (
        <ProblemDetailsDisplay error={unref.error} />
      ) : unref.data ? (
        <FreeUpSpace
          report={unref.data}
          sync={
            syncStatus.data && syncStatus.data.has_remote
              ? {
                  behind: syncStatus.data.on_main ? syncStatus.data.behind : null,
                  ahead: syncStatus.data.on_main ? syncStatus.data.ahead : null,
                  checkedAt: syncStatus.data.checked_at,
                  problem: syncStatus.data.check_error,
                  syncing: syncNow.isPending,
                  result: syncNow.data?.last_sync ? syncOutcomeText(syncNow.data.last_sync) : null,
                  onSync: () => syncNow.mutate(),
                }
              : undefined
          }
          onView={(row) => setViewing({ row, mode: 'view' })}
          onReattach={(row) => setViewing({ row, mode: 'reattach' })}
          onDelete={(rows) => setConfirming([...rows])}
        />
      ) : null}

      <DuplicateUploads shared={a.shared_blobs} attachments={names} />

      <Typography variant="caption" color="text.secondary" component="p">
        This check compares sizes. To read every file and verify its contents, run <code>blobs:audit --verify</code> on the server (it reads every file).
      </Typography>

      <UnusedFileDialog
        row={viewing?.row ?? null}
        mode={viewing?.mode ?? 'view'}
        onClose={() => setViewing(null)}
        onAttached={(where) => {
          const file = viewing ? unusedName(viewing.row).name : 'the file';
          setViewing(null);
          setResult(null);
          setAttached({ ...where, file });
          void queryClient.invalidateQueries({ queryKey: ['blob-maintenance'] });
        }}
      />
      <DeleteUnusedFilesDialog
        open={confirming !== null}
        files={confirming ?? []}
        pending={del.isPending}
        error={del.error}
        upstreamNote={upstreamNote(unref.data?.upstream)}
        labelOf={(f) => unusedName({ known: unref.data?.last_known?.[f.sha256] }).name}
        onCancel={() => {
          setConfirming(null);
          del.reset();
        }}
        onConfirm={() => confirming && del.mutate(confirming.map((b) => b.sha256))}
      />
    </Stack>
  );
}

function upstreamNote(u: { name: string | null; remotes: boolean; problem?: string } | undefined): string | undefined {
  if (!u) return undefined;
  if (u.name) return `Before deleting, this copy is checked against ${u.name}: it must have pulled and pushed everything, so other copies' work is known here.`;
  if (u.remotes) return `This copy has remotes but ${u.problem ?? 'no upstream'}; the delete will be refused until an upstream is set.`;
  return 'This copy has no remotes, so the clean-up assumes it is the only copy using this blob store.';
}

function DeleteResult({ result }: { result: DeleteUnreferencedResult }) {
  return (
    <Alert severity={result.deleted.length > 0 ? 'success' : 'info'} data-testid="maintenance-delete-result">
      Deleted {result.deleted.length} {result.deleted.length === 1 ? 'file' : 'files'}, freeing {formatBytes(result.reclaimed_bytes)}.
      {result.skipped.length > 0 && ` Kept ${result.skipped.length} (${[...new Set(result.skipped.map((s) => s.reason.replace(/_/g, ' ')))].join(', ')}).`}
      {result.report_path && ` Report: ${result.report_path}.`}
      {result.upstream === null && ' This copy has no upstream, so the clean-up assumed it is the only copy using this blob store.'}
    </Alert>
  );
}
