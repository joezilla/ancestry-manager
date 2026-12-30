import { useState } from 'react';
import { Alert, Box, Button, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EntityLink, ProblemDetailsDisplay, SectionHeading } from '../../ui';
import { getHealth } from '../../api/health';
import {
  blobMaintenanceKeys,
  deleteUnreferencedBlobsInBatches,
  getBlobAudit,
  getUnreferencedBlobs,
  type DeleteUnreferencedResult,
  type UnreferencedBlob,
} from '../../api/blob-maintenance';
import { DeleteUnusedFilesDialog } from './DeleteUnusedFilesDialog';
import { formatBytes } from './format';

/**
 * Story 26.4b — Storage maintenance: the blob store audit (missing,
 * mismatched, invalid, shared), the unused stored files split by the grace
 * period, and a confirmed delete of the deletable ones. Human-only: the
 * routes behind it are not MCP tools. Re-hashing every file (`--verify`) stays
 * on the command line (it downloads the whole store).
 */
export function MaintenancePage() {
  const health = useQuery({ queryKey: ['health'], queryFn: async () => (await getHealth()).data ?? null, staleTime: 4_000, retry: false });
  const configured = health.data?.blob_store?.configured === true;

  return (
    <Box sx={{ maxWidth: 1120, mx: 'auto', px: { xs: 2, md: 4 }, py: 3 }} data-testid="maintenance-page">
      <Typography variant="h4" component="h1" sx={{ mb: 2 }}>
        Storage maintenance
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
  const [confirming, setConfirming] = useState<UnreferencedBlob[] | null>(null);
  const [result, setResult] = useState<DeleteUnreferencedResult | null>(null);
  const del = useMutation({
    mutationFn: (shas: string[]) => deleteUnreferencedBlobsInBatches(shas),
    onSuccess: (r) => {
      setResult(r);
      setConfirming(null);
      void queryClient.invalidateQueries({ queryKey: ['blob-maintenance'] });
    },
  });
  const refresh = () => {
    setResult(null);
    void queryClient.invalidateQueries({ queryKey: ['blob-maintenance'] });
  };
  const deletable = unref.data?.deletable ?? [];

  return (
    <Stack spacing={4}>
      <Box component="section" aria-labelledby="maint-audit">
        <SectionHeading id="maint-audit" component="h2" meta="records checked against the blob store">
          Audit
        </SectionHeading>
        <Button size="small" onClick={refresh} sx={{ mb: 1 }} disabled={audit.isFetching || unref.isFetching}>
          Re-run
        </Button>
        {audit.isLoading ? (
          <Skeleton variant="rectangular" height={120} />
        ) : audit.isError ? (
          <ProblemDetailsDisplay error={audit.error} />
        ) : audit.data ? (
          <Stack spacing={2} data-testid="maintenance-audit">
            <Typography variant="body2">
              {audit.data.totals.records} records ({audit.data.totals.blob_records} in the store) · {audit.data.totals.stored_blobs} stored files ({formatBytes(audit.data.totals.stored_bytes)}) ·{' '}
              {audit.data.totals.staged_references} open proposals · {audit.data.totals.queued} waiting to upload
            </Typography>
            {audit.data.missing_blobs.length === 0 && audit.data.size_mismatches.length === 0 && audit.data.invalid_records.length === 0 ? (
              <Alert severity="success">Every record&rsquo;s file is in the store with the right size.</Alert>
            ) : (
              <Alert severity="error">
                <Stack spacing={0.5}>
                  {audit.data.missing_blobs.map((m) => (
                    <span key={`m-${m.attachment_id}`}>
                      <EntityLink id={m.attachment_id} displayName={null} showId />: file missing from the store
                    </span>
                  ))}
                  {audit.data.size_mismatches.map((m) => (
                    <span key={`s-${m.attachment_id}`}>
                      <EntityLink id={m.attachment_id} displayName={null} showId />: stored {formatBytes(m.stored_size)}, record says {formatBytes(m.record_size)}
                    </span>
                  ))}
                  {audit.data.invalid_records.map((r) => (
                    <span key={`i-${r.attachment_id}`}>
                      <EntityLink id={r.attachment_id} displayName={null} showId />: {r.problem}
                    </span>
                  ))}
                </Stack>
              </Alert>
            )}
            {audit.data.shared_blobs.length > 0 && (
              <Box>
                <Typography variant="subtitle2">Files used by several records (stored once)</Typography>
                <Box component="ul" sx={{ pl: 2, my: 0.5 }}>
                  {audit.data.shared_blobs.map((g) => (
                    <li key={g.sha256}>
                      {g.attachment_ids.map((id, n) => (
                        <span key={id}>
                          {n > 0 ? ', ' : ''}
                          <EntityLink id={id} displayName={null} showId />
                        </span>
                      ))}
                    </li>
                  ))}
                </Box>
              </Box>
            )}
            <Typography variant="caption" color="text.secondary">
              To re-check every file&rsquo;s contents, run <code>blobs:audit --verify</code> on the command line (it reads every file).
            </Typography>
          </Stack>
        ) : null}
      </Box>

      <Box component="section" aria-labelledby="maint-unused">
        <SectionHeading id="maint-unused" component="h2" meta={unref.data ? `kept for ${unref.data.grace_days} days after their last use` : undefined}>
          Unused files
        </SectionHeading>
        {result && <DeleteResult result={result} />}
        {unref.isLoading ? (
          <Skeleton variant="rectangular" height={120} />
        ) : unref.isError ? (
          <ProblemDetailsDisplay error={unref.error} />
        ) : unref.data ? (
          <Stack spacing={2} data-testid="maintenance-unused">
            <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
              <Typography variant="body2">
                {deletable.length} can be deleted ({formatBytes(deletable.reduce((s, b) => s + b.size, 0))}) · {unref.data.within_grace.length} too recent · {unref.data.age_unknown.length} of unknown age
              </Typography>
              <Button variant="outlined" color="error" size="small" disabled={deletable.length === 0} onClick={() => setConfirming([...deletable])}>
                Delete {deletable.length} unused {deletable.length === 1 ? 'file' : 'files'}…
              </Button>
            </Stack>
            <BlobTable title="Can be deleted" rows={deletable} />
            <BlobTable title="Too recent (kept)" rows={unref.data.within_grace} />
            <BlobTable title="Unknown age (never deleted)" rows={unref.data.age_unknown} />
          </Stack>
        ) : null}
      </Box>

      <DeleteUnusedFilesDialog
        open={confirming !== null}
        files={confirming ?? []}
        pending={del.isPending}
        error={del.error}
        upstreamNote={upstreamNote(unref.data?.upstream)}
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

function BlobTable({ title, rows }: { title: string; rows: readonly UnreferencedBlob[] }) {
  if (rows.length === 0) return null;
  return (
    <Box>
      <Typography variant="subtitle2">{title}</Typography>
      <Table size="small" aria-label={title}>
        <TableHead>
          <TableRow>
            <TableCell>File (sha256)</TableCell>
            <TableCell align="right">Size</TableCell>
            <TableCell>Stored</TableCell>
            <TableCell>Note</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.sha256}>
              <TableCell sx={{ fontFamily: 'var(--font-mono)' }} title={r.sha256}>
                {r.sha256.slice(0, 16)}…
              </TableCell>
              <TableCell align="right">{formatBytes(r.size)}</TableCell>
              <TableCell>{r.modified ? new Date(r.modified).toLocaleDateString() : '—'}</TableCell>
              <TableCell>{r.recently_used ? 'used or uploaded recently' : ''}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}

function DeleteResult({ result }: { result: DeleteUnreferencedResult }) {
  return (
    <Alert severity={result.deleted.length > 0 ? 'success' : 'info'} sx={{ mb: 2 }} data-testid="maintenance-delete-result">
      Deleted {result.deleted.length} {result.deleted.length === 1 ? 'file' : 'files'}, freeing {formatBytes(result.reclaimed_bytes)}.
      {result.skipped.length > 0 && ` Kept ${result.skipped.length} (${[...new Set(result.skipped.map((s) => s.reason.replace(/_/g, ' ')))].join(', ')}).`}
      {result.report_path && ` Report: ${result.report_path}.`}
      {result.upstream === null && ' This copy has no upstream, so the clean-up assumed it is the only copy using this blob store.'}
    </Alert>
  );
}
