import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Drawer,
  IconButton,
  LinearProgress,
  Link as MuiLink,
  List,
  ListItem,
  ListItemText,
  Pagination,
  Snackbar,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import {
  listStagedWrites,
  type BulkApproveStagedWritesResponse,
  type BulkRejectStagedWritesResponse,
  type BulkApprovePerItem,
  type BulkRejectPerItem,
  type ListStagedWritesResponse,
  type StagedWriteRowDto,
} from '../../api/entities';
import { ProblemDetailsDisplay, IdCopy } from '../../ui';
import { ReviewQueueFilterBar } from './ReviewQueueFilterBar';
import { ReviewQueueTable } from './ReviewQueueTable';
import { BulkActionBar } from './BulkActionBar';
import { BulkApproveDialog } from './BulkApproveDialog';
import { BulkRejectDialog } from './BulkRejectDialog';
import { SpotCheckModal } from './SpotCheckModal';
import { BatchHeader } from './BatchHeader';
import { BranchReviewList } from './BranchReviewList';
import {
  parsePageFromSearchParams,
  useReviewQueueFilterStore,
  type ReviewQueueFilter,
} from './use-review-queue-filter-store';
import { useReviewQueueUrlSync } from './use-review-queue-url-sync';
import { useReviewQueueSelectionStore } from './use-review-queue-selection-store';
import { useStagedWritesStream } from './use-staged-writes-stream';
import { useCan } from '../../auth/use-can';
import { useUrlParams } from '../../ui/useUrlState';
import { useLocation } from 'react-router';
import { useNavigate } from '../../ui/useAppNavigate';

const PAGE_SIZE = 50;
const MAX_SELECT_ALL = 500;

function filterToHttpArgs(filter: ReviewQueueFilter, page: number) {
  return {
    status: filter.status.length > 0 ? filter.status : undefined,
    batch_id: filter.batchId.length > 0 ? filter.batchId : undefined,
    proposed_by_agent:
      filter.proposedByAgent.length > 0 ? filter.proposedByAgent : undefined,
    entity_type: filter.entityType === 'any' ? undefined : filter.entityType,
    surety: filter.surety === 'any' ? undefined : filter.surety,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  } as const;
}

type BulkToast =
  | { kind: 'approve'; response: BulkApproveStagedWritesResponse }
  | { kind: 'reject'; response: BulkRejectStagedWritesResponse }
  | null;

interface FailedItemForDrawer {
  staged_request_id: string;
  title: string;
  detail: string;
}

function extractFailedItems(toast: BulkToast): FailedItemForDrawer[] {
  if (!toast) return [];
  const items: Array<BulkApprovePerItem | BulkRejectPerItem> = toast.response.per_item;
  return items
    .filter((i) => i.status === 'failed' && i.problem !== undefined)
    .map((i) => ({
      staged_request_id: i.staged_request_id,
      title: i.problem?.title ?? 'Failed',
      detail: i.problem?.detail ?? '',
    }));
}

export function ReviewQueueView() {
  // Story 7.6 — subscribe to the SSE stream for the lifetime of this view.
  // staged / batch_started / batch_finished events invalidate the
  // ['review-queue'] + ['batches'] caches, which triggers a refetch in
  // the background. Selection state (Story 7.5) is unaffected.
  useStagedWritesStream();

  const { params: searchParamsInitial } = useUrlParams();
  const [page, setPage] = useState(() => parsePageFromSearchParams(searchParamsInitial));
  useReviewQueueUrlSync(page, setPage);
  const filter = useReviewQueueFilterStore((s) => s.filter);
  const reset = useReviewQueueFilterStore((s) => s.reset);

  const selectedIds = useReviewQueueSelectionStore((s) => s.selectedIds);
  const selectionCount = selectedIds.size;
  const setMany = useReviewQueueSelectionStore((s) => s.setMany);
  const clearSelection = useReviewQueueSelectionStore((s) => s.clear);
  const markSelectAllFetched = useReviewQueueSelectionStore(
    (s) => s.markSelectAllFetched,
  );
  const selectAllFetched = useReviewQueueSelectionStore((s) => s.selectAllFetched);

  const canApprove = useCan('approve'); // Story 27.7

  // Story 29.7 — the branch review page lands here after a merge with what it did.
  const location = useLocation();
  const replaceState = useNavigate();
  const mergedNote = (location.state as { merged?: string } | null)?.merged ?? null;
  const [mergedToast, setMergedToast] = useState<string | null>(mergedNote);
  useEffect(() => {
    if (!mergedNote) return;
    setMergedToast(mergedNote);
    // Review 29.7 — shown once: a reload or Back/Forward to this entry must not announce the merge again.
    // The same URL as now (its `branch` param included), so the viewed branch is not added again.
    void replaceState(`${location.pathname}${location.search}${location.hash}`, { replace: true, state: null, keepBranch: false });
  }, [mergedNote, location.pathname, location.search, location.hash, replaceState]);

  const [bulkApproveOpen, setBulkApproveOpen] = useState(false);
  const [bulkRejectOpen, setBulkRejectOpen] = useState(false);
  const [spotCheckOpen, setSpotCheckOpen] = useState(false);

  const [bulkToast, setBulkToast] = useState<BulkToast>(null);
  const [failureDrawerOpen, setFailureDrawerOpen] = useState(false);
  // Story 7.5 review-fix (P-WEB-7): snapshot failed items at the moment the
  // user opens the drawer. The Snackbar autohides after 8s and would zero
  // out `bulkToast` mid-read, leaving the drawer body empty.
  const [drawerFailedItems, setDrawerFailedItems] = useState<FailedItemForDrawer[]>([]);
  const [selectAllInFlight, setSelectAllInFlight] = useState(false);
  const [selectAllError, setSelectAllError] = useState<string | null>(null);

  const args = filterToHttpArgs(filter, page);
  const query = useQuery<ListStagedWritesResponse>({
    queryKey: ['review-queue', args],
    queryFn: async () => {
      const result = await listStagedWrites(args);
      return result.data;
    },
    staleTime: 30_000,
  });

  const total = query.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rows = useMemo<StagedWriteRowDto[]>(() => query.data?.rows ?? [], [query.data]);

  const rowsById = useMemo(() => {
    const m = new Map<string, StagedWriteRowDto>();
    for (const r of rows) m.set(r.request_id, r);
    return m;
  }, [rows]);

  // ── AC2: Select-all-matching-filter affordance ────────────────────────
  const pageIds = rows.map((r) => r.request_id);
  const allCurrentPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
  const showSelectAll =
    allCurrentPageSelected && total > rows.length && !selectAllFetched;
  const selectAllExceedsCeiling = total > MAX_SELECT_ALL;

  async function handleSelectAllMatching(): Promise<void> {
    if (selectAllExceedsCeiling) return;
    setSelectAllInFlight(true);
    setSelectAllError(null);
    try {
      const r = await listStagedWrites({
        ...filterToHttpArgs(filter, 1),
        limit: Math.min(total, MAX_SELECT_ALL),
        offset: 0,
      });
      const ids = r.data.rows.map((row) => row.request_id);
      setMany(ids, true);
      markSelectAllFetched(true);
    } catch (err) {
      setSelectAllError((err as Error).message);
    } finally {
      setSelectAllInFlight(false);
    }
  }

  // ── AC18: Keyboard shortcuts (a / r / s) ──────────────────────────────
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.target instanceof Element) {
        const tag = e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (
          e.target.closest('[contenteditable=""], [contenteditable="true"]') !== null
        ) {
          return;
        }
        // role=combobox / textbox / listbox / option are input-equivalent
        // Story 7.5 review-fix (P-WEB-8): MUI Autocomplete option items use
        // role="option"; include them in the input-equivalent allowlist so
        // typing inside an open autocomplete doesn't fire shortcuts.
        const role = e.target.getAttribute('role');
        if (
          role === 'combobox' ||
          role === 'textbox' ||
          role === 'listbox' ||
          role === 'option'
        ) {
          return;
        }
      }
      // Story 7.5 review-fix (P-WEB-10): normalize to lowercase so Shift-A
      // (capital "A") still fires the shortcut.
      const key = e.key.toLowerCase();
      if (key === 'a' && selectionCount > 0 && canApprove) {
        setBulkApproveOpen(true);
      } else if (key === 'r' && selectionCount > 0 && canApprove) {
        setBulkRejectOpen(true);
      } else if (key === 's' && total > 0) {
        setSpotCheckOpen(true);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectionCount, total, canApprove]);

  // Story 7.5 review-fix (P-WEB-14): clear selection when filter changes so
  // the "N selected" caption is always truthful w.r.t. the visible filter.
  // Skip the first render — the filter is initialized from URL params on
  // mount and a mount-time clear would wipe legitimate cross-tab state.
  const lastFilterKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = JSON.stringify(filter);
    if (lastFilterKeyRef.current === null) {
      lastFilterKeyRef.current = key;
      return;
    }
    if (lastFilterKeyRef.current !== key) {
      lastFilterKeyRef.current = key;
      useReviewQueueSelectionStore.getState().clear();
    }
  }, [filter]);

  // Whether the snackbar action should be visible. Computed from the live
  // `bulkToast`, while the drawer body reads from `drawerFailedItems` (the
  // snapshot taken when the user clicks "View failures").
  const failedItems = extractFailedItems(bulkToast);

  return (
    <Box>
      <Stack direction="row" sx={{ alignItems: 'baseline', mb: 1 }} spacing={2}>
        <Typography variant="h4" component="h1">
          Review queue
        </Typography>
        {query.data !== undefined && (
          <Typography variant="caption" color="text.secondary">
            {total} staged write{total === 1 ? '' : 's'} matching
          </Typography>
        )}
      </Stack>

      {/* Story 29.7 — branches waiting for review, beside the proposals (not for one batch). */}
      {filter.batchId.length === 0 && <BranchReviewList />}

      <BatchHeader batchId={filter.batchId} />

      <ReviewQueueFilterBar />

      {/* AC2: Select-all-matching-filter line */}
      {(showSelectAll || selectAllFetched) && (
        <Box sx={{ mb: 1 }}>
          {selectAllFetched ? (
            <Typography variant="body2">
              <strong>{selectionCount}</strong> selected.{' '}
              <MuiLink
                component="button"
                onClick={() => {
                  clearSelection();
                }}
                underline="hover"
              >
                Clear selection.
              </MuiLink>
            </Typography>
          ) : selectAllExceedsCeiling ? (
            // Story 7.5 review-fix (P-WEB-11): use an MUI <Tooltip> instead of
            // an inline caption. Tooltips require a focusable child — wrap
            // the disabled element in a <span tabIndex={0}> so pointer-only
            // events still surface the message and keyboard users can reach it.
            <Tooltip
              title={`narrow the filter to ≤ ${MAX_SELECT_ALL} results before selecting all`}
            >
              <Box component="span" tabIndex={0} sx={{ display: 'inline-block' }}>
                <MuiLink
                  component="span"
                  sx={{ pointerEvents: 'none', opacity: 0.6 }}
                >
                  Select all {total} matching filter
                </MuiLink>
              </Box>
            </Tooltip>
          ) : (
            <Typography variant="body2">
              <MuiLink
                component="button"
                onClick={handleSelectAllMatching}
                underline="hover"
                disabled={selectAllInFlight}
              >
                Select all {total} matching filter
              </MuiLink>
              {selectAllInFlight && (
                <Typography component="span" variant="caption" sx={{ ml: 1 }}>
                  fetching…
                </Typography>
              )}
              {selectAllError && (
                <Typography component="span" variant="caption" color="error" sx={{ ml: 1 }}>
                  {selectAllError}
                </Typography>
              )}
            </Typography>
          )}
        </Box>
      )}

      {query.isFetching && !query.isLoading && <LinearProgress sx={{ mb: 1 }} />}

      {query.isError ? (
        <ProblemDetailsDisplay error={query.error} />
      ) : query.isLoading ? (
        <ReviewQueueTable rows={[]} isLoading />
      ) : rows.length === 0 ? (
        <Alert
          severity="info"
          action={
            <Button color="inherit" size="small" onClick={reset}>
              Clear all filters
            </Button>
          }
        >
          No staged writes match these filters.
        </Alert>
      ) : (
        <ReviewQueueTable rows={rows} />
      )}

      {pageCount > 1 && (
        <Stack direction="row" sx={{ justifyContent: 'center', mt: 2 }}>
          <Pagination
            count={pageCount}
            page={page}
            onChange={(_e, p) => setPage(p)}
            color="primary"
            shape="rounded"
          />
        </Stack>
      )}

      {/* AC3 — bulk action bar (renders null when 0 selected) */}
      <BulkActionBar
        onApprove={() => setBulkApproveOpen(true)}
        onReject={() => setBulkRejectOpen(true)}
        onSpotCheck={() => setSpotCheckOpen(true)}
        onClear={clearSelection}
        canDecide={canApprove}
      />

      {/* AC4 — bulk approve dialog */}
      <BulkApproveDialog
        open={bulkApproveOpen}
        onClose={() => setBulkApproveOpen(false)}
        selectedIds={selectedIds}
        rowsById={rowsById}
        filter={filter}
        onSuccess={(response) => {
          setBulkToast({ kind: 'approve', response });
          clearSelection();
        }}
      />

      {/* AC5 — bulk reject dialog */}
      <BulkRejectDialog
        open={bulkRejectOpen}
        onClose={() => setBulkRejectOpen(false)}
        selectedIds={selectedIds}
        rowsById={rowsById}
        onSuccess={(response) => {
          setBulkToast({ kind: 'reject', response });
          clearSelection();
        }}
      />

      {/* AC6 — spot-check modal (filter-based; selection-independent) */}
      <SpotCheckModal
        open={spotCheckOpen}
        onClose={() => setSpotCheckOpen(false)}
        filter={filter}
      />

      {/* AC4/AC5 success/failure toast (AC17) */}
      <Snackbar
        open={bulkToast !== null}
        autoHideDuration={8000}
        onClose={() => setBulkToast(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        {bulkToast ? (
          <Alert
            severity={
              bulkToast.response.failed > 0
                ? 'warning'
                : 'success'
            }
            onClose={() => setBulkToast(null)}
            action={
              failedItems.length > 0 ? (
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => {
                    // Story 7.5 review-fix (P-WEB-7): snapshot before opening
                    // so the drawer survives the Snackbar's 8s autoHide.
                    setDrawerFailedItems(extractFailedItems(bulkToast));
                    setFailureDrawerOpen(true);
                  }}
                >
                  View failures
                </Button>
              ) : undefined
            }
          >
            {bulkToast.kind === 'approve'
              ? `Approved ${bulkToast.response.succeeded} of ${bulkToast.response.total}.${bulkToast.response.failed > 0 ? ` ${bulkToast.response.failed} failed (see review queue).` : ''}`
              : `Rejected ${bulkToast.response.succeeded} of ${bulkToast.response.total}.${bulkToast.response.failed > 0 ? ` ${bulkToast.response.failed} failed (see review queue).` : ''}`}
          </Alert>
        ) : (
          <div />
        )}
      </Snackbar>

      {/* Story 29.7 — after a branch merge */}
      <Snackbar
        open={mergedToast !== null}
        autoHideDuration={8000}
        onClose={() => setMergedToast(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        {mergedToast ? (
          <Alert severity="success" onClose={() => setMergedToast(null)} data-testid="merged-toast">
            {mergedToast}
          </Alert>
        ) : (
          <div />
        )}
      </Snackbar>

      {/* AC14 — failure-detail drawer */}
      <Drawer
        anchor="right"
        open={failureDrawerOpen}
        onClose={() => {
          setFailureDrawerOpen(false);
          // Story 7.5 review-fix (P-WEB-7): drop the snapshot on close so a
          // later open cannot accidentally show stale data.
          setDrawerFailedItems([]);
        }}
      >
        <Box sx={{ width: { xs: '100vw', sm: 360 }, maxWidth: '100vw', p: 2 }} role="presentation">
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="h6">Failures</Typography>
            <IconButton
              onClick={() => {
                setFailureDrawerOpen(false);
                setDrawerFailedItems([]);
              }}
              aria-label="close failures drawer"
            >
              ✕
            </IconButton>
          </Stack>
          <List dense>
            {drawerFailedItems.map((item) => (
              <ListItem key={item.staged_request_id} alignItems="flex-start">
                <ListItemText
                  primary={item.title}
                  secondary={
                    <>
                      <IdCopy id={item.staged_request_id} />
                      <Box component="span" sx={{ fontSize: 12 }}>
                        {item.detail}
                      </Box>
                    </>
                  }
                />
              </ListItem>
            ))}
          </List>
        </Box>
      </Drawer>
    </Box>
  );
}
